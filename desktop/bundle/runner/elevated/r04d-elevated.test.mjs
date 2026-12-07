// B4d (the bundle job, §3), run by the job's own elevated user: N installed per user and its service
// started (`launch` starts it, elevated or not), then N+1's installer run, elevated by that same
// user: afterwards no service is running. (The details line, "starts no service", is in the GUI
// details only; a silent run writes it nowhere the row can read.)
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { N, N1, pairInstaller, runInstaller, verb, state, launchAndWait, clean, sleep } from '../lib.mjs';
import { elevated } from '../users.mjs';

after(clean);

test('B4d: an elevated installer over a running service starts no service', async (t) => {
  if (!elevated()) return t.skip('the job is not elevated: B4d needs its elevated user');
  await clean();
  assert.equal(runInstaller(pairInstaller(N)), 0);
  await launchAndWait();
  assert.equal(state(), 'on');
  assert.equal(runInstaller(pairInstaller(N1)), 0);
  await sleep(3000);
  assert.equal(state(), 'not_running', 'no service after an elevated install');
});
