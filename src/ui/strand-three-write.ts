/**
 * The writes of a strand of three (schema-dist `profiles/strand.md`; Atlas 1.144.0), run against the folder,
 * and a five's change into one. The plans are the pure core's (`core/strand-ties.ts`); this runs them in
 * one order, whatever was pressed:
 *
 *   1. The guard: the whole stored mark is the one drawn, each single link about to be written still
 *      holds what was drawn, and every element the mark will name is still there. Else nothing is made and nothing written.
 *   2. The element, in one create, with the ties that live on it.
 *   3. The mark, inside the store's meta op, the guard asked again there.
 *   4. The ties on others, one element at a time under its lock: a list appends unless it names the other
 *      already, a single link compares and sets, an untick removes that one id and no other entry.
 *   5. The mirror, the list, a push for a linked world, and the guide's note for a Location somebody got.
 *
 * A failure in 3 leaves the element in the world (`made`); one in 4 leaves the three standing and names the
 * ties that did not land (`missed`). Every patch of Home's state asks that the world is still the open one.
 */

import type { Element, ElementType, WorldMeta } from '../core/types';
import { patchActiveMeta, patchSlice } from '../core/state';
import { singleStillDrawn, storedMark, strandMarkKey } from '../core/strand';
import { createFields, type CardValues } from '../core/strand-journey';
import { STRAND_KEY } from '../core/strand-mark';
import { mayBeNamed, NAMED_SLOTS, type NamedSlot } from '../core/strand-named';
import { extraMembers, markOfThree, type PageTie, type ThreeSlot, type TieKey, type TieView } from '../core/strand-ties';
import { requestPushIfLinked } from '../sync/sync-attach';
import { getWritingLabels } from '../middle/writing-helpers';
import { noteHand } from './guide-note';
import { showProblem } from './problem-fixes';
import { toastManager } from './toast-manager';
import { refreshSaid, stillHere, storeFor, type Store, type StrandWriteResult } from './strand-write';
// view-only-ok: every write starts at strand-write.ts's storeFor, which asks worldIsViewOnly.

/** `who`: somebody else in the opener (`core/opener-card.ts`), whose tick is left out once they are gone from the world. */
export interface TieChange { view: TieView; set: boolean; who?: true }

/** An opener's own Character and Location, by id. */
export type BroughtIds = Partial<Record<NamedSlot, string>>;

export interface ThreePress {
  worldId: string;
  /** The whole stored mark as drawn (`strandMarkKey`; null: none). */
  mark: string | null;
  /** The element to make, or the id of the one picked; neither for a mark alone. */
  make?: { type: 'narrative' | 'event' | 'character' | 'location'; values: CardValues };
  pick?: string;
  /** Other elements the mark will name: each still in the world, or nothing is written. */
  needs?: readonly string[];
  /** The ties to write, a null id in a view standing for the element made. */
  changes?: readonly TieChange[];
  /** Whom the opener picked brings along into the slots nobody fills (`core/strand-named.ts`), by id: one who is gone by now, or could stand there no more, is left out and the rest stands. */
  brings?: BroughtIds;
  /** The mark after it, from the one stored; `id` the element made or picked, `brought` who of `brings` is still there. Null: the mark is not written. */
  next: ((stored: unknown, id: string, brought: BroughtIds) => Record<string, unknown>) | null;
}

export interface ThreeOutcome {
  result: StrandWriteResult;
  /** The element made, kept when a later step refused or failed. */
  made?: Element;
  /** The ties that did not land, the rest standing; `who`: the id of somebody else in the opener. */
  missed: Array<{ key: TieKey; set: boolean; who?: string }>;
}

const rec = (el: Element): Record<string, unknown> => el as unknown as Record<string, unknown>;

/** The single links about to change on elements that are there already hold what was drawn. */
async function linksStillDrawn(store: Store, changes: readonly TieChange[]): Promise<boolean> {
  for (const { view } of changes) {
    if (!view.single || view.onId === null) continue;
    const on = await store.getElement(view.onId);
    if (!on || !singleStillDrawn(rec(on)[view.field], view.raw)) return false;
  }
  return true;
}

async function allThere(store: Store, ids: readonly string[]): Promise<boolean> {
  for (const id of ids) if (!(await store.getElement(id))) return false;
  return true;
}

