// S3. The door opens to this user's programs with the token, and to nothing else (spec §2b).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SERVICE, sandbox, startService, verb, cleanup, rawDoor, token, pipeName, sid, Bridge, text, waitFor, sleep } from '../lib/harness.mjs';

function daclOf(path) {
  const r = spawnSync('powershell', ['-NoProfile', '-Command', `(Get-Acl -LiteralPath '${path.replace(/'/g, "''")}').Sddl`], { encoding: 'utf8', windowsHide: true });
  const s = r.stdout.trim();
  return s.slice(s.indexOf('D:'));
}

test('D1: every instance read back holds this user alone, with the rights named, protected', async () => {
  const sb = sandbox('s3-d1');
  try {
    await startService(sb);
    const r = verb(sb, ['door-sddl', '6']);
    assert.equal(r.code, 0, r.stdout);
    assert.equal(r.json.instances.length, 6);
    for (const s of r.json.instances) {
      assert.equal(typeof s, 'string', JSON.stringify(s));
      // FILE_GENERIC_READ | FILE_GENERIC_WRITE (which holds FILE_CREATE_PIPE_INSTANCE) = 0x12019f
      assert.match(s, new RegExp(`^D:P\\(A;;(0x12019f|FRFW|FWFR);;;${sid()}\\)$`, 'i'), s);
    }
  } finally {
    await cleanup(sb);
  }
});

test('D2: every instance is made with PIPE_REJECT_REMOTE_CLIENTS (read in the source)', () => {
  const src = readFileSync(join(SERVICE, 'src', 'win', 'pipe.rs'), 'utf8');
  const body = src.slice(src.indexOf('pub fn instance('), src.indexOf('pub async fn serve('));
  assert.match(body, /\.reject_remote_clients\(true\)/);
  assert.match(body, /\.first_pipe_instance\(first\)/);
  // every instance, the first included, comes from instance()
  assert.equal((src.match(/ServerOptions::new\(\)/g) || []).length, 1);
});

test('D3: a planted process holding the name first: the service exits 2 with its line; the bridge and the verbs send it nothing', async () => {
  const sb = sandbox('s3-d3');
  let received = 0;
  const squatter = createServer((s) => { s.on('data', (d) => { received += d.length; }); });
  await new Promise((r) => squatter.listen(pipeName(sb), r));
  try {
    const svc = await startService(sb, { wait: false });
    const code = await svc.exited;
    assert.equal(code, 2);
    assert.equal(svc.out.trim(), 'another program holds the door');
    assert.match(readFileSync(join(sb.data, 'service.log'), 'utf8'), /another program holds the door/);
    // a token, as if a service had run before: no client may send it to the squatter
    writeFileSync(join(sb.data, 'token'), 'a'.repeat(64));
    const st = verb(sb, ['status']);
    assert.equal(st.code, 0);
    assert.equal(st.json.state, 'not_ours');
    const w = verb(sb, ['worlds']);
    assert.equal(w.code, 1);
    assert.equal(w.json.error.code, 'not_ours');
    const b = new Bridge(sb);
    await b.init('d3');
    const c = await b.tool('list_worlds', {});
    assert.equal(text(c), 'Another program is in the place of OnlyWorlds on this computer, so nothing was read.');
    await b.close();
    await sleep(300);
    assert.equal(received, 0, 'the squatter received nothing');
  } finally {
    squatter.close();
    await cleanup(sb);
  }
});

async function closedWithNoAnswer(sb, line) {
  const s = await rawDoor(sb);
  let got = '';
  s.on('data', (d) => { got += d; });
  const closed = new Promise((r) => s.on('close', r));
  if (line !== null) s.write(line + '\n');
  await Promise.race([closed, sleep(7000)]);
  return { closed: s.destroyed || s.readableEnded, got };
}

