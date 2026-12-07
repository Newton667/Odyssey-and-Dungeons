// Each player's own server (:3001) forwards /api/campaigns/* to the campaign server they joined.
//   node --test server/campaignProxy.test.js
//
// Why a proxy and not the browser talking to the host directly: Node can tell a refused
// connection from a timeout from a typo'd address (the browser only ever says "Failed to fetch"),
// <img> portrait requests cannot carry a password header, and the exposed port then needs no CORS.
// Mounted behind requireLocal (localOnly.js): it acts with the password stored on this machine.
//
// Rules:
//  - No saved connection → 503 not-connected. Saved but rejected (the host answered "wrong
//    password") → 401 answered HERE, without contacting the host, until new credentials are
//    saved: open pollers must not hammer the host with a stale password.
//  - The proxy NEVER sets X-OND-Server-Id itself. Its own answers (not-connected, the local
//    bad-password, network errors, bad-reply) carry none, so they can never clear a local link.
//  - Replies pass through with limits: Content-Type only JSON or a raster image (else
//    application/octet-stream), always nosniff, Location only for an absolute http(s) URL on a
//    3xx, at most 16 MB.
//  - A legacy /uploads/ portrait in a sheet upload is inlined here, from THIS machine's uploads
//    folder, before it is forwarded; the campaign server refuses /uploads/ paths.

const fs = require('fs');
const path = require('path');
const express = require('express');
const { encodeKey } = require('./campaignServer/auth');
const { describeFetchError } = require('./campaignConnection');
const { UPLOAD_PATH_RE } = require('./campaignSheets');

const MAX_REPLY = 16 * 1024 * 1024;
const SHEET_PUT_RE = /^\/[a-f0-9]{24}\/sheets\/?$/;
const PASS_TYPES = /^(application\/json|image\/(png|jpeg|gif|webp))\b/i;
const UPLOAD_MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };

/** 30 s for a sheet upload (up to ~5 MB with the portrait), 10 s for everything else. */
const timeoutFor = (method, p) => (method === 'PUT' && SHEET_PUT_RE.test(p) ? 30000 : 10000);

/** An /uploads/ portrait is a file on this machine; send the image itself instead. */
function inlineUpload(uploadsDir, avatarUrl) {
  if (!UPLOAD_PATH_RE.test(avatarUrl)) return avatarUrl;
  try {
    const file = path.join(uploadsDir, path.basename(avatarUrl));
    const mime = UPLOAD_MIME[path.extname(file).toLowerCase()];
    if (!mime || fs.statSync(file).size > 1500000) return '';
    return `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`;
  } catch { return ''; }
}

class TooLarge extends Error {}

async function readCapped(res) {
  const len = Number(res.headers.get('content-length'));
  if (Number.isFinite(len) && len > MAX_REPLY) {
    if (res.body) res.body.cancel().catch(() => {});
    throw new TooLarge();
  }
  if (!res.body) return Buffer.alloc(0);
  const chunks = [];
  let total = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_REPLY) {
      reader.cancel().catch(() => {});
      throw new TooLarge();
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

const isWebUrl = (v) => {
  try { const u = new URL(v); return u.protocol === 'http:' || u.protocol === 'https:'; } catch { return false; }
};

function createCampaignProxy({ connections, uploadsDir, fetchImpl = fetch }) {
  const router = express.Router();
  const badReply = (res) => res.status(502).json({ code: 'bad-reply', error: 'The campaign server sent an unexpectedly large reply.' });
  const badRedirect = (res) => res.status(502).json({ code: 'bad-reply', error: 'The campaign server sent a reply this app does not accept.' });

  router.use(async (req, res) => {
    const conn = connections.get();
    if (!conn) {
      return res.status(503).json({ code: 'not-connected', error: 'Not connected to a campaign server. Open Campaigns to host one or join one.' });
    }
    if (connections.isRejected()) {
      return res.status(401).json({ code: 'bad-password', error: 'Wrong password. The host may have changed it: reconnect on the Campaigns page.' });
    }
    const gen = connections.generation();
    const method = req.method;
    const headers = { 'X-OND-Campaign-Key': encodeKey(conn.password), Accept: 'application/json, image/*' };
    let body;
    if (method !== 'GET' && method !== 'HEAD' && req.body && typeof req.body === 'object') {
      let payload = req.body;
      if (method === 'PUT' && SHEET_PUT_RE.test(req.path) && typeof payload.avatarUrl === 'string' && UPLOAD_PATH_RE.test(payload.avatarUrl)) {
        payload = { ...payload, avatarUrl: inlineUpload(uploadsDir, payload.avatarUrl) };
      }
      body = JSON.stringify(payload);
      headers['Content-Type'] = 'application/json';
    }

    let upstream;
    try {
      upstream = await fetchImpl(conn.url + req.originalUrl, {
        method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(timeoutFor(method, req.path)),
      });
    } catch (err) {
      const d = describeFetchError(err, conn.url);
      return res.status(d.status).json({ code: d.code, error: d.error });
    }

    const status = upstream.status;
    let location = null;
    if (status >= 300 && status < 400) {
      location = upstream.headers.get('location');
      if (!location || !isWebUrl(location)) {
        if (upstream.body) upstream.body.cancel().catch(() => {});
        return badRedirect(res);
      }
    }
    let buf;
    try {
      buf = await readCapped(upstream);
    } catch (err) {
      if (err instanceof TooLarge) return badReply(res);
      const d = describeFetchError(err, conn.url);
      return res.status(d.status).json({ code: d.code, error: d.error });
    }

    const type = upstream.headers.get('content-type') || '';
    if (status === 401 && /^application\/json/i.test(type)) {
      try {
        if (JSON.parse(buf.toString('utf8')).code === 'bad-password') connections.markRejected(gen);
      } catch { /* not JSON after all */ }
    }

    res.status(status);
    res.set('Content-Type', PASS_TYPES.test(type) ? type : 'application/octet-stream');
    res.set('X-Content-Type-Options', 'nosniff');
    for (const h of ['cache-control', 'retry-after', 'x-ond-server-id']) {
      const v = upstream.headers.get(h);
      if (v) res.set(h, v);
    }
    if (location) res.set('Location', location);
    return res.end(method === 'HEAD' ? undefined : buf);
  });

  return router;
}

module.exports = { createCampaignProxy, timeoutFor, inlineUpload, MAX_REPLY };
