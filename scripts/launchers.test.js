// Static checks on the two launchers. They cannot be run for real in a test, but the mistakes
// that have actually shipped are all visible in the text:  node --test scripts/launchers.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const bat = fs.readFileSync(path.join(root, 'start.bat'), 'latin1');
const sh = fs.readFileSync(path.join(root, 'start.sh'), 'utf8');
const batLines = bat.split('\r\n');
const count = (text, needle) => text.split(needle).length - 1;

test('start.bat: CRLF line endings throughout (cmd.exe mis-finds labels in an LF file)', () => {
  assert.equal(bat.replace(/\r\n/g, '').includes('\n'), false, 'a bare LF line ending');
  assert.equal(bat.replace(/\r\n/g, '').includes('\r'), false, 'a stray CR');
});

test('start.bat: plain ASCII (cmd.exe reads it in the console code page, not UTF-8)', () => {
  const bad = batLines.findIndex(l => /[^\x09\x20-\x7e]/.test(l));
  assert.equal(bad, -1, `non-ASCII character on line ${bad + 1}`);
});

test('start.bat: every GOTO and CALL target exists, and no label is defined twice', () => {
  const labels = batLines.filter(l => /^:[A-Za-z_]/.test(l)).map(l => l.slice(1).trim().toUpperCase());
  assert.equal(new Set(labels).size, labels.length, 'duplicate label');
  const code = batLines.filter(l => !/^\s*(::|echo\b)/i.test(l)).join('\n');   // not comments or messages
  const targets = [...code.matchAll(/\b(?:goto|call)\s+:?([A-Za-z_]\w*)/gi)]
    .filter(m => !/^call\s+[^:]/i.test(m[0]))          // `call node …` runs a program, not a label
    .map(m => m[1].toUpperCase());
  assert.ok(targets.length > 10);
  for (const t of targets) assert.ok(labels.includes(t), `missing label :${t}`);
});

// The bug this file was written for: the "is Node.js installed?" retry loop opened the download
// page on EVERY pass. Started without a keyboard (double-clicked on Linux, where .bat opens in
// Wine) "press any key" returns at once, and it opened the page about 13 times a second, forever.
test('each download page is opened from exactly one place, outside the retry path', () => {
  assert.equal(count(bat, 'start "" "https://nodejs.org'), 1);
  assert.equal(count(bat, 'start "" "https://git-scm.com'), 1);
  assert.equal(count(sh, 'open_url "https://nodejs.org'), 1);
  assert.equal(count(sh, 'open_url "https://git-scm.com'), 1);
  // bat: the retry jumps back to CHECK_NODE; the open sits on the first-try-only branch.
  const open = batLines.findIndex(l => l.includes('start "" "https://nodejs.org'));
  const firstOnly = batLines.findIndex(l => /if !NODE_TRIES! gtr 1 goto NODE_AGAIN/i.test(l));
  const again = batLines.findIndex(l => /^:NODE_AGAIN/i.test(l));
  assert.ok(firstOnly !== -1 && firstOnly < open && open < again, 'the page open must be skipped on a retry');
  // sh: guarded by the `asked` flag.
  const shOpen = sh.indexOf('open_url "https://nodejs.org');
  assert.ok(sh.lastIndexOf('if [ "$asked" = 0 ]', shOpen) !== -1 && shOpen - sh.lastIndexOf('if [ "$asked" = 0 ]', shOpen) < 500);
});

test('start.bat: every retry loop is bounded and gives up', () => {
  for (const counter of ['NODE_TRIES', 'GIT_TRIES', 'CLONE_TRIES']) {
    assert.match(bat, new RegExp(`set /a ${counter}\\+=1`), `${counter} is never counted`);
    assert.match(bat, new RegExp(`if !${counter}! gtr \\d+ goto GIVE_UP`), `${counter} has no limit`);
  }
});

test('start.bat: recognises Wine before it looks for Node.js, and hands over to start.sh', () => {
  const wine = bat.indexOf('if not defined ON_WINE goto NOT_WINE');
  const node = bat.indexOf('call :FIND_NODE');
  assert.ok(wine !== -1 && node !== -1 && wine < node);
  assert.match(bat, /start \/D "%~dp0\." \/unix \/bin\/bash start\.sh/);
});

test('start.sh: LF line endings, valid bash, and every prompt can fail without spinning', () => {
  assert.equal(sh.includes('\r'), false);
  if (process.platform !== 'win32') {
    const r = spawnSync('bash', ['-n', path.join(root, 'start.sh')], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  }
  // Inside a retry loop a `read` that fails (no terminal) must leave, not go round again.
  const loops = [...sh.matchAll(/^[ \t]*(?:until|while) [^\n]*; do\n([\s\S]*?)^[ \t]*done/gm)].map(m => m[1]);
  assert.ok(loops.length >= 3);
  for (const body of loops) {
    for (const line of body.split('\n').filter(l => /^\s*read /.test(l))) assert.match(line, /\|\| exit 1/, line.trim());
  }
});
