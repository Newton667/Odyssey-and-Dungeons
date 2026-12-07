// The Express app on the host's exposed campaign-server port.
//   node --test server/campaignServer/app.test.js
//
// This port is reachable from the internet once the host forwards it. Only the campaign API and
// two small /api/campaign-server/* endpoints may ever be mounted here: no static files, no client,
// no characters, no config, no homebrew inbox, no uploads, no CORS. Order matters:
//   1. X-OND-Server-Id on every response (401/429/404 included) — the only source of that header
//   2. request cap per address → 429 too-many-requests
//   3. GET /api/campaign-server/ping (no password)
//   4. password check — BEFORE the body parser, so an unauthenticated 8 MB body is never parsed
//   5. express.json (8 MB: sheet 1.5 MB + homebrew 1.5 MB + portrait 2 MB, with room)
//   6. GET /api/campaign-server/whoami (password check passed)
//   7. /api/campaigns
//   8. JSON 404 (never with a code: it must not look like campaign-not-found)
//   9. errors: 413 / 400 / generic 500, never err.message

const express = require('express');
const { createCampaignRouter } = require('./routes');
const { clientKey } = require('./auth');
const { createRequestLimiter } = require('./rateLimit');

const PROTOCOL = 1;

function createCampaignServerApp({ store, authenticator, requestLimiter = createRequestLimiter(), version = '', serverId }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('etag', false);

  app.use((req, res, next) => { res.set('X-OND-Server-Id', serverId); next(); });

  app.use((req, res, next) => {
    if (!requestLimiter.hit(clientKey(req))) return next();
    res.set('Retry-After', '60');
    return res.status(429).json({ code: 'too-many-requests', error: 'Too many requests from your address. Wait a minute.' });
  });

  app.get('/api/campaign-server/ping', (req, res) => {
    res.json({ app: 'ond-campaign-server', protocol: PROTOCOL, version, serverId });
  });

  app.use(authenticator.middleware);
  app.use(express.json({ limit: '8mb' }));

  app.get('/api/campaign-server/whoami', (req, res) => res.json({ ok: true, serverId }));
  app.use('/api/campaigns', createCampaignRouter(store));

  app.use((req, res) => res.status(404).json({ error: 'Not found' }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err && (err.type === 'entity.too.large' || err.status === 413)) return res.status(413).json({ error: 'Too large' });
    if (err && (err.type === 'entity.parse.failed' || err.status === 400)) return res.status(400).json({ error: 'The request body is not valid JSON.' });
    console.error('Campaign server error:', err);
    return res.status(500).json({ error: 'Server error' });
  });

  return app;
}

module.exports = { createCampaignServerApp, PROTOCOL };
