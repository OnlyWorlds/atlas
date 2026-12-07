// B7 and B4c (at an uninstall), on the runner (the bundle job, §3): N's uninstaller, run silent in
// place (`/S _?=<dir>`), with stand-ins of the three AI apps at their real paths under this user's
// home, holding `onlyworlds-local` and two other servers, a stand-in bridge holding the service's
// file, and a stand-in `claude` that records its arguments. The box rows use the pair's own
// `/OWDELETEDATA` (scripts/build-update-pair.mjs), which ticks "Delete app data" in the pair alone.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  spawn, existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync, rmSync, join, LOCAL, INSTALL, EXE, DATA, PAIR, N, N1,
  pairInstaller, runInstaller, uninstall, tidyAfterInPlace, verb, state, servicePid, launchAndWait, bridge, sameFiles, plantStandIns,
  holds, CODEX, DESKTOP_ROAMING, DESKTOP_PKG, CLAUDE_ARGS, clean, alive, sleep, read,
} from './lib.mjs';

beforeEach(clean);
after(clean);

/** Every file in a folder, path and bytes. */
function snapshot(dir) {
  const out = {};
  const walk = (d, rel) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name), r = rel ? `${rel}/${e.name}` : e.name; if (e.isDirectory()) walk(p, r); else out[r] = readFileSync(p).toString('base64'); } };
  if (existsSync(dir)) walk(dir, '');
  return out;
}

test('B7: the uninstall unconnects every AI app, quits the service, kills no bridge, keeps the data folder without the box', async () => {
  assert.equal(runInstaller(pairInstaller(N)), 0);
  plantStandIns();
  await launchAndWait();
  const br = await bridge('r07-bridge');
  const svc = servicePid();
  const before = snapshot(DATA);
  assert.equal(uninstall(['/S']), 0);
  tidyAfterInPlace();
  assert.match(read(CLAUDE_ARGS), /^mcp remove onlyworlds-local --scope user\s*$/m, 'claude was run so');
  for (const f of [CODEX, DESKTOP_ROAMING]) {
    assert.equal(holds(f), false, `${f} lost onlyworlds-local`);
    assert.match(read(f), /other-one/);
    assert.match(read(f), /other-two/);
  }
  assert.equal(alive(svc), false, 'the service is gone');
  assert.equal(alive(br.pid), true, 'the bridge is not');
  assert.ok(readdirSync(INSTALL).every((f) => /\.old-\d+$/.test(f)), 'nothing but files renamed aside: ' + readdirSync(INSTALL));
  const after = snapshot(DATA);
  const f = JSON.parse(Buffer.from(after['reconnect.json'], 'base64').toString());
  assert.deepEqual(f.clients, ['claude-code', 'codex', 'claude-desktop']);
  assert.equal(f.service_running, true);
  delete after['reconnect.json'];
  delete after['service.log']; // the service's own log, written to by its quit
  delete before['service.log'];
  assert.deepEqual(after, before, 'the data folder byte for byte as before, bar reconnect.json');
  br.close();
  await br.exited;
});

test('B7: Claude Desktop with the entry in one of its two files only: that file loses it too', async () => {
  assert.equal(runInstaller(pairInstaller(N)), 0);
  plantStandIns({ desktopFiles: ['roaming', 'pkg'], apps: ['claude-desktop'] });
  // the entry in the package's file alone
  const d = JSON.parse(read(DESKTOP_ROAMING));
  delete d.mcpServers['onlyworlds-local'];
  writeFileSync(DESKTOP_ROAMING, JSON.stringify(d, null, 2));
  const p = JSON.parse(read(DESKTOP_PKG));
  p.mcpServers['onlyworlds-local'] = { command: EXE, args: ['mcp'] };
  writeFileSync(DESKTOP_PKG, JSON.stringify(p, null, 2));
  assert.equal(uninstall(['/S']), 0);
  tidyAfterInPlace();
  assert.equal(holds(DESKTOP_PKG), false);
});

test('B7: with no AI app connected, reconnect.json is still written, its clients empty', async () => {
  assert.equal(runInstaller(pairInstaller(N)), 0);
  plantStandIns({ apps: [] });
  assert.equal(uninstall(['/S']), 0);
  tidyAfterInPlace();
  assert.deepEqual(JSON.parse(read(join(DATA, 'reconnect.json'))).clients, []);
});

