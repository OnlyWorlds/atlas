/**
 * A public world read from memory, where the browser keeps nothing (conv. 188).
 *
 * A private window (or a browser whose storage for Atlas is full) can hold no
 * world, and a public one is whole in memory before its first file is
 * written. So it opens there, view-only, and nothing of it is written: its
 * directory is a `MemoryDirHandle` held here, its registry row says
 * `where: 'memory'` and `saveRegistry` leaves it out, and what the rooms
 * remember about it (a map's camera, the open tabs, muted types) goes to
 * `prefStore()`, a copy in memory while one is open.
 *
 * Its id is `read-<the world's id on OnlyWorlds>`, so its address says which
 * world it is: a reload, Back or the address sent to somebody else is the
 * world's link again (`linkOfMemoryAddress`, read by `open-capture.ts`).
 *
 * It lasts as long as it is the open world. Another world taking its place,
 * or the bare address, lets it go (`watchMemoryWorlds`, `leaveMemoryWorld`).
 */
import { getActiveStore, evictParkedStore, setActiveStore } from './active-store';
import { getState, patchSlice, subscribe } from './state';
import { flushBeforeLeavingWorld } from './leave-flush';
import type { WorldRegistryEntry } from './types';

/** What it is, wherever a view-only copy says what it is. */
export const MEMORY_WORLD_LINE = 'Open to read. Nothing is kept in this window.';

const PREFIX = 'read-';

export const memoryWorldId = (serverWorldId: string): string => PREFIX + serverWorldId;

export const isMemoryWorldId = (worldId: string): boolean => worldId.startsWith(PREFIX);

export function isMemoryWorld(entry: Pick<WorldRegistryEntry, 'where'> | null | undefined): boolean {
  return entry?.where === 'memory';
}

/** Each held world's directory; `opened` once it has been the open world. */
const held = new Map<string, { root: FileSystemDirectoryHandle; opened: boolean }>();
/** What the rooms wrote about them, by storage key. */
let prefs = new Map<string, string>();

export function memoryWorldRoot(worldId: string): FileSystemDirectoryHandle | null {
  return held.get(worldId)?.root ?? null;
}

/** The open world's id, when it is read from memory. */
export function openMemoryWorldId(): string | null {
  const id = getState().active?.worldId;
  return id !== undefined && held.has(id) ? id : null;
}

export function holdMemoryWorld(entry: WorldRegistryEntry, root: FileSystemDirectoryHandle): void {
  held.set(entry.id, { root, opened: false });
  const reg = getState().registry;
  patchSlice('registry', { ...reg, worlds: [...reg.worlds.filter(w => w.id !== entry.id), entry] });
}

/** Its row, its open map tabs, its parked store and its files: all gone. */
export function letMemoryWorldGo(worldId: string): void {
  if (!held.has(worldId)) return;
  held.get(worldId)!.opened = false; // the patches below call the watcher again
  evictParkedStore(worldId);
  const { ui, registry } = getState();
  const rightTabs = ui.rightTabs.filter(t => !(t.kind === 'map' && t.worldId === worldId));
  if (rightTabs.length !== ui.rightTabs.length) {
    const at = rightTabs.indexOf(ui.rightTabs[ui.rightActiveIndex]);
    patchSlice('ui', { ...ui, rightTabs, rightActiveIndex: Math.max(0, at) });
  }
  patchSlice('registry', {
    ...registry,
    worlds: registry.worlds.filter(w => w.id !== worldId),
    active_world_id: registry.active_world_id === worldId ? undefined : registry.active_world_id,
  });
  held.delete(worldId);
  if (held.size === 0) prefs = new Map();
}

/** One is let go once another world is open and read in its place; until then a failed pick can give it back. */
export function watchMemoryWorlds(): () => void {
  return subscribe(() => {
    if (held.size === 0) return;
    const { active, data } = getState();
    for (const [id, h] of [...held]) {
      if (active?.worldId === id) h.opened = true;
      else if (h.opened && !data.loading) letMemoryWorldGo(id);
    }
  });
}

/** The bare address (Back past the link, an address emptied by hand) leaves the world: the front page, its memory let go. */
export async function leaveMemoryWorld(): Promise<void> {
  const id = openMemoryWorldId();
  if (!id) return;
  await flushBeforeLeavingWorld();
  if (openMemoryWorldId() !== id) return;
  const store = getActiveStore();
  setActiveStore(null);
  patchSlice('active', null);
  patchSlice('data', { elements: [] });
  patchSlice('ui', { ...getState().ui, selectedElementId: null });
  letMemoryWorldGo(id);
  await store?.close().catch(() => {});
}

export type PrefStore = Pick<Storage, 'getItem' | 'setItem'>;

/**
 * Where a room keeps what it remembers about a world: this browser, or memory while a world is read from memory.
 * What is written only after a wait (a picture measured, a map's last move) takes it before the wait: the world
 * may be gone by then, and this browser is not where it belongs.
 */
export function prefStore(): PrefStore {
  if (held.size === 0) return localStorage;
  const mine = prefs;
  return {
    getItem: key => mine.get(key) ?? localStorage.getItem(key),
    setItem: (key, value) => { mine.set(key, value); },
  };
}

/** `#/w/read-<id>/…` with that world not held here, as the link that opens it on the same element or chapter; else null. */
export function linkOfMemoryAddress(hash: string): string | null {
  const m = /^#\/?w\/read-([0-9a-f-]{36})(?:\/([^?#]*))?/i.exec(hash);
  if (!m || held.has(memoryWorldId(m[1].toLowerCase()))) return null;
  const [room, one, , deeper] = (m[2] ?? '').split('/');
  if (room === 'writing') return `#/open/${m[1]}/writing${one ? `/${one}` : ''}`;
  const element = room === 'map' ? deeper ?? one : room === 'element' || room === 'timeline' ? one : null;
  return `#/open/${m[1]}${element ? `/element/${element}` : ''}`;
}
