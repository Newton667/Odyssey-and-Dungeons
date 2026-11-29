// Unit test for server/mongoConnect.js. Node's built-in runner, no extra deps:
//   node --test server/mongoConnect.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { isSrvLookupFailure, buildStandardUri, parseDohAnswers, connectWithFallback, friendlyError, PUBLIC_DNS } = require('./mongoConnect.js');

const srvErr = (code = 'ECONNREFUSED') => Object.assign(new Error(`querySrv ${code} _mongodb._tcp.cluster0.abc.mongodb.net`), { code, syscall: 'querySrv', hostname: '_mongodb._tcp.cluster0.abc.mongodb.net' });
const SRV = 'mongodb+srv://user:p%40ss@cluster0.abc.mongodb.net/dnd-local?retryWrites=true&w=majority&appName=Cluster0';
const HOSTS = [{ name: 'shard-00-00.abc.mongodb.net', port: 27017 }, { name: 'shard-00-01.abc.mongodb.net', port: 27017 }, { name: 'shard-00-02.abc.mongodb.net', port: 27017 }];

test('isSrvLookupFailure: the address-lookup errors, and nothing else', () => {
  assert.equal(isSrvLookupFailure(srvErr('ECONNREFUSED')), true);
  assert.equal(isSrvLookupFailure(srvErr('ETIMEOUT')), true);
  assert.equal(isSrvLookupFailure(srvErr('ENOTFOUND')), true);
  assert.equal(isSrvLookupFailure(Object.assign(new Error('queryTxt ESERVFAIL cluster0.abc.mongodb.net'), { syscall: 'queryTxt' })), true);
  // wrapped by the driver: only the message survives
  assert.equal(isSrvLookupFailure(new Error('querySrv ECONNREFUSED _mongodb._tcp.cluster0.abc.mongodb.net')), true);
  assert.equal(isSrvLookupFailure(new Error('bad auth : authentication failed')), false);
  assert.equal(isSrvLookupFailure(new Error('connect ECONNREFUSED 127.0.0.1:27017')), false);
  assert.equal(isSrvLookupFailure(new Error('Could not connect to any servers in your MongoDB Atlas cluster')), false);
  assert.equal(isSrvLookupFailure(null), false);
});

test('buildStandardUri: hosts listed, credentials and database kept verbatim, TLS on, options merged', () => {
  const uri = buildStandardUri(SRV, HOSTS, ['authSource=admin&replicaSet=atlas-xyz-shard-0']);
  assert.equal(uri, 'mongodb://user:p%40ss@shard-00-00.abc.mongodb.net:27017,shard-00-01.abc.mongodb.net:27017,shard-00-02.abc.mongodb.net:27017/dnd-local?tls=true&authSource=admin&replicaSet=atlas-xyz-shard-0&retryWrites=true&w=majority&appName=Cluster0');
});

test('buildStandardUri: the user\'s own options win over the TXT record; no database, no options, no credentials', () => {
  assert.match(buildStandardUri('mongodb+srv://u:p@h.example.net/db?authSource=other&tls=false', HOSTS, ['authSource=admin']), /\/db\?authSource=other&tls=false$/);
  assert.equal(buildStandardUri('mongodb+srv://u:p@h.example.net', [{ name: 'a.example.net', port: 27018 }], []), 'mongodb://u:p@a.example.net:27018/?tls=true');
  assert.equal(buildStandardUri('mongodb+srv://h.example.net/x', [{ name: 'a.example.net', port: 1 }], []), 'mongodb://a.example.net:1/x?tls=true');
});

test('buildStandardUri: not an SRV string, or no hosts → null', () => {
  assert.equal(buildStandardUri('mongodb://localhost:27017/x', HOSTS, []), null);
  assert.equal(buildStandardUri(SRV, [], []), null);
  assert.equal(buildStandardUri(undefined, HOSTS, []), null);
});

test('parseDohAnswers: SRV and TXT answers from a DNS-over-HTTPS JSON reply', () => {
  const srv = parseDohAnswers({ Status: 0, Answer: [
    { name: '_mongodb._tcp.c.abc.mongodb.net', type: 33, data: '0 0 27017 shard-00-00.abc.mongodb.net.' },
    { name: '_mongodb._tcp.c.abc.mongodb.net', type: 33, data: '0 0 27017 shard-00-01.abc.mongodb.net.' },
    { name: 'x', type: 5, data: 'cname.example.' },
  ] }, 33);
  assert.deepEqual(srv, [{ name: 'shard-00-00.abc.mongodb.net', port: 27017 }, { name: 'shard-00-01.abc.mongodb.net', port: 27017 }]);
  const txt = parseDohAnswers({ Answer: [{ type: 16, data: '"authSource=admin&replicaSet=atlas-xyz-shard-0"' }] }, 16);
  assert.deepEqual(txt, ['authSource=admin&replicaSet=atlas-xyz-shard-0']);
  assert.deepEqual(parseDohAnswers({ Status: 3 }, 33), []);
  assert.deepEqual(parseDohAnswers(null, 33), []);
});