test('B7: with the box, the service\'s data folder is gone; its parent\'s file and every link\'s target stay', async () => {
  assert.equal(runInstaller(pairInstaller(N)), 0);
  plantStandIns();
  await launchAndWait();
  verb(['quit']);
  await sleep(2000);
  const parentFile = join(LOCAL, 'OnlyWorlds', 'planted.txt');
  writeFileSync(parentFile, 'kept');
  const targetDir = join(LOCAL, 'ow-r07-target-dir');
  const targetFile = join(LOCAL, 'ow-r07-target-file.txt');
  mkdirSync(targetDir, { recursive: true });
  writeFileSync(join(targetDir, 'inside.txt'), 'kept');
  writeFileSync(targetFile, 'kept');
  spawnSync('cmd', ['/c', 'mklink', '/J', join(DATA, 'junction'), targetDir]);
  const sym = spawnSync('cmd', ['/c', 'mklink', join(DATA, 'link.txt'), targetFile]);
  assert.equal(uninstall(['/S', '/OWDELETEDATA']), 0);
  tidyAfterInPlace();
  assert.equal(existsSync(DATA), false, '%LOCALAPPDATA%\\OnlyWorlds\\service is gone');
  assert.equal(read(parentFile), 'kept', 'a file in %LOCALAPPDATA%\\OnlyWorlds is untouched');
  assert.equal(read(join(targetDir, 'inside.txt')), 'kept', 'the junction\'s target is untouched');
  if (sym.status === 0) assert.equal(read(targetFile), 'kept', 'the file symlink\'s target is untouched');
  else console.log('a file symlink cannot be made by this user here: that part is the owner\'s run');
  rmSync(targetDir, { recursive: true, force: true });
  rmSync(targetFile, { force: true });
});

test('A-S2: with the box, a data folder that is itself a junction goes as the link alone; its target and what is in it stay', async () => {
  assert.equal(runInstaller(pairInstaller(N)), 0);
  plantStandIns();
  await launchAndWait();
  verb(['quit']);
  await sleep(2000);
  // the service's folder moved aside, and a junction to it put in its place
  const target = join(LOCAL, 'ow-r07-service-target');
  rmSync(target, { recursive: true, force: true });
  spawnSync('cmd', ['/c', 'move', DATA, target]);
  writeFileSync(join(target, 'planted.txt'), 'kept');
  assert.equal(spawnSync('cmd', ['/c', 'mklink', '/J', DATA, target]).status, 0, 'the junction made');
  assert.equal(uninstall(['/S', '/OWDELETEDATA']), 0);
  tidyAfterInPlace();
  assert.equal(existsSync(DATA), false, 'the junction is gone');
  assert.equal(read(join(target, 'planted.txt')), 'kept', 'its target and what is in it are untouched');
  assert.ok(existsSync(join(target, 'token')), 'the service\'s own files in the target are untouched too');
  rmSync(target, { recursive: true, force: true });
});

test('B7: a claude that never exits: the uninstall still ends, inside two minutes', async () => {
  assert.equal(runInstaller(pairInstaller(N)), 0);
  plantStandIns({ claudeExit: 'hang' });
  const t = Date.now();
  assert.equal(uninstall(['/S']), 0);
  tidyAfterInPlace();
  assert.ok(Date.now() - t < 120000, `${Date.now() - t} ms`);
});

test('B7: in update mode nothing is released and nothing of the data folder removed', async () => {
  assert.equal(runInstaller(pairInstaller(N)), 0);
  plantStandIns();
  await launchAndWait();
  const before = snapshot(DATA);
  assert.equal(uninstall(['/S', '/UPDATE', '/OWDELETEDATA']), 0);
  tidyAfterInPlace();
  for (const f of [CODEX, DESKTOP_ROAMING]) assert.equal(holds(f), true, `${f} still connected`);
  assert.equal(existsSync(CLAUDE_ARGS) && read(CLAUDE_ARGS).includes('remove'), false, 'claude not run');
  const after = snapshot(DATA);
  assert.equal('reconnect.json' in after, false);
  for (const k of Object.keys(before)) if (k !== 'service.log') assert.ok(k in after, `${k} kept`);
});

test('B4c: at an uninstall, the second rename failing: the first renamed back, restore run, no delete', async () => {
  assert.equal(runInstaller(pairInstaller(N)), 0);
  plantStandIns({ apps: ['codex', 'claude-desktop'] });
  await launchAndWait();
  const br = await bridge('r04c-un');
  const holder = spawn('powershell', ['-NoProfile', '-Command', `$f=[IO.File]::Open('${join(INSTALL, 'node.exe')}','Open','Read','Read'); Start-Sleep -Seconds 600`], { stdio: 'ignore' });
  await sleep(2000);
  try {
    assert.notEqual(uninstall(['/S']), 0, 'the uninstall stopped');
    assert.ok(sameFiles(INSTALL, join(PAIR, `service-${N}`)), 'N\'s files whole');
    assert.ok(existsSync(join(INSTALL, 'OnlyWorlds-test.exe')), 'no delete');
    assert.deepEqual(readdirSync(INSTALL).filter((f) => /\.old-\d+$/.test(f)), []);
    for (const f of [CODEX, DESKTOP_ROAMING]) assert.equal(holds(f), true, `${f} holds onlyworlds-local again`);
    assert.equal(state(), 'not_running');
  } finally {
    process.kill(holder.pid);
    br.close();
    await br.exited;
  }
});
