// S4's watch, in a process of its own so nothing the test does can pause it: the system's netstat,
// run again as soon as it answers; each TCP or UDP line owned by a pid in the pid file is printed,
// and `tick` after every look.   node netwatch.mjs <pid file>
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const pidFile = process.argv[2];
const netstat = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'NETSTAT.EXE');
process.stdout.write('ready\n');
for (;;) {
  let ids = [];
  try { ids = readFileSync(pidFile, 'utf8').split(',').filter(Boolean).map(Number); } catch { /* not yet */ }
  let out = '';
  try { out = execFileSync(netstat, ['-ano'], { windowsHide: true, encoding: 'utf8', maxBuffer: 1 << 24 }); } catch { /* look again */ }
  if (ids.length) {
    for (const line of out.split(/\r?\n/)) {
      const cols = line.trim().split(/\s+/);
      if ((cols[0] === 'TCP' || cols[0] === 'UDP') && ids.includes(Number(cols[cols.length - 1]))) process.stdout.write(line.trim() + '\n');
    }
    process.stdout.write('tick\n');
  }
}