/** The changes without somebody else ticked who was deleted meanwhile: the rest of the press stands. */
async function stillThere(store: Store, changes: readonly TieChange[]): Promise<TieChange[]> {
  const out: TieChange[] = [];
  for (const c of changes) if (!c.who || !c.set || (await allThere(store, [c.view.toId!]))) out.push(c);
  return out;
}

/** Whom the opener brings along, less whoever was deleted, hidden or sent for review since it was drawn. */
async function stillBrought(store: Store, brings: BroughtIds): Promise<BroughtIds> {
  const out: BroughtIds = {};
  for (const slot of NAMED_SLOTS) { const id = brings[slot]; if (id && mayBeNamed(await store.getElement(id), slot)) out[slot] = id; }
  return out;
}

/** A list with `id` added, or without it; every other entry, of any shape, as it is. Null: nothing to change. */
export function listChanged(list: unknown, id: string, set: boolean): unknown[] | null {
  const has = Array.isArray(list) && list.includes(id);
  if (has === set) return null;
  if (!set) return (list as unknown[]).filter(v => v !== id);
  // A bare string that is this id is that one entry; any other value that is no list is carried as one, never written over.
  if (list === id) return [id];
  return [...(Array.isArray(list) ? list : list === undefined || list === null || list === '' ? [] : [list]), id];
}

/** The ties on elements already in the world, each element once, under its lock. Answers the ones that did not land. */
async function writeTies(store: Store, changes: readonly TieChange[], id: string): Promise<{ missed: ThreeOutcome['missed']; located: string | null; wrote: boolean }> {
  const missed: ThreeOutcome['missed'] = [];
  let located: string | null = null;
  let wrote = false;
  const on = new Map<string, TieChange[]>();
  for (const c of changes) {
    const holder = c.view.onId ?? id;
    on.set(holder, [...(on.get(holder) ?? []), c]);
  }
  for (const [holder, theirs] of on) {
    let landed: TieChange[] = [];
    let here = false;
    try {
      await store.updateElementWith(holder, ex => {
        landed = [];
        here = false;
        const patch: Record<string, unknown> = {};
        for (const c of theirs) {
          const { view, set } = c;
          const to = view.toId ?? id;
          const cur = rec(ex)[view.field];
          if (view.single) {
            if (!singleStillDrawn(cur, view.raw)) continue;
            patch[view.field] = set ? to : null;
            if (view.key === 'here' && set) here = true;
          } else {
            const next = listChanged(view.field in patch ? patch[view.field] : cur, to, set);
            if (next) patch[view.field] = next;
          }
          landed.push(c);
        }
        return Object.keys(patch).length > 0 ? (patch as Partial<Element>) : null;
      });
      if (landed.length > 0) wrote = true;
      if (here) located = holder;
    } catch (err) {
      landed = [];
      showProblem(err, { doing: 'saving how they belong together', toasts: toastManager });
    }
    missed.push(...theirs.filter(c => !landed.includes(c)).map(c => ({ key: c.view.key, set: c.set, ...(c.who ? { who: c.view.toId! } : {}) })));
  }
  return { missed, located, wrote };
}

