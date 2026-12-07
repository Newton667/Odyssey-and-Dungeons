// Unit test for server/netInfo.js. Node's built-in runner, no extra deps:
//   node --test server/netInfo.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { lanAddresses, normalizeServerUrl, formatHostAddress } = require('./netInfo.js');

test('normalizeServerUrl accepts the usual ways people type an address', () => {
  assert.deepEqual(normalizeServerUrl('1.2.3.4'), { ok: true, url: 'http://1.2.3.4:3005' });
  assert.deepEqual(normalizeServerUrl('1.2.3.4:3005'), { ok: true, url: 'http://1.2.3.4:3005' });
  assert.deepEqual(normalizeServerUrl('  1.2.3.4:4000  '), { ok: true, url: 'http://1.2.3.4:4000' });
  assert.deepEqual(normalizeServerUrl('http://host:3005/'), { ok: true, url: 'http://host:3005' });
  assert.deepEqual(normalizeServerUrl('http://host:80'), { ok: true, url: 'http://host:80' });
  assert.deepEqual(normalizeServerUrl('name.duckdns.org'), { ok: true, url: 'http://name.duckdns.org:3005' });
  assert.deepEqual(normalizeServerUrl('[2001:db8::1]:3005'), { ok: true, url: 'http://[2001:db8::1]:3005' });
  const https = normalizeServerUrl('https://x.example');
  assert.equal(https.ok, true);
  assert.match(https.url, /^https:\/\/x\.example/);
  assert.equal(normalizeServerUrl('1.2.3.4', 4100).url, 'http://1.2.3.4:4100');
});

test('normalizeServerUrl refuses other schemes, credentials, paths and queries', () => {
  for (const bad of ['ftp://1.2.3.4', 'http://user@1.2.3.4', 'http://1.2.3.4/path', 'http://1.2.3.4/?q=1', '', '   ', 'http://1.2.3.4:99999', 'javascript:alert(1)', 5, null]) {
    const r = normalizeServerUrl(bad);
    assert.equal(r.ok, false, `should refuse ${JSON.stringify(bad)}`);
    assert.ok(r.error, `error text for ${JSON.stringify(bad)}`);
  }
});

test('formatHostAddress brackets IPv6', () => {
  assert.equal(formatHostAddress('1.2.3.4', 3005), '1.2.3.4:3005');
  assert.equal(formatHostAddress('2001:db8::1', 3005), '[2001:db8::1]:3005');
});

test('lanAddresses: IPv4, not loopback or link-local, private ranges first, interface kept', () => {
  const fixture = {
    lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }, { address: '::1', family: 'IPv6', internal: true }],
    tailscale0: [{ address: '100.64.0.5', family: 'IPv4', internal: false }],
    docker0: [{ address: '172.17.0.1', family: 'IPv4', internal: false }],
    eth1: [{ address: '169.254.3.4', family: 'IPv4', internal: false }],
    wlan0: [{ address: '192.168.1.20', family: 'IPv4', internal: false }, { address: 'fe80::1', family: 'IPv6', internal: false }],
  };
  const list = lanAddresses(fixture);
  const addrs = list.map(a => a.address);
  assert.equal(addrs.includes('127.0.0.1'), false);
  assert.equal(addrs.includes('169.254.3.4'), false);
  assert.equal(addrs.some(a => a.includes(':')), false);
  assert.deepEqual(list[0], { address: '192.168.1.20', iface: 'wlan0' });
  assert.deepEqual(list.map(a => a.iface), ['wlan0', 'docker0', 'tailscale0']);
  // Node 18.0–18.3 reported family as a number
  assert.deepEqual(lanAddresses({ en0: [{ address: '10.0.0.7', family: 4, internal: false }] }), [{ address: '10.0.0.7', iface: 'en0' }]);
});