test('D4: no token, a wrong token, the right one with one byte changed: closed with no answer; the right one is answered', async () => {
  const sb = sandbox('s3-d4');
  try {
    await startService(sb);
    const t = token(sb);
    assert.match(t, /^[0-9a-f]{64}$/);
    const flip = t.slice(0, 10) + (t[10] === 'a' ? 'b' : 'a') + t.slice(11);
    for (const [what, params] of [
      ['no token', { role: 'control', pid: 1 }],
      ['a wrong token', { token: 'f'.repeat(64), role: 'control', pid: 1 }],
      ['one byte changed', { token: flip, role: 'control', pid: 1 }],
    ]) {
      const r = await closedWithNoAnswer(sb, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ow/hello', params }));
      assert.ok(r.closed, `${what}: closed`);
      assert.equal(r.got, '', `${what}: no answer`);
    }
    // a first line that does not come inside 5 s closes the connection
    const silent = await closedWithNoAnswer(sb, null);
    assert.ok(silent.closed, 'silent: closed');
    const ok = await rawDoor(sb);
    const answer = await new Promise((r) => { ok.once('data', (d) => r(String(d))); ok.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ow/hello', params: { token: t, role: 'control', pid: 1 } }) + '\n'); });
    assert.match(answer, /"result"/);
    ok.destroy();
  } finally {
    await cleanup(sb);
  }
});

test('D4: the token file holds this user only, at the pause just after it is made and later; the data folder too', async () => {
  const sb = sandbox('s3-token', { OW_SERVICE_PAUSE: 'token-written' });
  try {
    await startService(sb, { wait: false });
    const f = join(sb.data, 'token');
    await waitFor(() => existsSync(f), 15000, 'the token file');
    const me = sid();
    assert.equal(daclOf(f), `D:P(A;;FA;;;${me})`, 'at the pause');
    writeFileSync(join(sb.data, 'go-token-written'), '');
    await waitFor(() => verb(sb, ['status']).json?.state === 'on', 15000, 'the service');
    assert.equal(daclOf(f), `D:P(A;;FA;;;${me})`, 'later');
    assert.match(readFileSync(f, 'utf8'), /^[0-9a-f]{64}$/);
  } finally {
    await cleanup(sb);
  }
  // a data folder the service makes itself is closed the same way
  const sb2 = sandbox('s3-dir');
  const fresh = join(sb2.dir, 'fresh-data');
  sb2.env.OW_SERVICE_DATA_DIR = fresh;
  sb2.data = fresh;
  try {
    await startService(sb2);
    assert.equal(daclOf(fresh), `D:P(A;OICI;FA;;;${sid()})`);
  } finally {
    await cleanup(sb2);
  }
});

test('D4: a token file that cannot be used stops the service (3); it never makes another over it', async () => {
  const sb = sandbox('s3-badtoken');
  writeFileSync(join(sb.data, 'token'), 'not a token');
  try {
    const svc = await startService(sb, { wait: false });
    assert.equal(await svc.exited, 3);
    assert.equal(svc.out.trim(), 'the token file cannot be used');
    assert.equal(readFileSync(join(sb.data, 'token'), 'utf8'), 'not a token');
  } finally {
    await cleanup(sb);
  }
});

test('D4: the comparison is constant-time (read in the source)', () => {
  const conn = readFileSync(join(SERVICE, 'src', 'service', 'conn.rs'), 'utf8');
  assert.match(conn, /crate::util::ct_eq\(t\.as_bytes\(\), &svc\.token\)/);
  const util = readFileSync(join(SERVICE, 'src', 'util.rs'), 'utf8');
  const body = util.slice(util.indexOf('pub fn ct_eq'), util.indexOf('pub fn shown_text'));
  assert.match(body, /diff \|= a\[i\] \^ b\[i\]/);
  assert.doesNotMatch(body.slice(body.indexOf('for i')), /return false/, 'no early return inside the loop');
});

test('the bad switch line, and a switch a verb cannot take', async () => {
  const sb = sandbox('s3-switch', { OW_SERVICE_PIPE: 'Not Allowed!' });
  const svc = await startService(sb, { wait: false });
  assert.equal(await svc.exited, 4);
  assert.equal(svc.out.trim(), 'bad switch OW_SERVICE_PIPE');
  const v = verb(sb, ['status']);
  assert.equal(v.code, 1);
  assert.equal(v.json.error.code, 'bad_request');
});
