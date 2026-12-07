// Unit test for server/publicIp.js. Fake fetch only — never contacts an outside service:
//   node --test server/publicIp.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { lookup, PUBLIC_IP_ERROR } = require('./publicIp.js');

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const text = (status, body) => new Response(body, { status, headers: { 'Content-Type': 'text/plain' } });
function fake(first, second) {
  const f = async (url, opts) => {
    f.calls.push({ url, opts });
    const a = f.calls.length === 1 ? first : second;
    if (a instanceof Error) throw a;
    return typeof a === 'function' ? a() : a;
  };
  f.calls = [];
  return f;
}

test('the first service answers → its address; the second is not asked', async () => {
  const f = fake(json(200, { ip: '203.0.113.7' }), text(200, '198.51.100.1'));
  assert.equal(await lookup(f), '203.0.113.7');
  assert.equal(f.calls.length, 1);
  assert.match(f.calls[0].url, /^https:\/\/api\.ipify\.org/);
});

test('the first service fails → the second (trimmed)', async () => {
  const f = fake(new TypeError('fetch failed'), text(200, '203.0.113.8\n'));
  assert.equal(await lookup(f), '203.0.113.8');
  assert.equal(f.calls.length, 2);
  assert.match(f.calls[1].url, /^https:\/\/ipv4\.icanhazip\.com/);
});

test('the first service answers 500 → the second', async () => {
  assert.equal(await lookup(fake(json(500, { error: 'x' }), text(200, '203.0.113.9'))), '203.0.113.9');
});

test('nothing usable → the sentence for the page', async () => {
  await assert.rejects(lookup(fake(json(200, { ip: '<html>' }), text(200, 'not an ip'))), (err) => err.message === PUBLIC_IP_ERROR);
  assert.equal(PUBLIC_IP_ERROR, 'Could not look up your public address. Search "what is my IP" in a browser instead.');
});

test('IPv4 only, valid octets only', async () => {
  await assert.rejects(lookup(fake(json(200, { ip: '2001:db8::1' }), text(200, '2001:db8::1'))), (err) => err.message === PUBLIC_IP_ERROR);
  await assert.rejects(lookup(fake(json(200, { ip: '999.1.1.1' }), text(200, '999.1.1.1'))), (err) => err.message === PUBLIC_IP_ERROR);
});

test('every call carries a timeout signal', async () => {
  const f = fake(new TypeError('fetch failed'), text(200, '203.0.113.8'));
  await lookup(f);
  assert.equal(f.calls.length, 2);
  for (const c of f.calls) assert.ok(c.opts && c.opts.signal, c.url);
});
