// Folders that may hold a link, listed and removed without walking one (MACHINE.md rule 8; the owner's
// rulings after the runner's first run, 2). A test here makes junctions, one to a volume's root.
//
// Listing: a walk that never descends into a link. Node's lstat alone is not enough: it reports a
// junction to another folder as a link, but a junction to a volume's root (a mount point, as
// tests_gate2::g2_m1 makes) as a plain folder, and readlink refuses it (EINVAL). So a folder is also
// a link when its real path (realpath.native) is not its path as written (its parent's real path and
// its own name). `dir /s /al` is not used: it enters junctions (tried here on a scratch loop of two
// junctions, it went round it without end).
// Removal: each link alone first, then, with no link left in it, the folder by fs.rmSync with
// `recursive`. A link goes by fs.rmdirSync without `recursive` (RemoveDirectory: a junction or a folder
// symlink, the link alone), or, when what it names is not a folder, by fs.unlinkSync (a file link);
// when it is still there after that, removeLink throws at once, naming it, and nothing else is removed.
// No `del` and no `cmd` (code gate 3, M1: `del /f /q` on a junction that rmdir refused deleted the
// files at the top of its target). (Measured in leg 4 on a junction spelled by its volume GUID path
// to a scratch subfolder, never to a volume's root: Node 22's fs.rmSync took it as a link and kept its
// target, and so did Rust's std::fs::remove_dir_all. Whether lstat called that junction a link is
// unsettled: two later probes read such junctions differently (code gate 4, N7). Nothing here rests on
// it: a folder is a link by lstat or by its real path, and the links go first all the same, as rule 8
// asks for a folder a failed test left.)
// The folder given is normalised first (code gate 3, S1): a trailing separator or an 8.3 short name as
// its last part once made a plain folder read as a link.
// Shared by the bundle's checks and the service's harness, as client-guard.mjs is.
import { lstatSync, readdirSync, realpathSync, rmdirSync, rmSync, statSync, unlinkSync } from 'node:fs';
import { basename, dirname, join, resolve, win32 } from 'node:path';

/** Whether `p`, found in the folder whose real path is `realParent`, is a link of any kind. */
function isLink(p, name, realParent, st) {
  if (st.isSymbolicLink()) return true;
  if (!st.isDirectory()) return false;
  let real;
  // a folder lstat calls no link whose real path cannot be read stops the listing, named (code gate
  // 3, note 2): it is neither entered nor removed
  try { real = realpathSync.native(p); } catch (e) {
    throw new Error(`the folder ${p} could not be resolved (${e.code}); nothing removed`);
  }
  return real.toLowerCase() !== join(realParent, name).toLowerCase();
}

/** Every link under `dir` (the outermost ones: nothing beneath a link is entered). */
export function linksUnder(dir) {
  const out = [];
  const walk = (d) => {
    let names;
    let realD;
    // a folder that cannot be listed or resolved stops the listing, named (code gate 3, note 2): what
    // was not read is never handed to a removal
    try { names = readdirSync(d); realD = realpathSync.native(d); } catch (e) {
      throw new Error(`the folder ${d} could not be listed or resolved (${e.code}); nothing removed`);
    }
    for (const n of names) {
      const p = join(d, n);
      let st;
      try { st = lstatSync(p); } catch (e) {
        if (e.code === 'ENOENT') continue; // gone since it was listed
        throw new Error(`${p} could not be read (${e.code}); nothing removed`);
      }
      if (isLink(p, n, realD, st)) out.push(p);
      else if (st.isDirectory()) walk(p);
    }
  };
  dir = normalised(dir);
  const st = lstatOrNull(dir);
  if (!st) return out;
  if (isLink(dir, basename(dir), realpathSync.native(dirname(dir)), st)) return [dir];
  // a plain file given holds no link and is not listed (removeFolder then removes it as a file)
  if (!st.isDirectory()) return out;
  walk(dir);
  return out;
}

/**
 * The folder as given, normalised before anything is read as a link (code gate 3, S1): resolved, its
 * trailing separators dropped, its last part the name its parent's listing gives (a case difference
 * or an 8.3 short name becomes the long name `readdir` gives; a short name is matched by the entry's
 * file id). A name its parent's listing gives neither so nor by one id throws.
 */
