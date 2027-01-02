/**
 * The line that says where a world is kept (`core/where-kept.ts`), as it is drawn: under its name on Home and under each
 * name in the list of worlds. One reading of the state for both, so the two never say different things.
 */
import type { Element, WorldRegistryEntry } from '../core/types';
import type { ToastManager } from '../ui/toast-manager';
import { waitingSince } from '../core/changed-here';
import { escapeAttr, escapeText } from '../core/dom-utils';
import { worldEmptyForPath } from '../core/guide-path';
import { isMoppetopiaOpen } from '../core/moppetopia';
import { waitsOnPin } from '../core/saves-online';
import { isSeatWorld } from '../core/seat';
import { getState, patchSlice } from '../core/state';
import { effectiveSyncPaused } from '../registry/registry';
import { proposedSetOf } from '../sync/sync-attach';
import { ON_ITS_WAY_MS, saysWhere, whereKept, type KeepAct, type WhereKept } from '../core/where-kept';

/** Nothing of it goes up before somebody does something: then no change is on its way. */
function goesNowhere(entry: WorldRegistryEntry): boolean {
  const { registry } = getState();
  return waitsOnPin(entry, registry) || effectiveSyncPaused(entry, registry) || navigator.onLine === false;
}

/** The open world's last reading: every change of the state asks the list again, and a large world is read through for it. */
let last: { of: readonly unknown[]; is: WhereKept | null } | null = null;
let waiting: { of: readonly Element[]; proposed: unknown; since: number | null } | null = null;
/** Looked at again when a change has been on its way for too long: nothing else may happen until then. */
let again: ReturnType<typeof setTimeout> | null = null;

/** What the line says over this world now; null where none stands, over one with nothing in it yet too. */
export function whereKeptNow(entry: WorldRegistryEntry, now = Date.now()): WhereKept | null {
  const s = getState();
  if (s.active?.worldId !== entry.id) return whereKept({ entry, unsent: null, elements: null, now });
  if (again) { clearTimeout(again); again = null; }
  if (isMoppetopiaOpen(entry.id) || s.data.loading) return null;
  const { elements } = s.data;
  let unsent: 'pin' | 'other' | null = null;
  if (entry.state === 'api-linked') {
    // What waits there for its keeper's yes is there, as it was proposed.
    const proposed = proposedSetOf(entry.id);
    if (waiting?.of !== elements || waiting.proposed !== proposed) waiting = { of: elements, proposed, since: waitingSince(elements, el => proposed?.get(el.id) === (el.local_updated_at ?? '')) };
    const { since } = waiting, left = since === null ? 0 : since + ON_ITS_WAY_MS - now;
    // A time far ahead of this clock says nothing about how long it has waited.
    if (since !== null && (left <= 0 || left > 2 * ON_ITS_WAY_MS || goesNowhere(entry))) unsent = waitsOnPin(entry, s.registry) && !isSeatWorld(entry) ? 'pin' : 'other';
    if (since !== null && unsent === null) again = setTimeout(() => { again = null; patchSlice('ui', { ...getState().ui }); }, Math.min(left, ON_ITS_WAY_MS) + 50);
  }
  const worldPicture = s.active.meta?.image_url;
  const of = [entry, unsent, elements, worldPicture, new Date(now).toDateString()] as const;
  if (last && of.every((v, i) => v === last!.of[i])) return last.is;
  // Everything in it, a room's and what waits for a yes too: whatever somebody made here is theirs to lose.
  last = { of, is: worldEmptyForPath() ? null : whereKept({ entry, unsent, elements, worldPicture, now }) };
  return last.is;
}

/** The worlds a file is being made of: one at a time, and its press says so wherever it is drawn meanwhile. */
const saving = new Set<string>();
export const isSaving = (worldId: string): boolean => saving.has(worldId);
export function setSaving(worldId: string, on: boolean): void {
  if (on) saving.add(worldId); else saving.delete(worldId);
  for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-keep="again"]')) {
    if (btn.getAttribute('data-keep-world') !== worldId) continue;
    btn.disabled = on;
    btn.textContent = on ? SAVING : btn.getAttribute('data-says');
  }
}
const SAVING = 'Saving…';

export function whereKeptHtml(w: WhereKept, worldId: string): string {
  const said = w.said.map(part => (typeof part === 'string' ? escapeText(part)
    : `<span class="atlas-where-folder">“<span>${escapeText(part.folder)}</span>”.</span>`)).join('');
  const busy = w.press?.act === 'again' && isSaving(worldId);
  const press = w.press ? ` <button type="button" class="atlas-where-press" data-keep="${w.press.act}" data-keep-world="${escapeAttr(worldId)}" data-says="${w.press.label}"${busy ? ' disabled' : ''}>${busy ? SAVING : w.press.label}</button>` : '';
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
