/**
 * A directory in memory that keys its entries by `foldName`, as a case-folding
 * disk (NTFS, APFS) does: `ab1.json` opens the entry already named `Ab1.json`,
 * which keeps the name it was made with, so a write that lands on another's file
 * shows as that file's body replaced. It also refuses, with the browser's
 * TypeError, a name that is not one path segment (`''`, `.`, `..`, `/`, `\`),
 * as `getFileHandle` and `getDirectoryHandle` do. The files are `memory-dir`'s.
 * For the folder writer's case-collide replay and the media answers (conv. 201).
 */
import { foldName } from '@onlyworlds/sdk/folder';
import { MemoryFileHandle } from '../../src/store/memory-dir';
import { codePointCompare } from '../../src/store/code-point-order';

const fail = (name: string, message: string): Error => Object.assign(new Error(message), { name });

function checkSegment(name: string): void {
  if (name === '' || name === '.' || name === '..' || name.includes('/') || name.includes('\\')) {
    throw new TypeError(`Name is not allowed: ${JSON.stringify(name)}`);
  }
}

export class FoldingDirHandle {
  readonly kind = 'directory';
  private readonly children = new Map<string, FoldingDirHandle | MemoryFileHandle>();
  constructor(readonly name = '') {}

  async getDirectoryHandle(name: string, opts: { create?: boolean } = {}): Promise<FoldingDirHandle> {
    checkSegment(name);
    const hit = this.children.get(foldName(name));
    if (hit) { if (hit instanceof FoldingDirHandle) return hit; throw fail('TypeMismatchError', name); }
    if (!opts.create) throw fail('NotFoundError', `${name} was not found`);
    const made = new FoldingDirHandle(name);
    this.children.set(foldName(name), made);
    return made;
  }

  async getFileHandle(name: string, opts: { create?: boolean } = {}): Promise<MemoryFileHandle> {
    checkSegment(name);
    const hit = this.children.get(foldName(name));
    if (hit) { if (hit instanceof MemoryFileHandle) return hit; throw fail('TypeMismatchError', name); }
    if (!opts.create) throw fail('NotFoundError', `${name} was not found`);
    const made = new MemoryFileHandle(name);
    this.children.set(foldName(name), made);
    return made;
  }

  async removeEntry(name: string, opts: { recursive?: boolean } = {}): Promise<void> {
    checkSegment(name);
    const key = foldName(name);
    const hit = this.children.get(key);
    if (!hit) throw fail('NotFoundError', `${name} was not found`);
    if (hit instanceof FoldingDirHandle && hit.children.size > 0 && !opts.recursive) throw fail('InvalidModificationError', `${name} is not empty`);
    this.children.delete(key);
  }

  async *entries(): AsyncIterableIterator<[string, FoldingDirHandle | MemoryFileHandle]> {
    for (const v of [...this.children.values()]) yield [v.name, v];
  }
  async *keys(): AsyncIterableIterator<string> { for (const v of [...this.children.values()]) yield v.name; }
  async *values(): AsyncIterableIterator<FoldingDirHandle | MemoryFileHandle> { for (const v of [...this.children.values()]) yield v; }
  [Symbol.asyncIterator]() { return this.entries(); }

  async queryPermission(): Promise<PermissionState> { return 'granted'; }
  async requestPermission(): Promise<PermissionState> { return 'granted'; }
  async isSameEntry(other: unknown): Promise<boolean> { return other === this; }
}

/** A folding directory holding these files (`a/b.json` paths). */
export async function foldingDirectoryWith(files: ReadonlyArray<{ path: string; data: Uint8Array }>): Promise<FileSystemDirectoryHandle> {
  const root = new FoldingDirHandle('');
  for (const f of files) {
    const segs = f.path.split('/');
    let d = root;
    for (const seg of segs.slice(0, -1)) d = await d.getDirectoryHandle(seg, { create: true });
    (await d.getFileHandle(segs[segs.length - 1], { create: true })).adopt(f.data);
  }
  return root as unknown as FileSystemDirectoryHandle;
}

/** The file names in one directory of a world, sorted by code point, and each one's text. */
export async function listWithBodies(root: FileSystemDirectoryHandle, path: string[]): Promise<Array<{ name: string; text: string }>> {
  let d = root as unknown as { getDirectoryHandle(n: string): Promise<unknown>; values(): AsyncIterable<{ kind: string; name: string; getFile?: () => Promise<File> }> };
  for (const seg of path) {
    try { d = await d.getDirectoryHandle(seg) as typeof d; } catch { return []; }
  }
  const out: Array<{ name: string; text: string }> = [];
  for await (const e of d.values()) {
    if (e.kind === 'file' && e.getFile) out.push({ name: e.name, text: await (await e.getFile()).text() });
  }
  return out.sort((a, b) => codePointCompare(a.name, b.name));
}
