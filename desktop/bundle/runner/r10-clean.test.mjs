// Gate 1, A-S4, on the runner: after a row's clean(), the stand-in `claude` folder is no longer on
// this user's sign-in Path (HKCU\Environment), nor on the disk.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, STANDIN_DIR, setClaude, clean } from './lib.mjs';

test('A-S4: clean() takes the stand-in claude off the sign-in Path', async () => {
  setClaude(0);
  const userPath = () => spawnSync('powershell', ['-NoProfile', '-Command', "[Environment]::GetEnvironmentVariable('Path','User')"], { encoding: 'utf8' }).stdout.trim();
  assert.ok(userPath().split(';').includes(STANDIN_DIR), 'on the Path while a row runs');
  await clean();
  assert.equal(userPath().split(';').includes(STANDIN_DIR), false, 'off the Path after clean()');
  assert.equal(existsSync(STANDIN_DIR), false);
});
