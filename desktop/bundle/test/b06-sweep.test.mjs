// B6 (the bundle job, §3, §2c): the sweep. A stand-in bridge runs from the installed program file,
// which is then renamed aside (as the hooks do) to onlyworlds-service.exe.old-1; a free
// node.exe.old-2, a planted onlyworlds-service.exe.older and notes.old-1 lie beside it. A service
// start deletes node.exe.old-2 and leaves the held .old-1; once the bridge has ended, the next start
// deletes .old-1. The two planted names are never touched. The log names each file deleted or left.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sandbox, installFrom, testBuild, startService, startBridge, verb, cleanup, waitFor, read } from '../lib.mjs';

const boxes = [];
after(async () => { for (const sb of boxes) await cleanup(sb); });

test('B6: the sweep deletes what nothing holds, leaves what is held, and touches no other name', async () => {
  const sb = sandbox('b6-sweep');
  boxes.push(sb);
  installFrom(sb, testBuild());
  // kept stopped: the stand-in bridge starts no service of its own
  writeFileSync(join(sb.data, 'state.json'), JSON.stringify({ stopped: true }));
  const br = startBridge(sb);
  await br.init('b6');
  const exe = sb.exe;
  const held = exe + '.old-1';
  renameSync(exe, held);
  cpSync(held, exe);
  const free = join(sb.install, 'node.exe.old-2');
  cpSync(join(sb.install, 'node.exe'), free);
  const older = join(sb.install, 'onlyworlds-service.exe.older');
  const notes = join(sb.install, 'notes.old-1');
  writeFileSync(older, 'planted');
  writeFileSync(notes, 'planted');

  let svc = await startService(sb, { wait: false });
  await waitFor(() => existsSync(join(sb.data, 'service.log')) && read(join(sb.data, 'service.log')).includes('sweep: left onlyworlds-service.exe.old-1'), 15000, 'the sweep');
  assert.equal(existsSync(free), false, 'node.exe.old-2, free, deleted');
  assert.equal(existsSync(held), true, 'onlyworlds-service.exe.old-1, held by the bridge, left');
  assert.match(read(join(sb.data, 'service.log')), /sweep: deleted node\.exe\.old-2/);

  // the bridge ends; the next start deletes the first
  br.close();
  await br.exited;
  verb(sb, ['quit']);
  await svc.exited;
  svc = await startService(sb, { wait: false });
  await waitFor(() => read(join(sb.data, 'service.log')).includes('sweep: deleted onlyworlds-service.exe.old-1'), 15000, 'the second sweep');
  assert.equal(existsSync(held), false, 'deleted once nothing held it');
  assert.equal(readFileSync(older, 'utf8'), 'planted', 'onlyworlds-service.exe.older untouched');
  assert.equal(readFileSync(notes, 'utf8'), 'planted', 'notes.old-1 untouched');
});
