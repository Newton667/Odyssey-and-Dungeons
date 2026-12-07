// "Only this computer" checks for the app's own server (:3001).
//   node --test server/localOnly.test.js
//
// originAllowed: the cross-site guard. cors() is open and the server listens on every interface,
// so any web page open in the user's browser could otherwise POST /api/pull-update (git reset
// --hard) or overwrite characters. A request passes when:
//   - there is no Origin header (curl, scripts, the launchers), or
//   - the Origin's host equals the Host the request arrived on (Express serving client/dist on
//     3001, locally or to another machine on the LAN), or
//   - the Origin is this machine itself (localhost or one of its interface addresses). Needed for
//     dev: Vite expands the string proxy shorthand in client/vite.config.js to `changeOrigin:
//     true`, so a browser on localhost:5173 arrives here with that Origin but `Host:
//     localhost:3001`. A page from any other site cannot carry this machine's own address.
// `Origin: null` (sandboxed iframes, file://) has no host and is refused.
//
// requireLocal: the campaign proxy, the campaign-connection endpoints and the campaign-host
// endpoints act with the password stored on this machine, so they need all three of
//   - the TCP peer is loopback (127.0.0.1 / ::1),
//   - the Host header is localhost / 127.0.0.1 / [::1] (defeats DNS rebinding), and
//   - originAllowed — for every method, GET included (open cors() would let a page READ them).
// Known blind spot: a LAN device browsing a dev server started with `vite --host` reaches :3001
// through Vite's proxy, i.e. from 127.0.0.1 with `Host: localhost`, and cannot be told apart.
// The launchers never pass --host; this is documented rather than engineered around.

const os = require('os');

function isThisMachine(hostname, interfaces = os.networkInterfaces()) {
  const h = String(hostname || '').replace(/^\[|\]$/g, '').toLowerCase().split('%')[0];
  if (!h) return false;
  if (h === 'localhost') return true;
  return Object.values(interfaces || {})
    .some((addrs) => (addrs || []).some((a) => String(a.address).toLowerCase().split('%')[0] === h));
}

function originAllowed(req, interfaces) {
  const origin = req.headers.origin;
  if (origin === undefined) return true;
  let originUrl = null;
  try { originUrl = new URL(origin); } catch { /* unparsable, e.g. "null" */ }
  const host = String(req.headers.host || '').toLowerCase();
  return !!(originUrl && originUrl.host && (originUrl.host === host || isThisMachine(originUrl.hostname, interfaces)));
}

const LOOPBACK_PEERS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const isLoopbackPeer = (req) => LOOPBACK_PEERS.has(String((req.socket && req.socket.remoteAddress) || ''));

const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);
function isLocalHostHeader(req) {
  const host = String(req.headers.host || '').toLowerCase();
  if (!host) return false;
  const name = host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : host.split(':')[0];
  return LOCAL_HOSTNAMES.has(name);
}

function requireLocal(req, res, next) {
  if (isLoopbackPeer(req) && isLocalHostHeader(req) && originAllowed(req)) return next();
  return res.status(403).json({ error: 'Only this computer can do that.' });
}

module.exports = { isThisMachine, originAllowed, isLoopbackPeer, isLocalHostHeader, requireLocal };
