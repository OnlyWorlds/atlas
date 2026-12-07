// Folders that may hold a link, listed and removed without walking one (MACHINE.md rule 8; the owner's
// rulings after the runner's first run, 2). A test here makes junctions, one to a volume's root.
//
// Listing: a walk that never descends into a link. Node's lstat alone is not enough: it reports a
// junction to another folder as a link, but a junction to a volume's root (a mount point, as
// tests_gate2::g2_m1 makes) as a plain folder, and readlink refuses it (EINVAL). So a folder is also
// a link when its real path (realpath.native) is not its path as written (its parent's real path and
// its own name). `dir /s /al` is not used: it enters junctions (tried here on a scratch loop of two
// junctions, it went round it without end).
// Removal: each link alone first (rmdir on a folder link, which takes the link only; del on a file
// link); then, with no link left in it, the folder by fs.rmSync with `recursive`. (Measured here on a
// scratch junction spelled by its volume GUID path: Node 22's fs.rmSync took it as a link and kept
// its target, and so did Rust's std::fs::remove_dir_all; any walker that decides by lstat would not.
// The links go first all the same: rule 8 asks it for a folder a failed test left.)
// Shared by the bundle's checks and the service's harness, as client-guard.mjs is.
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { join } from 'node:path';

/** Whether `p`, found in the folder whose real path is `realParent`, is a link of any kind. */
function isLink(p, name, realParent, st) {
  if (st.isSymbolicLink()) return true;
  if (!st.isDirectory()) return false;
  let real;
  try { real = realpathSync.native(p); } catch { return true; } // cannot be resolved: never entered
  return real.toLowerCase() !== join(realParent, name).toLowerCase();
}

/** Every link under `dir` (the outermost ones: nothing beneath a link is entered). */
export function linksUnder(dir) {
  const out = [];
  const walk = (d) => {
    let names;
    let realD;
    try { names = readdirSync(d); realD = realpathSync.native(d); } catch { return; }
    for (const n of names) {
      const p = join(d, n);
      let st;
      try { st = lstatSync(p); } catch { continue; }
      if (isLink(p, n, realD, st)) out.push(p);
      else if (st.isDirectory()) walk(p);
    }
  };
  if (!existsSync(dir)) return out;
  const parent = join(dir, '..');
  if (isLink(dir, dir.split(/[\\/]/).pop(), realpathSync.native(parent), lstatSync(dir))) return [dir];
  walk(dir);
  return out;
}

/** Removes one link alone, never what it points at. */
export function removeLink(p) {
  // rmdir takes a folder link (a junction, a folder symlink) as the link; a file link goes by del
  const r = spawnSync('cmd', ['/d', '/c', 'rmdir', p], { encoding: 'utf8' });
  if (existsSync(p) || lstatOrNull(p)) spawnSync('cmd', ['/d', '/c', 'del', '/f', '/q', p]);
  return !lstatOrNull(p) || r.status === 0;
}

function lstatOrNull(p) {
  try { return lstatSync(p); } catch { return null; }
}

/** Removes a folder that may hold links: the folder itself a link, the link alone; else each link
 * in it alone, then the folder. Returns the links it took away. */
export function removeFolder(dir) {
  if (!lstatOrNull(dir)) return [];
  const links = linksUnder(dir);
  if (links.length === 1 && links[0] === dir) { removeLink(dir); return links; }
  for (const l of links) removeLink(l);
  // nothing goes to rmSync while a link is left in the folder
  const left = linksUnder(dir);
  if (left.length) throw new Error(`links still in ${dir} after removing them alone: ${left.join(', ')}; nothing removed`);
  rmSync(dir, { recursive: true, force: true });
  return links;
}
