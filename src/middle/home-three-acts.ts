/**
 * What the cards and the boxes of a strand of three share (Atlas 1.144.0): who fills each slot, the names in
 * its lines, the lines a person may change here, the promise a write says first, and `runThree`, the one
 * path every press writes through. One write at a time in the panel, every button, tick and choice held
 * while it runs (`quietPanel`), as a five's `run` does it.
 */

import type { Element } from '../core/types';
import { mayChange } from '../core/may-change';
import { offerable, isStrandKeeper } from '../core/strand';
import {
  firstThreeOf, nameIn, replacesWords, threeNameIn, threeSlot, tieLine, tieViews, THREE_SLOTS,
  type FirstThree, type OpenerKind, type ThreeIds, type ThreeNames, type ThreeSlot, type TieView,
} from '../core/strand-ties';
import { nameOrUnnamed, ownName, typeNameStart } from '../core/type-words';
import { inText } from '../core/bidi';
import { pressThree, type ThreePress, type TieChange } from '../ui/strand-three-write';
import { STRAND_MOVED, STRAND_MOVED_UNSAVED, TYPED_KEPT } from '../ui/strand-write';
import { worldWasRead } from '../sync/sync-attach';
import {
  clearThreeDraft, closeStart, flightKey, flying, holdsStory, keepThreeDraft, memory, openStart, threeDraftOf, type StrandContext, type ThreeAsk,
} from './home-strand-model';
import { act, quietPanel, redrawAfter, type PickOffer, type StrandPanelOptions } from './home-strand-acts';
import { countedBeside, EMPTY_VALUES } from '../core/strand-journey';
import { markEscapeOwned } from '../core/escape-mark';

export const isKeeper = (c: StrandContext): boolean => isStrandKeeper(c.entry, c.meta);

/** The opener's kind as read, or `made` while a card makes one. */
export const kindOf = (c: StrandContext, made: OpenerKind): OpenerKind => (c.strand.narrative ? 'narrative' : c.strand.event ? 'event' : made);

/** Who stands in each slot, with `slot` taken by `id` (null: the one being made). */
export function idsWith(c: StrandContext, slot: ThreeSlot, id: string | null, among: readonly ThreeSlot[] = THREE_SLOTS): ThreeIds {
  const ids: ThreeIds = {};
  for (const s of among) { const f = threeSlot(c.strand, s); if (f) ids[s] = f.id; }
  ids[slot] = id;
  return ids;
}

/** The names in the lines, with `slot` named `own` (null: no name yet). */
export function namesWith(c: StrandContext, slot: ThreeSlot, own: { start: string; mid: string } | null): ThreeNames {
  const out: ThreeNames = {};
  for (const s of THREE_SLOTS) {
    if (s === slot) { if (own) out[s] = { start: inText(own.start), mid: inText(own.mid) }; continue; }
    const mid = threeNameIn(c.strand, s);
    if (mid) out[s] = { start: threeNameIn(c.strand, s, true)!, mid };
  }
  return out;
}

export const elementNames = (el: Element): { start: string; mid: string } => ({ start: nameOrUnnamed(el, { start: true }), mid: nameOrUnnamed(el) });

/** The lines this reader may change: asked of the element that holds the field; one being made is theirs. */
export function mayTie(v: TieView, c: StrandContext): boolean {
  if (v.onId === null) return true;
  const on = c.byId.get(v.onId);
  return !!on && mayChange(c.entry, on);
}

/** The lines of a card for `slot`, taken by `id` (null: being made) as a `kind`. */
export function cardViews(c: StrandContext, slot: ThreeSlot, id: string | null, kind: OpenerKind): TieView[] {
  return tieViews(slot, idsWith(c, slot, id), slot === 'opener' ? kind : kindOf(c, kind), c.byId).filter(v => mayTie(v, c));
}

/**
 * What a small world with no mark holds already, for whoever may make it the strand; null for nothing to
 * offer. In a world on OnlyWorlds it waits until the world was read from there: until then the copy here may be a part of
 * the world, and a strand may already be chosen there.
 */
export function heldFirst(c: StrandContext): FirstThree | null {
  if (c.mark !== null || !isKeeper(c) || !worldWasRead(c.worldId)) return null;
  return firstThreeOf(c.all, c.kept);
}

