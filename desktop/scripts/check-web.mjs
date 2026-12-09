// P9: the web build does not move.
// 1. The pin built twice from one `npm ci` (a worktree at the pin, on the
//    repository's own node_modules): the two are identical.
// 2. The branch's web build equals the pin's, file for file.
// 3. `git diff --name-only <pin>` lists only files under desktop/ and the files
//    contract B §2a allows, each changed line as it allows (scripts/check-seams.mjs).
//   node desktop/scripts/check-web.mjs [--pin 5387d729]
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, statSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { REPO } from './build.mjs';
import { removeFolder } from '../service/test/lib/links.mjs';

const pin = process.argv.includes('--pin') ? process.argv[process.argv.indexOf('--pin') + 1] : '5387d729';

const sh = (cmd, args, cwd) => {
  const r = spawnSync(cmd, args, { cwd, shell: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} (in ${cwd}): ${r.stderr || r.stdout}`);
  return r.stdout;
};
function tree(dir) {
  const out = {};
  const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else out[relative(dir, p).split(sep).join('/')] = createHash('sha256').update(readFileSync(p)).digest('hex'); } };
  walk(dir);
  return out;
}
const diff = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => a[k] !== b[k]).sort();

const work = mkdtempSync(join(tmpdir(), 'ow-p9-'));
const wt = join(work, 'pin');
let failed = 0;
try {
  sh('git', ['worktree', 'add', '--detach', JSON.stringify(wt), pin], REPO);
  symlinkSync(join(REPO, 'node_modules'), join(wt, 'node_modules'), 'junction');
  const builds = [];
  for (let i = 1; i <= 2; i++) {
    sh('npm', ['run', 'build'], wt);
    cpSync(join(wt, 'dist'), join(work, `pin-${i}`), { recursive: true });
    builds.push(tree(join(work, `pin-${i}`)));
  }
  const d12 = diff(builds[0], builds[1]);
  console.log(`1. the pin ${pin} built twice from one npm ci: ${Object.keys(builds[0]).length} files, ${d12.length} different${d12.length ? ': ' + d12.join(', ') : ''}`);
  if (d12.length) failed++;
  sh('npm', ['run', 'build'], REPO);
  const branch = tree(join(REPO, 'dist'));
  const db = diff(builds[0], branch);
  console.log(`2. the branch's web build against the pin's: ${Object.keys(branch).length} files, ${db.length} different${db.length ? ': ' + db.join(', ') : ''}`);
  if (db.length) failed++;
  // 3. round B's allowed list (contract B §2a): scripts/check-seams.mjs, each changed line read
  const seams = spawnSync('node', [JSON.stringify(join(REPO, 'desktop', 'scripts', 'check-seams.mjs')), '--pin', pin], { cwd: REPO, shell: true, encoding: 'utf8' });
  const last = (seams.stdout || '').trim().split(/\r?\n/);
  console.log(`3. git diff --name-only ${pin} against §2a's allowed list: ${last[last.length - 1]}`);
  for (const l of last.filter(x => x.startsWith('BAD') || x.startsWith('       '))) console.log('   ' + l);
  if (seams.status !== 0) failed++;
} finally {
  // The junction goes first, by itself (RemoveDirectory on a junction removes the
  // link, never its target): a recursive delete of the worktree followed it once
  // and emptied the repository's own node_modules. Nothing below runs while it is there.
  const link = join(wt, 'node_modules');
  try { rmdirSync(link); } catch { /* not made */ }
  if (existsSync(link)) throw new Error('the node_modules junction is still in the worktree; it was not removed, and nothing was deleted');
  spawnSync('git', ['worktree', 'remove', '--force', JSON.stringify(wt)], { cwd: REPO, shell: true });
  removeFolder(work);
  if (!existsSync(join(REPO, 'node_modules', '.bin'))) throw new Error('the repository node_modules is damaged');
}
process.exit(failed ? 1 : 0);
