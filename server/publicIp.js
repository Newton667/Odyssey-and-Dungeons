// "Show public IP" on the host panel. Contacts an outside service, so it runs ONLY when the user
// presses the button (never on page load, never in automated checks).
//   node --test server/publicIp.test.js

const PUBLIC_IP_ERROR = 'Could not look up your public address. Search "what is my IP" in a browser instead.';
const TIMEOUT_MS = 5000;
const IPV4_RE = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

const SERVICES = [
  { url: 'https://api.ipify.org?format=json', read: async (res) => { const b = await res.json(); return b && b.ip; } },
  { url: 'https://ipv4.icanhazip.com', read: (res) => res.text() },
];

/** This network's public IPv4 address, or an Error with PUBLIC_IP_ERROR. */
async function lookup(fetchImpl = fetch) {
  for (const s of SERVICES) {
    try {
      const res = await fetchImpl(s.url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) continue;
      const ip = String((await s.read(res)) || '').trim();
      if (IPV4_RE.test(ip)) return ip;
    } catch { /* try the next service */ }
  }
  throw new Error(PUBLIC_IP_ERROR);
}

module.exports = { lookup, PUBLIC_IP_ERROR };
