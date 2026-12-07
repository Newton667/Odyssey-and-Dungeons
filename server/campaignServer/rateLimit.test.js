// Unit test for server/campaignServer/rateLimit.js. Node's built-in runner, no extra deps:
//   node --test server/campaignServer/rateLimit.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { createFailureLimiter, createRequestLimiter } = require('./rateLimit.js');

function clock() {
  const c = { t: 0 };
  c.now = () => c.t;
  return c;
}

test('5 failures block for a minute; 4 do not', () => {
  const c = clock();
  const l = createFailureLimiter({ now: c.now });
  for (let i = 0; i < 4; i++) l.fail('k');
  assert.equal(l.blockedFor('k'), 0);
  l.fail('k');
  assert.equal(l.blockedFor('k'), 60000);
  c.t += 30000;
  assert.equal(l.blockedFor('k'), 30000);
});

test('repeat offenders: the block doubles and never passes an hour', () => {
  const c = clock();
  const l = createFailureLimiter({ now: c.now });
  const expected = [60000, 120000, 240000, 480000, 960000, 1920000, 3600000, 3600000];
  for (const want of expected) {
    for (let i = 0; i < 5; i++) l.fail('k');
    assert.equal(l.blockedFor('k'), want);
    c.t += want + 1;
    assert.equal(l.blockedFor('k'), 0);
  }
});

test('reset clears the block and the count', () => {
  const c = clock();
  const l = createFailureLimiter({ now: c.now });
  for (let i = 0; i < 5; i++) l.fail('k');
  assert.ok(l.blockedFor('k') > 0);
  l.reset('k');
  assert.equal(l.blockedFor('k'), 0);
  for (let i = 0; i < 4; i++) l.fail('k');
  assert.equal(l.blockedFor('k'), 0);
});

test('reset keeps the strikes: a guesser sharing a real player\'s address still gets doubling blocks', () => {
  const c = clock();
  const l = createFailureLimiter({ now: c.now });
  for (let i = 0; i < 5; i++) l.fail('k');
  assert.equal(l.blockedFor('k'), 60000);
  c.t += 60001;
  l.reset('k'); // the real player logs in
  for (let i = 0; i < 5; i++) l.fail('k');
  assert.equal(l.blockedFor('k'), 120000);
});

test('reset with no strikes forgets the client entirely', () => {
  const c = clock();
  const l = createFailureLimiter({ now: c.now });
  l.fail('k');
  l.reset('k');
  assert.equal(l.size(), 0);
});

test('failures older than the window are forgotten', () => {
  const c = clock();
  const l = createFailureLimiter({ now: c.now });
  for (let i = 0; i < 4; i++) l.fail('k');
  c.t += 600001;
  l.fail('k');
  assert.equal(l.blockedFor('k'), 0);
});

test('keys are independent', () => {
  const c = clock();
  const l = createFailureLimiter({ now: c.now });
  for (let i = 0; i < 5; i++) l.fail('a');
  assert.ok(l.blockedFor('a') > 0);
  assert.equal(l.blockedFor('b'), 0);
});

test('the failure map is bounded at 10 000 entries (oldest dropped)', () => {
  const c = clock();
  const l = createFailureLimiter({ now: c.now });
  l.fail('first'); // 1 failure
  for (let i = 0; i < 10000; i++) l.fail(`k${i}`);
  assert.ok(l.size() <= 10000);
  // 'first' was dropped: 4 more failures make 4, not 5
  for (let i = 0; i < 4; i++) l.fail('first');
  assert.equal(l.blockedFor('first'), 0);
});

test('request limiter: over perMinute → true, a new minute starts fresh', () => {
  const c = clock();
  const r = createRequestLimiter({ perMinute: 3, now: c.now });
  assert.equal(r.hit('k'), false);
  assert.equal(r.hit('k'), false);
  assert.equal(r.hit('k'), false);
  assert.equal(r.hit('k'), true);
  assert.equal(r.hit('other'), false);
  c.t += 60001;
  assert.equal(r.hit('k'), false);
});

test('request limiter map is bounded', () => {
  const c = clock();
  const r = createRequestLimiter({ perMinute: 3, now: c.now });
  for (let i = 0; i < 10050; i++) r.hit(`k${i}`);
  assert.ok(r.size() <= 10000);
});
