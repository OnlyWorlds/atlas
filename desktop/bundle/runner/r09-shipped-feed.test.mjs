// B9 on the runner (the bundle job, §3): a shipped build without the release key checks for nothing.
// The shipped app, started on the runner (it reads no switch, so it starts visible), with
// OW_DESKTOP_UPDATE_FEED set in its environment and a local feed offering a newer build, makes no
// request to it in two minutes. In the source: one feed address, the release line's; the key enters
// only by `build.mjs shipped --installer --release`, from release/update.pub; the shell's config
// holds neither.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync, readFileSync, join, OUT, DESKTOP, PAIR, N1, sleep, feed, alive, postClose, verb } from './lib.mjs';

test('B9: one feed address, the key only in the release build, in the source', () => {
  const src = readFileSync(join(DESKTOP, 'src-tauri', 'src', 'update.rs'), 'utf8');
  assert.match(src, /const SHIPPED_ENDPOINTS: &\[&str\] = &\["https:\/\/static\.onlyworlds\.com\/desktop\/latest\.json"\];/);
  assert.match(src, /let Some\(pubkey\) = option_env!\("OW_DESKTOP_UPDATE_PUBKEY"\) else \{ return \};/, 'no key compiled in, no check');
  const build = readFileSync(join(DESKTOP, 'scripts', 'build.mjs'), 'utf8');
  assert.match(build, /if \(release\) process\.env\.OW_DESKTOP_UPDATE_PUBKEY = /);
  assert.match(build, /else if \(kind === 'shipped'\) delete process\.env\.OW_DESKTOP_UPDATE_PUBKEY;/);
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