/** The ids a small world is offered as its first ones. */
export const firstIds = (f: FirstThree): string[] => [f.opener, f.character, f.location].flatMap(e => (e ? [e.id] : []));

/** Is a small world offered everything it holds? Then its Home opens where the offer stands; else on its Picture. */
export function holdsOnlyFirst(c: StrandContext): boolean {
  const first = heldFirst(c);
  return !!first && !countedBeside(c.all, c.kept, new Set(firstIds(first)));
}

/** Could this element fill the slot in place of what it holds? */
const fillsFor = (slot: ThreeSlot, type: string, c: StrandContext): ((e: Element) => boolean) => {
  const holds = threeSlot(c.strand, slot)?.id;
  return e => offerable(e, type) && e.id !== holds && !c.kept(e.id);
};
const typesOf = (slot: ThreeSlot): readonly string[] => (slot === 'opener' ? ['narrative', 'event'] : [slot]);
const byName = new Intl.Collator(undefined, { sensitivity: 'base' });

/** Is there anything to pick for the slot? Asked on every draw, so nothing is listed or sorted for it. */
export const anyPick = (slot: ThreeSlot, c: StrandContext): boolean => typesOf(slot).some(t => c.all.some(fillsFor(slot, t, c)));

/** What a slot may be filled with from the world, less what it holds, as its list opens: the opener's holds both kinds. */
export function threePicks(slot: ThreeSlot, c: StrandContext): PickOffer {
  const of = (type: string): Element[] => c.all.filter(fillsFor(slot, type, c)).sort((a, b) => byName.compare(ownName(a), ownName(b)));
  if (slot !== 'opener') return { groups: [{ word: null, els: of(slot) }], pick: `Pick a ${typeNameStart(slot)}`, list: typeNameStart(slot) };
  const groups = (['narrative', 'event'] as const).map(t => ({ word: typeNameStart(t, { many: true }), els: of(t) }));
  return { groups, pick: 'Pick a story, or something that happened', list: 'A story, or something that happened' };
}

/** The promises of the single links a press would change, each once. */
export const linkPromises = (changes: readonly TieChange[], names: ThreeNames, c: StrandContext): string[] =>
  changes.filter(ch => ch.set).map(ch => replacesWords(ch.view, names, c.byId)).filter((w): w is string => w !== null);

/** Say `lines` first and wait for the second press, or write at once where there is nothing to say. */
export function sayThenRun(ask: Omit<ThreeAsk, 'worldId' | 'mark'>, c: StrandContext, opts: StrandPanelOptions): void {
  memory.said = null;
  if (ask.lines.length === 0) { ask.go(c, opts); return; }
  memory.ask = { ...ask, worldId: c.worldId, mark: c.mark };
  memory.askFocus = { worldId: c.worldId, key: `${ask.slot}:confirm` };
  opts.redraw();
}

/** The open promise for this slot in this place, if it still stands. */
export function askFor(slot: ThreeSlot, where: ThreeAsk['where'], c: StrandContext): ThreeAsk | null {
  const a = memory.ask;
  return a && a.worldId === c.worldId && a.slot === slot && a.where === where ? a : null;
}

/** A promise's row: every line of it, the press that keeps it, and Cancel (Escape too). */
export function askRow(a: ThreeAsk, c: StrandContext, opts: StrandPanelOptions): HTMLElement {
  return promiseRow({
    lines: a.lines, press: a.press, key: a.slot,
    go: () => {
      memory.ask = null;
      a.go(c, opts);
    },
    cancel: () => {
      memory.ask = null;
      memory.askFocus = { worldId: a.worldId, key: a.back };
      opts.redraw();
    },
  });
}

/** The row itself, for a promise kept anywhere: `key` begins its two presses' own keys. */
export function promiseRow(a: { lines: readonly string[]; press: string; no?: string; key: string; go: () => void; cancel: () => void }): HTMLElement {
  const row = document.createElement('div');
  row.className = 'atlas-home-strand-promise';
  row.setAttribute('data-role', 'strand-promise');
  for (const line of a.lines) {
    const p = document.createElement('p');
    p.className = 'atlas-home-strand-promise-line';
    p.textContent = line;
    row.appendChild(p);
  }
  const go = act(a.press, `${a.key}:confirm`, () => {
    if (go.disabled) return;
    go.disabled = true;
    a.go();
  }, 'atlas-btn-primary');
  row.append(go, act(a.no ?? 'Cancel', `${a.key}:cancel`, a.cancel));
  row.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    markEscapeOwned(e);
    a.cancel();
  });
  return row;
}

