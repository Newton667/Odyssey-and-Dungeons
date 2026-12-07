require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const multer = require('multer');
const fs = require('fs');
const { execSync, execFile } = require('child_process');

// One bad async handler must not take the whole server down (Node exits on an unhandled rejection).
process.on('unhandledRejection', (err) => console.error('Unhandled rejection:', err));

const characterRoutes = require('./routes/characters');
const homebrewInboxRoutes = require('./routes/homebrewInbox');
const localMonstersRoutes = require('./routes/localMonsters');
const { originAllowed, requireLocal } = require('./localOnly');
const { createConnectionStore, createConnectionRouter } = require('./campaignConnection');
const { createCampaignProxy } = require('./campaignProxy');
const { createCampaignHost } = require('./campaignServer/host');
const { createHostRouter } = require('./campaignHostRoutes');
const { lanAddresses } = require('./netInfo');
const publicIp = require('./publicIp');

// The app version (from client/src/version.js). Pages compare it with their own to notice a
// server that has not been restarted since an update (GET /api/health, GET /api/campaign-host).
const APP_VERSION = (() => {
  try {
    const text = fs.readFileSync(path.join(__dirname, '..', 'client', 'src', 'version.js'), 'utf8');
    return (text.match(/VERSION\s*=\s*'([^']+)'/) || [])[1] || '';
  } catch { return ''; }
})();

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());

// Refuse cross-site state changes (rules and reasons: localOnly.js → originAllowed). cors() is open
// and the server listens on every interface, so without this any web page open in the user's
// browser could POST /api/pull-update (git reset --hard) or overwrite characters.
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
app.use('/api', (req, res, next) => {
  if (SAFE_METHODS.has(req.method) || originAllowed(req)) return next();
  return res.status(403).json({ error: 'Cross-origin request refused' });
});

app.use(express.json({ limit: '10mb' }));

// Serve built client in production (Electron or deployed)
const clientDist = path.join(__dirname, '..', 'client', 'dist');
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
}

// Serve uploaded files
const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });
app.use('/uploads', express.static(uploadsDir));

// File upload config
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadsDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `${Date.now()}-${Math.random().toString(36).slice(2)}${ext}`);
  },
});
const upload = multer({ storage, limits: { fileSize: 5 * 1024 * 1024 }, fileFilter: (req, file, cb) => {
  const allowed = /\.(jpg|jpeg|png|gif|webp)$/i;
  cb(null, allowed.test(path.extname(file.originalname)));
}});

// Upload endpoint
app.post('/api/upload', upload.single('image'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No valid image file' });
  res.json({ url: `/uploads/${req.file.filename}` });
});

// Routes
app.use('/api/characters', characterRoutes);
// Campaigns: forwarded to the campaign server this player hosts or joined (campaignProxy.js). The
// proxy and the connection endpoints act with the password saved on this machine, so they are
// loopback-only (requireLocal, localOnly.js).
const campaignConnections = createConnectionStore();
app.use('/api/campaign-connection', requireLocal, createConnectionRouter({ connections: campaignConnections }));
app.use('/api/campaigns', requireLocal, createCampaignProxy({ connections: campaignConnections, uploadsDir }));
// Hosting: this machine can run the campaign server itself (a second HTTP server on its own port,
// default 3005; files under OND_CAMPAIGN_DIR or server/data/campaign-server).
const campaignHost = createCampaignHost({ version: APP_VERSION });
app.use('/api/campaign-host', requireLocal, createHostRouter({
  host: campaignHost,
  connections: campaignConnections,
  lookupPublicIp: () => publicIp.lookup(),
  lanAddresses: () => lanAddresses(),
  version: APP_VERSION,
}));
// Files Claude (or anyone) drops into data/homebrew-inbox/ — the Homebrewer page imports them.
app.use('/api/homebrew-inbox', homebrewInboxRoutes);
// Monsters imported from the user's own Monster Manual PDF (gitignored, scripts/monsters/import-mm2014.mjs):
// this computer only, never the campaign server.
app.use('/api/local-monsters', requireLocal, localMonstersRoutes);

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', version: APP_VERSION });
});

