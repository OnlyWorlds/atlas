// The first row under the user the rows run as (the bundle job, §6): a hidden WebView2 app starts.
// The test build, hidden, with a data folder of its own; it writes its version once its page is up.
// If this fails under a standard user made by the job, that is a stop (§5): the report says so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync, existsSync, readFileSync, mkdirSync, rmSync, join, OUT, LOCAL, waitFor, alive, versions } from './lib.mjs';

test('a hidden WebView2 app starts under this user', async () => {
  const data = join(LOCAL, 'ow-r00-data');
  rmSync(data, { recursive: true, force: true });
  mkdirSync(data, { recursive: true });
  const vfile = join(data, 'version.txt');
  const p = spawn(join(OUT, 'test', 'OnlyWorlds-test.exe'), [], { env: { ...process.env, OW_DESKTOP_HIDDEN: '1', OW_DESKTOP_DATA_DIR: data, OW_DESKTOP_VERSION_FILE: vfile, OW_SERVICE_NO_TRAY: '1', OW_SERVICE_PIPE: 'r00', OW_SERVICE_DATA_DIR: join(data, 'service') }, stdio: 'ignore' });
  try {
    await waitFor(() => existsSync(vfile), 90000, 'the hidden app\'s page');
    assert.equal(readFileSync(vfile, 'utf8').trim(), `version ${versions().shell}`);
  } finally {
    if (alive(p.pid)) process.kill(p.pid);
    // the service the app started, by its own quit
    spawnSync(join(OUT, 'test', 'onlyworlds-service.exe'), ['quit'], { env: { ...process.env, OW_SERVICE_NO_TRAY: '1', OW_SERVICE_PIPE: 'r00', OW_SERVICE_DATA_DIR: join(data, 'service') }, timeout: 20000 });
  }
});
