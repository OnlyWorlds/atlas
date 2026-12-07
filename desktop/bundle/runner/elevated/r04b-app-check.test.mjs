// B4b (the bundle job, §3): a refused app check changes nothing, at an install and at an uninstall.
// In a silent run the template's own app check does not ask: it closes the app through Restart
// Manager, and refuses only when it may not. So the refusal is made as it comes for a person whose
// app runs elevated: N installed by the standard user the job made, N's app started from that
// install by the job's elevated user, then N+1's installer (and later N's uninstaller) run silent by
// the standard user, who may not close it. The service's pid and files, the absence of anything
// renamed aside, and every AI app's entry are read before and after.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PAIR, N, N1, NAME, SERVICE_FILES, alive, sleep, waitFor } from '../lib.mjs';
import { elevated, makeUser, asUser, userFolders, removeUser } from '../users.mjs';

let user = null;
let app = null;
after(() => {
  if (app && alive(app.pid)) process.kill(app.pid);
  if (user) removeUser(user);
});

test('B4b: the app check refused at an install and at an uninstall: nothing quit, renamed or released', async (t) => {
  if (!elevated()) return t.skip('the job is not elevated: B4b\'s refusal needs an app the installing user may not close');
  user = makeUser();
  const u = userFolders(user);
  const install = join(u.local, 'Programs', 'OnlyWorlds');
  const exe = join(install, 'onlyworlds-service.exe');
  const run = (file, args) => asUser(user, file, args, { tag: 'b4b' });
  const status = () => { const r = run(exe, ['status']); try { return JSON.parse(r.output.trim().split(/\r?\n/).pop()); } catch { return null; } };
  assert.equal(run(join(PAIR, `OnlyWorlds_${N}_x64-setup.exe`), ['/S']).code, 0, 'N installed by the standard user');
  // the stand-ins: Codex's file and Claude Desktop's, each holding onlyworlds-local
  const codex = join(u.home, '.codex', 'config.toml');
  const desk = join(u.roaming, 'Claude', 'claude_desktop_config.json');
  mkdirSync(join(u.home, '.codex'), { recursive: true });
  mkdirSync(join(u.roaming, 'Claude'), { recursive: true });
  writeFileSync(codex, `[mcp_servers.${NAME}]\ncommand = '${exe}'\nargs = ["mcp"]\n\n[mcp_servers.other]\ncommand = "a.exe"\n`);
  writeFileSync(desk, JSON.stringify({ mcpServers: { [NAME]: { command: exe, args: ['mcp'] }, other: { command: 'a.exe' } } }, null, 2));
  spawnSync('icacls', [join(u.home, '.codex'), '/grant', `${user.name}:(OI)(CI)F`, '/T', '/Q']);
  spawnSync('icacls', [join(u.roaming, 'Claude'), '/grant', `${user.name}:(OI)(CI)F`, '/T', '/Q']);
  run(exe, ['launch']);
  await waitFor(() => status()?.state === 'on', 30000, 'the user\'s service');
  const before = { pid: status()?.test?.pid ?? null, files: SERVICE_FILES.map((f) => readFileSync(join(install, f)).toString('base64')), codex: readFileSync(codex, 'utf8'), desk: readFileSync(desk, 'utf8') };
  // N's app, from that install, started by the elevated user: hidden, a data folder of its own
  const data = join(process.env.RUNNER_TEMP, 'ow-b4b-app');
  mkdirSync(data, { recursive: true });
  app = spawn(join(install, 'OnlyWorlds-test.exe'), [], { env: { ...process.env, OW_DESKTOP_HIDDEN: '1', OW_DESKTOP_DATA_DIR: data, OW_SERVICE_NO_TRAY: '1', OW_SERVICE_PIPE: 'b4b-app', OW_SERVICE_DATA_DIR: join(data, 'service') }, stdio: 'ignore' });
  await sleep(15000);
  assert.ok(alive(app.pid));

  const same = (when) => {
    assert.equal(status()?.state, 'on', `${when}: the service still runs`);
    if (before.pid) assert.equal(status()?.test?.pid ?? null, before.pid, `${when}: the same service`);
    SERVICE_FILES.forEach((f, i) => assert.equal(readFileSync(join(install, f)).toString('base64'), before.files[i], `${when}: ${f} as before`));
    assert.deepEqual(readdirSync(install).filter((f) => /\.old-\d+$/.test(f)), [], `${when}: nothing renamed aside`);
    assert.equal(readFileSync(codex, 'utf8'), before.codex, `${when}: Codex's entry as before`);
    assert.equal(readFileSync(desk, 'utf8'), before.desk, `${when}: Claude Desktop's entry as before`);
  };
  assert.notEqual(run(join(PAIR, `OnlyWorlds_${N1}_x64-setup.exe`), ['/S']).code, 0, 'the install refused at the app check');
  same('after the refused install');
  assert.notEqual(run(join(install, 'uninstall.exe'), ['/S', `_?=${install}`]).code, 0, 'the uninstall refused at the app check');
  same('after the refused uninstall');
  assert.ok(!existsSync(join(u.local, 'OnlyWorlds', 'service', 'reconnect.json')), 'nothing released');

  process.kill(app.pid);
  await sleep(2000);
  run(exe, ['quit']);
  run(join(install, 'uninstall.exe'), ['/S', `_?=${install}`]);
});
