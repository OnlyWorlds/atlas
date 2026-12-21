/**
 * The FolderStore's file index (id → where its file is and what it is called),
 * with the names it holds kept beside it.
 *
 * Every new file asks whether another element of the same type folder already
 * holds its name (conv. 201, rule 4), by `foldName`. Asked of the index itself,
 * that is a walk of every element for every element: a public world of 21,813
 * elements spent half its open on it. The names are kept as they change, so the
 * question is one lookup.
 *
 * Every change of the index goes through `set`, `delete` or `clear`; an entry is
 * never changed in place, or the names here would no longer be the index's.
 */
import { foldName } from '@onlyworlds/sdk/folder';
import type { LayoutDir } from '../core/constants';
import type { ElementType } from '../core/types';

/** What the names are kept by: the file's folder and its name. */
export interface NamedFile {
  readonly type: ElementType;
  readonly layout: LayoutDir;
  readonly filename: string;
}

const NONE: ReadonlySet<string> = new Set();

export class FileIndex<E extends NamedFile> extends Map<string, E> {
  /** `<layout>/<type>/<folded file name>` → the ids whose file it is (two only where a disk tells the names apart). */
  private readonly holders = new Map<string, Set<string>>();

  private static keyOf(f: NamedFile): string {
    return `${f.layout}/${f.type}/${foldName(f.filename)}`;
  }

  private drop(id: string, entry: E): void {
    const key = FileIndex.keyOf(entry);
    const ids = this.holders.get(key);
    if (ids?.delete(id) && ids.size === 0) this.holders.delete(key);
  }

  override set(id: string, entry: E): this {
    const old = this.get(id);
    if (old) this.drop(id, old);
    const key = FileIndex.keyOf(entry);
    const ids = this.holders.get(key);
    if (ids) ids.add(id);
    else this.holders.set(key, new Set([id]));
    return super.set(id, entry);
  }

  override delete(id: string): boolean {
    const old = this.get(id);
    if (old) this.drop(id, old);
    return super.delete(id);
  }

  override clear(): void {
    this.holders.clear();
    super.clear();
  }

  /** The ids whose file holds this name in that folder, as a case-folding disk reads names. */
  holding(type: ElementType, layout: LayoutDir, filename: string): ReadonlySet<string> {
    return this.holders.get(FileIndex.keyOf({ type, layout, filename })) ?? NONE;
  }
}
