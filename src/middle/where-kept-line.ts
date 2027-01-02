/**
 * The line that says where a world is kept (`core/where-kept.ts`), as it is drawn: under its name on Home and under each
 * name in the list of worlds. One reading of the state for both, so the two never say different things.
 */
import type { SyncEngineState, WorldRegistryEntry } from '../core/types';
import type { ToastManager } from '../ui/toast-manager';
import { escapeAttr, escapeText } from '../core/dom-utils';
import { worldEmptyForPath } from '../core/guide-path';
import { isMoppetopiaOpen } from '../core/moppetopia';
import { waitsOnPin } from '../core/saves-online';
import { isSeatWorld } from '../core/seat';
import { getState } from '../core/state';
import { effectiveSyncPaused } from '../registry/registry';
import { issuesFor } from '../sync/sync-issues';
import { saysWhere, whereKept, type KeepAct, type WhereKept } from '../core/where-kept';

/** What keeps this world's changes from going up now, if anything does. `engine`: the open world's, null for another. */
function heldBack(entry: WorldRegistryEntry, engine: SyncEngineState | null): 'pin' | 'other' | null {
  const { registry } = getState();
  if (waitsOnPin(entry, registry)) return isSeatWorld(entry) ? 'other' : 'pin';
  if (effectiveSyncPaused(entry, registry) || entry.review_first_sync) return 'other';
  // A hold is over in a moment: the world is being moved, or saved as a file.
  return engine?.kind === 'error' || (engine?.kind === 'paused' && engine.reason !== 'held') ? 'other' : null;
}

/** The open world's last reading: every change of the state asks the list again, and a large world is read through for it. */
let last: { of: readonly unknown[]; is: WhereKept | null } | null = null;

/** What the line says over this world now; null where none stands, over one with nothing in it yet too. */
export function whereKeptNow(entry: WorldRegistryEntry, now = Date.now()): WhereKept | null {
  const s = getState();
  if (s.active?.worldId !== entry.id) return whereKept({ entry, held: heldBack(entry, null), elements: null, now });
  if (isMoppetopiaOpen(entry.id) || s.data.loading) return null;
  const { elements } = s.data;
  const held = heldBack(entry, s.sync.activeSync), refused = issuesFor(entry.id).some(i => i.kind !== 'file_busy');
  const of = [entry, held, refused, elements, new Date(now).toDateString()] as const;
  if (last && of.every((v, i) => v === last!.of[i])) return last.is;
  // Everything in it, a room's and what waits for a yes too: whatever somebody made here is theirs to lose.
  last = { of, is: worldEmptyForPath() ? null : whereKept({ entry, held, refused, elements, now }) };
  return last.is;
}

export function whereKeptHtml(w: WhereKept, worldId: string): string {
  const said = w.said.map(part => (typeof part === 'string' ? escapeText(part)
    : `<span class="atlas-where-folder">“<span>${escapeText(part.folder)}</span>”.</span>`)).join('');
  const press = w.press ? ` <button type="button" class="atlas-where-press" data-keep="${w.press.act}" data-keep-world="${escapeAttr(worldId)}">${w.press.label}</button>` : '';
  return `<span class="atlas-where-said">${said}</span>${press}`;
}

/** What Home's line says of this world, for whoever asks whether it changed. */
export function whereSaid(worldId: string | undefined): WhereKept | null {
  const entry = getState().registry.worlds.find(w => w.id === worldId);
  return entry ? whereKeptNow(entry) : null;
}

/** The press under this target, where it is one. True: it was, and has been answered. */
export function pressWhereKept(target: EventTarget | null, toasts: ToastManager): boolean {
  const btn = (target as HTMLElement | null)?.closest?.<HTMLButtonElement>('[data-keep]');
  if (!btn) return false;
  const act = btn.getAttribute('data-keep') as KeepAct, worldId = btn.getAttribute('data-keep-world')!;
  void import('../ui/keep-world-modal').then(m => m.keepWorld(worldId, act, toasts, btn));
  return true;
}

/** The room the line took in this opening of Home: what comes under it never moves as its words change. */
export interface WhereRoom { worldId: string | null; width: number; height: number }

/** Home's line under the world's name. Over a world with nothing in it yet its room alone; null where it never stands. */
export function buildWhereKept(worldId: string, room: WhereRoom, toasts: ToastManager): HTMLElement | null {
  const entry = getState().registry.worlds.find(w => w.id === worldId);
  if (!saysWhere(entry) || isMoppetopiaOpen(worldId)) return null;
  const is = whereKeptNow(entry);
  const line = document.createElement('p');
  line.className = 'atlas-where';
  if (is) {
    line.setAttribute('data-role', 'where-kept');
    line.innerHTML = whereKeptHtml(is, worldId);
    line.addEventListener('click', e => { pressWhereKept(e.target, toasts); });
  }
  if (room.worldId !== worldId || room.width !== window.innerWidth) { room.worldId = worldId; room.width = window.innerWidth; room.height = 0; }
  if (room.height > 0) line.style.minHeight = `${room.height}px`;
  // Once Home stands.
  queueMicrotask(() => { if (line.isConnected && room.worldId === worldId) room.height = Math.max(room.height, line.offsetHeight); });
  return line;
}
