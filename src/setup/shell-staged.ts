/**
 * The app's staged worlds (P13): `atlas_shell_staged_v1` in localStorage,
 * [{ id, dir, kind, move? }], written where a world lands on its way to a
 * folder (`world-file-open.ts`, `bring-down-again.ts`) and forgotten when it
 * gets there. Whatever has not got there is gone by the next start: the
 * sweep here, run by `app.ts` in the app only.
 *
 * `move`: a world opened from a file whose move did not finish while a
 * program held the new folder is dropped with its row (`open-world-file.ts`),
 * and the row carried the move's journal. The staged entry keeps it, so the
 * next start can still remove that part copy (`settleLeftMove`).
 *
 * Never imports `core/browser-worlds`: the app's roads read its three
 * functions from `__owBrowserWorlds` (see the note at that module's end).
 */
import { getState, patchSlice } from '../core/state';
import type { WorldsRegistry } from '../core/types';

export const STAGED_KEY = 'atlas_shell_staged_v1';

export interface LeftMove { move_id: string; to_folder_name: string }
export interface StagedWorld { id: string; dir: string; kind: string; move?: LeftMove }

/** The list as stored; anything unreadable is an empty list. */
export function readStaged(): StagedWorld[] {
  try {
    const l = JSON.parse(localStorage.getItem(STAGED_KEY) ?? '[]') as unknown;
    return Array.isArray(l) ? l as StagedWorld[] : [];
  } catch {
    return [];
  }
}

function leftMoveOf(v: unknown): LeftMove | null {
  const m = v as Partial<LeftMove> | null | undefined;
  return m && typeof m.move_id === 'string' && m.move_id && typeof m.to_folder_name === 'string' && m.to_folder_name ? { move_id: m.move_id, to_folder_name: m.to_folder_name } : null;
}

/**
 * Keep a move's journal on the staged entry of `id`, before its row goes.
 * True only when the list reached storage and reads back with it: the row
 * is the journal's only other copy, so a caller deletes the row only then.
 */
export function keepLeftMove(id: string, move: LeftMove): boolean {
  try {
    const list = readStaged();
    const s = list.find(x => x.id === id);
    if (!s) return false;
    localStorage.setItem(STAGED_KEY, JSON.stringify(list.map(x => x.id === id ? { ...x, move: { move_id: move.move_id, to_folder_name: move.to_folder_name } } : x)));
    const back = leftMoveOf(readStaged().find(x => x.id === id)?.move);
    return !!back && back.move_id === move.move_id && back.to_folder_name === move.to_folder_name;
  } catch {
    return false;
  }
}

/**
 * A staged world dropped now (its store closed, its browser copy removed):
 * the registry it leaves, and whether its staged entry stays. A restore's
 * row is cleared again, keeping whatever journal it holds. A new world's row
 * goes, but a move whose new folder a program held left its journal on that
 * row (`MoveOutcome.leftFolder`), so the staged entry takes the journal
 * first, read back, and stays for the next start's sweep; if it cannot, the
 * row stays, cleared, with the journal, for recovery.
 */
export function droppedRow(
  id: string,
  kind: string,
  markWorldCleared: (reg: WorldsRegistry, id: string) => WorldsRegistry,
  deleteWorldEntry: (reg: WorldsRegistry, id: string) => WorldsRegistry,
): { next: WorldsRegistry; staysStaged: boolean } {
  const reg = getState().registry;
  if (kind === 'restore') return { next: markWorldCleared(reg, id), staysStaged: false };
  const journal = reg.worlds.find(w => w.id === id)?.move;
  if (!journal) return { next: deleteWorldEntry(reg, id), staysStaged: false };
  if (keepLeftMove(id, journal)) return { next: deleteWorldEntry(reg, id), staysStaged: true };
  return { next: markWorldCleared(reg, id), staysStaged: false };
}

type BrowserWorlds =Pick<typeof import('../core/browser-worlds'), 'isBrowserWorld' | 'markWorldCleared' | 'removeBrowserWorldDir'>;

/**
 * The start's sweep: every staged world is gone by this start unless it got
 * to its folder. A move a crash interrupted is undone first by Atlas's own
 * recovery, so its folder goes too; a journal kept on a dropped world's
 * entry is finished the same way. An entry that cannot be finished yet stays
 * for the next start.
 */
export async function sweepStaged(bw: BrowserWorlds): Promise<void> {
  const list = readStaged();
  if (!list.length) return;
  const reg = await import('../registry/registry');
  const apply = (next: WorldsRegistry): void => { reg.saveRegistry(next); patchSlice('registry', next); };
  const left: StagedWorld[] = [];
  for (const s of list) {
    let entry = getState().registry.worlds.find(w => w.id === s.id);
    if (s.kind === 'memory') {
      if (entry && bw.isBrowserWorld(entry) && entry.folder.folder_name === s.dir) apply(reg.deleteWorldEntry(getState().registry, s.id));
      continue;
    }
    const kept = leftMoveOf(s.move);
    if (kept && !entry) {
      // Dropped with its row while a program held its new folder: that part copy goes now, or at a later start.
      const { settleLeftMove } = await import('./browser-world-move');
      if (await settleLeftMove(s.dir, kept).catch(() => 'waiting' as const) === 'waiting') left.push(s);
      continue;
    }
    if (entry?.move && bw.isBrowserWorld(entry)) {
      const { recoverBrowserMove } = await import('./browser-world-move');
      await recoverBrowserMove(s.id).catch(() => 'waiting' as const);
      entry = getState().registry.worlds.find(w => w.id === s.id);
    }
    if (!entry || !bw.isBrowserWorld(entry) || entry.folder.folder_name !== s.dir || entry.cleared_at) {
      // Moved (the folder's now), cleared, or never committed: a directory nothing names goes, so it is not adopted.
      const named = getState().registry.worlds.some(w => (bw.isBrowserWorld(w) && w.folder.folder_name === s.dir) || w.moved_from === s.dir);
      if (!named) await bw.removeBrowserWorldDir({ where: 'browser', folder: { handle_key: '', folder_name: s.dir } }).catch(() => {});
      continue;
    }
    if (entry.move) { left.push(s); continue; } // its folder could not be checked yet: the next start
    try {
      await bw.removeBrowserWorldDir(entry);
    } catch (err) {
      console.warn('[staged] could not remove a staged copy at start', err); // raw-error-ok: a console record
      left.push(s);
      continue;
    }
    apply(s.kind === 'restore' ? bw.markWorldCleared(getState().registry, s.id) : reg.deleteWorldEntry(getState().registry, s.id));
  }
  try {
    if (left.length) localStorage.setItem(STAGED_KEY, JSON.stringify(left)); else localStorage.removeItem(STAGED_KEY);
  } catch { /* tried again next start */ }
}