/** One press of a card, a tick, or a mark alone, in the order above. */
export async function pressThree(p: ThreePress): Promise<ThreeOutcome> {
  const store = storeFor(p.worldId);
  if (!store) return { result: 'nothing', missed: [] };
  let changes = p.changes ?? [];
  const fields = p.make ? createFields(p.make.type, p.make.values) : {};
  if (fields === 'bad-when') return { result: 'nothing', missed: [] };
  let made: Element | undefined;
  let located: string | null = null;
  let brought: BroughtIds = {};
  // 1. The guard, before anything is made.
  try {
    if (strandMarkKey(await store.readWorldMeta({ strict: true })) !== p.mark || !(await linksStillDrawn(store, changes))
      || !(await allThere(store, [...(p.needs ?? []), ...(p.pick !== undefined ? [p.pick] : [])]))) return { result: 'refused', missed: [] };
    changes = await stillThere(store, changes);
    brought = await stillBrought(store, p.brings ?? {});
  } catch (err) {
    showProblem(err, { doing: 'reading how it began', toasts: toastManager });
    return { result: 'failed', missed: [] };
  }
  // 2. The element, with the ties that live on it.
  const own = p.make ? changes.filter(c => c.view.onId === null) : [];
  if (p.make) {
    const ties: Record<string, unknown> = {};
    for (const { view, set } of own) if (set && view.toId) ties[view.field] = view.single ? view.toId : [...((ties[view.field] as string[] | undefined) ?? []), view.toId];
    try {
      const label = p.make.type === 'narrative' ? getWritingLabels(p.worldId).l1 : '';
      made = await store.createElement(p.make.type as ElementType, { ...fields, ...ties, ...(label ? { supertype: label } : {}) } as Partial<Element>);
      if (ties.location) located = made.id;
      const elements = await store.listElements();
      if (stillHere(store, p.worldId)) {
        patchSlice('data', { elements });
        requestPushIfLinked();
        noteHand({ kind: 'created', id: made.id });
      }
    } catch (err) {
      showProblem(err, { doing: 'making the element', toasts: toastManager });
      if (!made) return { result: 'failed', missed: [] };
    }
  }
  const id = made?.id ?? p.pick ?? '';
  // 3. The mark.
  if (p.next) {
    let moved = false;
    let wrote: Record<string, unknown> | null = null;
    try {
      await store.writeWorldMetaWith(cur => {
        if (strandMarkKey(cur) !== p.mark) { moved = true; return null; }
        wrote = p.next!(storedMark(cur), id, brought);
        return { [STRAND_KEY]: wrote } as unknown as Partial<WorldMeta>;
      });
    } catch (err) {
      showProblem(err, { doing: 'saving how it began', toasts: toastManager });
      return { result: 'failed', made, missed: [] };
    }
    if (moved || !wrote) return { result: 'refused', made, missed: [] };
    patchActiveMeta(p.worldId, { [STRAND_KEY]: wrote } as unknown as Partial<WorldMeta>);
  }
  // 4. The ties on others.
  const rest = await writeTies(store, changes.filter(c => !own.includes(c)), id);
  located = rest.located ?? located;
  // 5. The mirror, the list and the push.
  if (p.next || rest.wrote) await refreshSaid(store, p.worldId);
  if (located && stillHere(store, p.worldId)) noteHand({ kind: 'location-set', character: located });
  return { result: !p.next && rest.missed.length > 0 ? 'refused' : 'wrote', made, missed: rest.missed };
}

/**
 * One tie alone, ticked where no strand is drawn (an element's own page, 1.149.0): the write a tick in a
 * strand's box makes, without the guard on the mark, which it neither reads nor writes.
 */
export async function pressTie(worldId: string, change: { view: PageTie; set: boolean }): Promise<StrandWriteResult> {
  const store = storeFor(worldId);
  const { onId, toId } = change.view;
  if (!store || onId === null || toId === null) return 'nothing';
  try {
    // A link is never written to an element that is gone; one may always be taken away.
    if (change.set && !(await allThere(store, [toId]))) { await refreshSaid(store, worldId, false); return 'refused'; }
  } catch (err) {
    showProblem(err, { doing: 'saving how they belong together', toasts: toastManager });
    return 'failed';
  }
  const { missed, located, wrote } = await writeTies(store, [change as TieChange], toId); // a thing's own key is only ever handed back
  // Refused too: the page was drawn from a list the folder has left behind, and the next press reads the new one.
  await refreshSaid(store, worldId, wrote);
  if (located && stillHere(store, worldId)) noteHand({ kind: 'location-set', character: located });
  return missed.length > 0 ? 'refused' : 'wrote';
}

/** A slot's own change to the mark: what a card, a pick and Use another write; an opener's, with whom it brings along. */
export function nextFor(slot: ThreeSlot, type: 'narrative' | 'event' | 'character' | 'location'): (stored: unknown, id: string, brought?: BroughtIds) => Record<string, unknown> {
  return (stored, id, brought = {}) => markOfThree(stored, slot === 'opener' ? { opener: { type: type as 'narrative' | 'event', id }, ...brought } : { [slot]: id });
}

/** A five made a three by another opener: what it keeps was said and is handed in, read from the strand drawn; a member no form has goes along. */
export function nextFromFive(type: 'narrative' | 'event', kept: { character: string | null; location: string | null }): (stored: unknown, id: string, brought?: BroughtIds) => Record<string, unknown> {
  return (stored, id, brought = {}) => ({
    ...markOfThree(null, { opener: { type, id }, character: kept.character ?? brought.character ?? null, location: kept.location ?? brought.location ?? null }), ...extraMembers(stored),
  });
}