// A fake world: which DNS servers are set decides whether the SRV lookup "works".
function world({ systemWorks = false, publicWorks = false, dohHosts = null, otherError = null } = {}) {
  const state = { servers: ['192.168.1.1'], calls: [], log: [] };
  const deps = {
    getServers: () => [...state.servers],
    setServers: (s) => { state.servers = [...s]; },
    log: (m) => state.log.push(m),
    resolveOverHttps: async () => (dohHosts ? { hosts: dohHosts, txt: ['authSource=admin&replicaSet=rs0'] } : null),
  };
  const connect = async (uri) => {
    state.calls.push(uri.startsWith('mongodb+srv') ? `srv@${state.servers[0]}` : 'standard');
    if (otherError) throw otherError;
    if (!uri.startsWith('mongodb+srv')) return 'connected';
    const usingPublic = PUBLIC_DNS.includes(state.servers[0]);
    if ((usingPublic && publicWorks) || (!usingPublic && systemWorks)) return 'connected';
    throw srvErr();
  };
  return { state, deps, connect };
}

test('connectWithFallback: works first time → nothing else is touched', async () => {
  const w = world({ systemWorks: true });
  assert.deepEqual(await connectWithFallback(SRV, w.connect, w.deps), { result: 'connected', via: 'direct' });
  assert.deepEqual(w.state.calls, ['srv@192.168.1.1']);
  assert.deepEqual(w.state.servers, ['192.168.1.1']);
});

test('connectWithFallback: the lookup is refused → retried through public DNS servers, which stay set', async () => {
  const w = world({ publicWorks: true });
  assert.deepEqual(await connectWithFallback(SRV, w.connect, w.deps), { result: 'connected', via: 'public-dns' });
  assert.deepEqual(w.state.calls, ['srv@192.168.1.1', `srv@${PUBLIC_DNS[0]}`]);
  assert.deepEqual(w.state.servers, PUBLIC_DNS);
});

test('connectWithFallback: public DNS blocked too → address looked up over HTTPS, plain host list used', async () => {
  const w = world({ dohHosts: HOSTS });
  assert.deepEqual(await connectWithFallback(SRV, w.connect, w.deps), { result: 'connected', via: 'https-lookup' });
  assert.deepEqual(w.state.calls, ['srv@192.168.1.1', `srv@${PUBLIC_DNS[0]}`, 'standard']);
  assert.deepEqual(w.state.servers, ['192.168.1.1'], 'the DNS servers that did not help are put back');
});

test('connectWithFallback: everything fails → the lookup error comes back, DNS servers restored', async () => {
  const w = world({});
  await assert.rejects(() => connectWithFallback(SRV, w.connect, w.deps), /querySrv ECONNREFUSED/);
  assert.deepEqual(w.state.servers, ['192.168.1.1']);
});

test('connectWithFallback: any other failure (wrong password) is NOT retried', async () => {
  const w = world({ otherError: new Error('bad auth : authentication failed') });
  await assert.rejects(() => connectWithFallback(SRV, w.connect, w.deps), /bad auth/);
  assert.deepEqual(w.state.calls, ['srv@192.168.1.1']);
});

test('connectWithFallback: a plain mongodb:// string has no lookup to work around', async () => {
  const w = world({});
  assert.deepEqual(await connectWithFallback('mongodb://localhost:27017/x', w.connect, w.deps), { result: 'connected', via: 'direct' });
});

test('friendlyError: says what a lookup failure is and what to try', () => {
  const m = friendlyError(srvErr());
  assert.match(m, /look up the database's address/i);
  assert.match(m, /1\.1\.1\.1/);
  assert.match(m, /querySrv ECONNREFUSED/);
});

test('friendlyError: a blocked internet address names the Atlas setting the DM must change', () => {
  const atlas = new Error("Could not connect to any servers in your MongoDB Atlas cluster. One common reason is that you're trying to access the database from an IP that isn't whitelisted. Make sure your current IP address is on your Atlas cluster's IP whitelist");
  const m = friendlyError(atlas);
  assert.match(m, /Network Access/);
  assert.match(m, /Allow Access from Anywhere/);
  assert.match(m, /DM/);
});

test('friendlyError: wrong user or password says to copy the string again', () => {
  for (const msg of ['bad auth : authentication failed', 'Authentication failed.']) {
    const m = friendlyError(new Error(msg));
    assert.match(m, /username or password/i);
    assert.match(m, new RegExp(msg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
});

test('friendlyError: anything else passes through unchanged', () => {
  assert.equal(friendlyError(new Error('Invalid scheme, expected connection string to start with "mongodb://"')), 'Invalid scheme, expected connection string to start with "mongodb://"');
  assert.equal(friendlyError(undefined), 'unknown error');
});