// Mark repo as safe for git (fixes "dubious ownership" on some systems). Only add the entry when it
// is not already listed, or every server start appends another duplicate to ~/.gitconfig.
const rootDir = path.join(__dirname, '..');
try {
  const safePath = rootDir.replace(/\\/g, '/');
  let listed = [];
  // --get-all exits 1 when safe.directory is not set at all.
  try { listed = execSync('git config --global --get-all safe.directory', { stdio: 'pipe' }).toString().split(/\r?\n/); } catch { /* none yet */ }
  if (!listed.some((line) => line.trim() === safePath)) {
    execSync(`git config --global --add safe.directory "${safePath}"`, { stdio: 'pipe' });
  }
} catch { /* ignore */ }

const git = (args, timeout = 15000) => execSync(`git ${args}`, { cwd: rootDir, timeout, stdio: 'pipe' }).toString().trim();

// Compare HEAD with origin/main (already fetched). An update exists only when HEAD is strictly
// BEHIND: `git reset --hard origin/main` on a HEAD that is ahead or has diverged would silently
// drop local commits that were never pushed.
function updateState() {
  const local = git('rev-parse HEAD');
  const remote = git('rev-parse origin/main');
  if (local === remote) return { local, remote, behind: false };
  let isAncestor = true;
  try {
    execSync('git merge-base --is-ancestor HEAD origin/main', { cwd: rootDir, timeout: 15000, stdio: 'pipe' });
  } catch (err) {
    if (err.status !== 1) throw err; // 1 = "not an ancestor"; anything else is a real git error
    isAncestor = false;
  }
  const behind = isAncestor && Number(git('rev-list --count HEAD..origin/main')) > 0;
  return {
    local,
    remote,
    behind,
    note: behind ? undefined : 'This folder has local commits that are not on origin/main, so no update is offered.',
  };
}

// Check for updates from GitHub
app.get('/api/check-update', (req, res) => {
  try {
    git('fetch origin main', 10000);
    const { local, remote, behind, note } = updateState();
    res.json({ updateAvailable: behind, local: local.slice(0, 7), remote: remote.slice(0, 7), ...(note ? { note } : {}) });
  } catch (err) {
    res.json({ updateAvailable: false, error: 'Could not check for updates: ' + (err.message || 'unknown error') });
  }
});

// Pull latest update from GitHub
app.post('/api/pull-update', async (req, res) => {
  try {
    git('fetch origin main', 30000);
    const { behind, note } = updateState();
    if (!behind) {
      return res.status(409).json({ ok: false, error: note || 'Already up to date.' });
    }
    execSync('git reset --hard origin/main', { cwd: rootDir, timeout: 15000, stdio: 'pipe' });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
  // Dependencies go through scripts/ensure-deps.js, which owns installs (platform marker, wipe of a
  // foreign tree, real exit codes). Async so the server keeps answering while npm runs.
  execFile(process.execPath, [path.join(rootDir, 'scripts', 'ensure-deps.js')], {
    cwd: rootDir,
    timeout: 10 * 60 * 1000,
    maxBuffer: 10 * 1024 * 1024,
    windowsHide: true,
  }, (err, stdout, stderr) => {
    const output = `${stdout || ''}${stderr || ''}`.trim();
    if (err) {
      const reason = err.killed ? 'timed out' : (typeof err.code === 'number' ? `exit ${err.code}` : err.message);
      console.error('Update: dependency install failed:', reason);
      return res.status(500).json({ ok: false, error: `Code updated, but installing dependencies failed (${reason}). Run the launcher again to finish.`, output });
    }
    res.json({ ok: true, message: 'Updated! Please restart the app.' });
  });
});

// Unknown /api/* → a JSON 404, never index.html: a newer page asking an older endpoint must get an
// answer it can recognise.
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

// Catch-all: serve React app for client-side routing
if (fs.existsSync(clientDist)) {
  app.get('*', (req, res) => {
    res.sendFile(path.join(clientDist, 'index.html'));
  });
}

// Start the server (and, when the host chose "start automatically", the campaign server).
const server = app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
  // A failure is logged and this server keeps running.
  campaignHost.maybeAutoStart().catch((err) => console.error('Campaign server did not start:', err.message));
});
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use — is OND already running?`);
  } else {
    console.error('Server failed to start:', err.message);
  }
  process.exit(1);
});
