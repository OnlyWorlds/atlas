// B9 on the runner (the bundle job, §3): what ships checks for nothing. The shipped app, started on the
// runner (it reads no switch, so it starts visible), with OW_DESKTOP_UPDATE_FEED set in its environment
// and a local feed offering a newer build, makes no request to it in two minutes. Its feed list is
// empty in the source and its setting reads off.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync, readFileSync, join, OUT, DESKTOP, PAIR, N1, sleep, feed, alive, postClose, verb } from './lib.mjs';

test('B9: the shipped list is empty and its setting off, in the source', () => {
  const src = readFileSync(join(DESKTOP, 'src-tauri', 'src', 'update.rs'), 'utf8');
  assert.match(src, /const SHIPPED_ENDPOINTS: &\[&str\] = &\[\];/);
  assert.match(src, /#\[serde\(default\)\]\s+updates: bool,/, 'the setting defaults to off');
  const conf = JSON.parse(readFileSync(join(DESKTOP, 'src-tauri', 'tauri.conf.json'), 'utf8'));
  assert.deepEqual(conf.plugins.updater.endpoints, []);
  assert.equal(conf.plugins.updater.pubkey, '');
});

test('B9: the shipped app with a feed in its environment asks it nothing in two minutes', async () => {
  const f = await feed(readFileSync(join(PAIR, `OnlyWorlds_${N1}_x64-setup.exe`)), 'x');
  const exe = join(OUT, 'shipped', 'OnlyWorlds.exe');
  const p = spawn(exe, [], { env: { ...process.env, OW_DESKTOP_UPDATE_FEED: f.url }, stdio: 'ignore' });
  try {
    await sleep(120000);
    assert.equal(alive(p.pid), true, 'the app ran the two minutes');
    assert.deepEqual(f.seen, [], 'no request at the feed');
  } finally {
    f.close();
    postClose(p.pid);
    await sleep(3000);
    if (alive(p.pid)) process.kill(p.pid);
    // the service the shipped app started, by its own quit
    verb(['quit'], { exe: join(OUT, 'shipped', 'onlyworlds-service.exe') });
  }
});
