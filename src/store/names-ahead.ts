/**
 * A world file's element files, named as Atlas names them before the world
 * lands. A file another tool wrote may name every element by its id alone; the
 * store's tidy then renames each behind the open, and in a landing world every
 * rename is three more steps after the batch: a novel of 6,400 elements stood
 * at "6,399 of 6,399 files" for the better part of a minute.
 *
 * Only the plain case is done here: one file for the element, its id and name
 * readable, and the short name held by nobody else in its folder. Everything
 * else stays as it came, and the store's tidy, whose rule this is
 * (`elementFilename`), settles it as before. No byte of a file changes.
 */
import { foldName } from '@onlyworlds/sdk/folder';
import { isPinnedId } from './folder-store-fs';
import { elementFilename } from './fs-utils';
import type { WorldFileEntry } from './world-file';

const ELEMENT = /^((?:elements|spatial)\/[^/]+)\/([^/]+\.json)$/;

export function namesAhead(files: WorldFileEntry[]): WorldFileEntry[] {
  const seen = files.map(file => {
    const m = ELEMENT.exec(file.path);
    if (!m) return { file, dir: '', name: '', id: null, target: null };
    let id: unknown, title: unknown;
    try { ({ id, name: title } = JSON.parse(new TextDecoder().decode(file.data)) as { id?: unknown; name?: unknown }); } catch { /* the store's to say */ }
    const plain = typeof id === 'string' && !isPinnedId(id) && (title === undefined || typeof title === 'string');
    return { file, dir: m[1], name: m[2], id: plain ? id as string : null, target: plain ? elementFilename(id as string, title as string | undefined) : null };
  });
  // Every name a folder holds or is about to, each once a file: a target counted twice belongs to nobody here.
  const held = new Map<string, number>(), ids = new Map<string, number>();
  const count = (m: Map<string, number>, k: string): void => { m.set(k, (m.get(k) ?? 0) + 1); };
  for (const s of seen) {
    if (!s.dir) continue;
    count(held, `${s.dir}/${foldName(s.name)}`);
    if (s.target && foldName(s.target) !== foldName(s.name)) count(held, `${s.dir}/${foldName(s.target)}`);
    if (s.id) count(ids, s.id);
  }
  return seen.map(({ file, dir, name, id, target }) =>
    id && target && foldName(target) !== foldName(name) && ids.get(id) === 1 && held.get(`${dir}/${foldName(target)}`) === 1
      ? { ...file, path: `${dir}/${target}` } : file);
}
