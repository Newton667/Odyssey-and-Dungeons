// Host-control endpoints on the app's own server (:3001), mounted by server.js at
// /api/campaign-host behind requireLocal (localOnly.js):
//   GET  /            → host status + LAN addresses + platform + app version (never the hash)
//   POST /start       { port, password?, autoStart? } → status; 400/409 { code, error } on failure
//   POST /stop        → status
//   GET  /public-ip   → { ip } or 502 — only when the user presses "Show public IP"
//   node --test server/campaignHostRoutes.test.js
//
// Starting with a typed password also saves the host's OWN connection as
// http://127.0.0.1:<port>; starting with a blank password on a new port moves an existing own
// connection (127.0.0.1:<old port>) to the new port with the saved password — not `localhost`, which Node resolves to ::1 first on some machines and
// would give the host a different rate-limit key from everyone else on this computer.

const express = require('express');
const { HttpError } = require('./campaignServer/model');
const { PUBLIC_IP_ERROR } = require('./publicIp');

function createHostRouter({ host, connections, lookupPublicIp, lanAddresses, platform = process.platform, version = '' }) {
  const router = express.Router();
  const fail = (res, err) => {
    if (err instanceof HttpError) return res.status(err.status).json({ code: err.code || 'error', error: err.message });
    console.error('Campaign host error:', err);
    return res.status(500).json({ code: 'server-error', error: 'Server error' });
  };

  router.get('/', (req, res) => {
    res.json({ ...host.status(), addresses: lanAddresses(), platform, version });
  });

  router.post('/start', async (req, res) => {
    try {
      const { port, password, autoStart } = req.body || {};
      const oldPort = host.status().port; // the port this computer's own connection would point at
      const st = await host.start({ port, password, autoStart });
      const ownUrl = `http://127.0.0.1:${st.port}`;
      if (typeof password === 'string' && password !== '') {
        await connections.set({ url: ownUrl, password });
      } else {
        // Blank password = keep the saved one. If this computer was connected to its own server on
        // an older port, follow the port change, or every page would keep calling the old port.
        const cur = connections.get();
        // Exactly the old own port: another server reached through 127.0.0.1 (a second instance,
        // an SSH or Tailscale port forward) is someone else's and is never re-pointed.
        if (cur && cur.url === `http://127.0.0.1:${oldPort}` && cur.url !== ownUrl) {
          await connections.set({ url: ownUrl, password: cur.password });
        }
      }
      res.json(st);
    } catch (err) {
      fail(res, err);
    }
  });

  router.post('/stop', async (req, res) => {
    try {
      res.json(await host.stop());
    } catch (err) {
      fail(res, err);
    }
  });

  router.get('/public-ip', async (req, res) => {
    try {
      res.json({ ip: await lookupPublicIp() });
    } catch {
      res.status(502).json({ error: PUBLIC_IP_ERROR });
    }
  });

  return router;
}

module.exports = { createHostRouter };