export interface ThreeRun {
  slot: ThreeSlot;
  /** Pressed on the slot's card: a write that landed clears its draft, a refusal keeps all of it. */
  card: boolean;
  /** The names the press was read with, for the line that says which tie did not land; `who`: somebody else's in the opener, by id, where the card asked. */
  names: ThreeNames;
  who?: ReadonlyMap<string, { start: string; mid: string }>;
  /** The focus after a write that landed, and after one that did not. */
  then: string;
  back: string;
}

/** Run a press and say what came of it. */
export async function runThree(press: Omit<ThreePress, 'worldId' | 'mark'>, how: ThreeRun, c: StrandContext, opts: StrandPanelOptions): Promise<void> {
  if (flying(c.worldId)) return;
  const key = flightKey(c.worldId, how.slot);
  memory.inFlight.add(key);
  memory.pickAtPress.set(key, anyPick(how.slot, c));
  if (!memory.tabs.has(c.worldId)) memory.tabs.set(c.worldId, 'strand');
  quietPanel();
  const redraw = redrawAfter(opts.redraw);
  let out: Awaited<ReturnType<typeof pressThree>> = { result: 'nothing', missed: [] };
  try {
    out = await pressThree({ ...press, worldId: c.worldId, mark: c.mark });
  } finally {
    memory.inFlight.delete(key);
    memory.pickAtPress.delete(key);
  }
  const { result, made, missed } = out;
  const lines: string[] = [];
  if (result === 'refused' && missed.length === 0) lines.push(...(made ? [STRAND_MOVED] : press.make ? [STRAND_MOVED_UNSAVED, TYPED_KEPT] : [STRAND_MOVED_UNSAVED]));
  if (made && result !== 'wrote') lines.push(`${nameIn(made, true)} was made and stays in the world.`);
  // A tick that did not land and an untick that did not are two things: the second still stands in the world.
  const words = (set: boolean): string => missed.filter(m => m.set === set).map(m => tieLine(m.key, m.who ? { character: how.who?.get(m.who) } : how.names)).join(' ');
  if (words(true)) lines.push(`Not saved: ${words(true)}`);
  if (words(false)) lines.push(`Not taken away: ${words(false)}`);
  memory.said = lines.length > 0 ? { worldId: c.worldId, text: lines.join(' ') } : null;
  if (how.card) {
    if (result === 'wrote') {
      const opener = made?.id ?? press.pick;
      if (how.who && opener) memory.whoAsked.add(opener);
      const written = press.pick !== undefined && holdsStory(c.worldId, how.slot) ? threeDraftOf(c.worldId, how.slot).values : null;
      clearThreeDraft(c.worldId, how.slot);
      // One taken from the world is no use made of what was written on the card: that waits there, under Use another.
      if (written) keepThreeDraft(c.worldId, how.slot, { values: written });
      closeStart(c.worldId);
      if (memory.forced?.worldId === c.worldId && memory.forced.slot === how.slot) memory.forced = null;
      if (memory.another?.worldId === c.worldId) memory.another = null;
    } else {
      // The strand may have been cleared meanwhile: this card stands open under the doors then, with all it held.
      openStart(c.worldId, how.slot);
    }
    if (result !== 'wrote' && made) {
      // Made and not named by the strand: the card comes back with it picked and the ticks as they were, so
      // nothing chosen is lost and a second press makes no twin.
      // Who else was in it stands in the story already.
      keepThreeDraft(c.worldId, how.slot, { values: EMPTY_VALUES, ticks: {}, who: {}, pick: made.id, pickTicks: threeDraftOf(c.worldId, how.slot).ticks, pickWho: {} });
    }
  }
  memory.askFocus = { worldId: c.worldId, key: result === 'wrote' ? how.then : made ? `card:${how.slot}:use` : how.back };
  redraw();
}
