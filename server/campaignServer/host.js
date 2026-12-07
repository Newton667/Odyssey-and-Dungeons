// The host's campaign-server controller: start, stop and remember the exposed server.
//   node --test server/campaignServer/host.test.js
//
// <dir>/config.json (dir = OND_CAMPAIGN_DIR or server/data/campaign-server, gitignored) keeps:
//   port, autoStart (default off), password: { algo, salt, hash, N, r, p } (scrypt — never the
//   password itself), serverId (random, made once, never changed: not on restart, password change
//   or port change; players' links remember it).
// Nothing is created until it is used (constructing a host touches no file).

const fs = require('fs');
const path = require('path');
const http = require('http');
const { createCampaignStore, writeJsonAtomic } = require('./store');
const { createCampaignServerApp } = require('./app');
const { createAuthenticator, hashPassword, validateNewPassword } = require('./auth');
const { createFailureLimiter, createRequestLimiter } = require('./rateLimit');
const { HttpError, newServerId } = require('./model');

const DEFAULT_DIR = path.join(__dirname, '..', 'data', 'campaign-server');
const DEFAULT_PORT = 3005;

/** Why listen() failed, as { code, error } the page shows verbatim. */
function listenErrorBody(code, port) {
  if (code === 'EADDRINUSE') {
    return { code: 'port-in-use', error: `Port ${port} is already in use by another program. Pick another port.` };
  }
  if (code === 'EACCES') {
    return {
      code: 'port-denied',
      error: `This computer refused to open port ${port}. Pick another port. On Windows some ports are reserved by the system (Hyper-V, WSL, Docker); "netsh interface ipv4 show excludedportrange protocol=tcp" lists them.`,
    };
  }
  return { code: 'listen-failed', error: `The campaign server could not open port ${port} (${code || 'unknown error'}).` };
}

function cleanPort(port) {
  const n = typeof port === 'string' && /^\s*\d+\s*$/.test(port) ? Number(port) : port;
  return Number.isInteger(n) ? n : NaN;
}

function createCampaignHost({
  dir = process.env.OND_CAMPAIGN_DIR || DEFAULT_DIR,
  version = '',
  onStarted,
  appPort = Number(process.env.PORT || 3001),
} = {}) {
  const configFile = path.join(dir, 'config.json');
  let config = null;          // loaded lazily
  let server = null;
  let runningPort = null;
  let lastError = '';
  let store = null;           // one per host, reused across restarts (see start)
  let starting = false;       // a start() is between its checks and listen()
  const limiter = createFailureLimiter();
  const requestLimiter = createRequestLimiter();
  const authenticator = createAuthenticator({ getRecord: () => (config && config.password) || null, limiter });

  function readConfig() {
    if (config) return config;
    try {
      const parsed = JSON.parse(fs.readFileSync(configFile, 'utf8'));
      config = parsed && typeof parsed === 'object' ? parsed : {};
    } catch (err) {
      if (err.code !== 'ENOENT') console.error(`Campaign server: could not read ${configFile}: ${err.message}`);
      config = {};
    }
    return config;
  }
  const saveConfig = (next) => writeJsonAtomic(configFile, next).then(() => { config = next; });

  async function serverId() {
    const cfg = readConfig();
    if (typeof cfg.serverId === 'string' && /^[a-f0-9]{32}$/.test(cfg.serverId)) return cfg.serverId;
    const id = newServerId();
    await saveConfig({ ...cfg, serverId: id });
    return id;
  }

  function status() {
    const cfg = readConfig();
    return {
      running: !!server,
      port: runningPort || cfg.port || DEFAULT_PORT,
      hasPassword: !!cfg.password,
      autoStart: !!cfg.autoStart,
      error: lastError,
    };
  }

  async function start(opts = {}) {
    // Two starts at once (auto-start racing a click, two tabs) must not both get past the check.
    if (server || starting) throw new HttpError(409, 'The campaign server is already running. Stop it first.', 'already-running');
    starting = true;
    try {
      return await startUnguarded(opts);
    } finally {
      starting = false;
    }
  }

  async function startUnguarded({ port, password, autoStart }) {
    const cfg = readConfig();
    const p = cleanPort(port === undefined || port === null || port === '' ? (cfg.port || DEFAULT_PORT) : port);
    if (!(p >= 1024 && p <= 65535)) throw new HttpError(400, 'Pick a port between 1024 and 65535.', 'bad-port');
    if (p === appPort) throw new HttpError(400, `Port ${p} is the app's own port. Pick another one, such as ${DEFAULT_PORT}.`, 'bad-port');

    let record = cfg.password || null;
    const typed = typeof password === 'string' && password !== '';
    if (typed) {
      const v = validateNewPassword(password);
      if (!v.ok) throw new HttpError(400, v.error, 'bad-new-password');
      record = hashPassword(password);
    } else if (password !== undefined && password !== null && typeof password !== 'string') {
      throw new HttpError(400, 'Choose a password.', 'no-password');
    }
    if (!record) throw new HttpError(400, 'Choose a password.', 'no-password');

    const id = await serverId();
    const previous = readConfig();
    await saveConfig({
      ...readConfig(),
      port: p,
      autoStart: autoStart === undefined ? !!cfg.autoStart : !!autoStart,
      password: record,
      serverId: id,
    });
    if (typed) authenticator.reset();

    // One store for the host's whole life: handlers still finishing after a Stop then share its
    // lock with the next Start, instead of a second store writing the same folder.
    if (!store) {
      const fresh = createCampaignStore(dir);
      await fresh.load();
      store = fresh;
    }
    const app = createCampaignServerApp({ store, authenticator, requestLimiter, version, serverId: id });
    const s = http.createServer(app);
    s.headersTimeout = 10000;
    s.requestTimeout = 30000;
    s.maxConnections = 100;
    try {
      await new Promise((resolve, reject) => {
        const onError = (err) => { s.removeListener('listening', onListening); reject(err); };
        const onListening = () => { s.removeListener('error', onError); resolve(); };
        s.once('error', onError);
        s.once('listening', onListening);
        s.listen(p); // every interface, dual-stack
      });
    } catch (err) {
      // The port could not be opened: put the old settings back, so a new password that never
      // went live does not replace the one this computer's own connection still uses.
      await saveConfig(previous).catch(() => {});
      if (typed) authenticator.reset();
      const body = listenErrorBody(err.code, p);
      lastError = body.error;
      throw new HttpError(409, body.error, body.code);
    }
    s.on('error', (err) => console.error('Campaign server error:', err.message));
    server = s;
    runningPort = p;
    lastError = '';
    if (onStarted) onStarted({ server: s, port: p });
    return status();
  }

  async function stop() {
    const s = server;
    if (!s) return status();
    server = null;
    runningPort = null;
    await new Promise((resolve) => {
      s.close(() => resolve());
      s.closeAllConnections();
    });
    return status();
  }

  /** On app start: start the campaign server when the host chose "start automatically". A
   *  failure is logged and the app keeps running. */
  async function maybeAutoStart() {
    const cfg = readConfig();
    if (!cfg.autoStart || !cfg.password) return status();
    try {
      await start({ port: cfg.port });
      console.log(`Campaign server started on port ${runningPort}`);
    } catch (err) {
      lastError = err.message;
      console.error('Campaign server did not start:', err.message);
    }
    return status();
  }

  return { status, start, stop, maybeAutoStart, serverId, httpServer: () => server };
}

module.exports = { createCampaignHost, listenErrorBody, DEFAULT_PORT };