function normalised(given) {
  absolute(given);
  const dir = resolve(given);
  const parent = dirname(dir);
  if (parent === dir) throw new Error(`${given} is a volume's root: never removed`);
  if (!lstatOrNull(dir)) return dir;
  const name = basename(dir);
  let names;
  try { names = readdirSync(parent); } catch (e) { throw new Error(`the folder ${given}: its parent ${parent} could not be read (${e.code}); nothing removed`); }
  if (names.includes(name)) return dir;
  const folded = names.filter((n) => n.toLowerCase() === name.toLowerCase());
  if (folded.length === 1) return join(parent, folded[0]);
  const id = lstatSync(dir, { bigint: true }).ino;
  const same = id === 0n ? [] : names.filter((n) => {
    try { return lstatSync(join(parent, n), { bigint: true }).ino === id; } catch { return false; }
  });
  if (same.length === 1) return join(parent, same[0]);
  throw new Error(`the folder ${given}: its name is not one its parent's listing gives (${same.length} entries of its id); nothing removed`);
}

/** Throws, naming it, unless `given` is an absolute path; shared by normalised() and removeLink(). */
function absolute(given) {
  // a path that is not absolute is refused, named, before anything is read (code gate 4, S3): '', '.',
  // a bare drive ('C:', which Node resolves to that drive's current folder), a relative name, and a
  // path rooted on no drive ('\x') all name a place by the current folder or drive. Absolute here is a
  // drive and its root ('C:\…'), or two separators first ('\\server\share\…', '\\?\…'), and in either
  // case a path that resolves to the same place against two different drives' roots (code gate 5, S2):
  // Node reads two separators with a server and no share ('\\x', '\\x\'), three or more separators
  // ('\\\Users\…', '////Users/…') and '\\?\' alone as rooted on the current drive
  if (typeof given !== 'string' || !/^(?:[A-Za-z]:[\\/]|[\\/]{2})/.test(given)
    || win32.resolve('C:\\a', given) !== win32.resolve('D:\\b', given)) {
    throw new Error(`the folder "${given}" is not an absolute path: never listed or removed`);
  }
}

/** Removes one link alone, never what it points at; throws, naming it, when it is still there. A path
 * that is not absolute is refused first, as removeFolder refuses it (code gate 5, note 6). */
export function removeLink(p) {
  absolute(p);
  if (!lstatOrNull(p)) return;
  // a folder link (a junction, a folder symlink): rmdir alone, which takes the link and never enters it
  let refusal = null;
  try { rmdirSync(p); } catch (e) { refusal = e; }
  if (!lstatOrNull(p)) return;
  // still there: a file link goes by unlink (one entry, never walked); a folder link rmdir refused stays
  let names = null;
  try { names = statSync(p); } catch { /* names nothing: unlink takes the entry alone */ }
  if (names?.isDirectory()) {
    throw new Error(`the link ${p} could not be removed as a link (${refusal?.code ?? 'still there'}); nothing else removed`);
  }
  try { unlinkSync(p); } catch (e) { refusal = e; }
  if (lstatOrNull(p)) throw new Error(`the link ${p} could not be removed as a link (${refusal?.code ?? 'still there'}); nothing else removed`);
}

function lstatOrNull(p) {
  try { return lstatSync(p); } catch { return null; }
}

/** Removes a folder that may hold links: the folder itself a link, the link alone; else each link
 * in it alone, then the folder. Returns the links it took away. */
export function removeFolder(given) {
  const dir = normalised(given);
  if (!lstatOrNull(dir)) return [];
  const links = linksUnder(dir);
  // the folder itself a link: the link alone (removeLink throws when it is still there afterwards)
  if (links.length === 1 && links[0] === dir) { removeLink(dir); return links; }
  // each link alone; the first that will not go throws, and the folder is left as it is
  for (const l of links) removeLink(l);
  // nothing goes to rmSync while a link is left in the folder
  const left = linksUnder(dir);
  if (left.length) throw new Error(`links still in ${dir} after removing them alone: ${left.join(', ')}; nothing removed`);
  rmSync(dir, { recursive: true, force: true });
  return links;
}
