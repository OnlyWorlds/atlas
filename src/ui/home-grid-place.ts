/**
 * The home grid's one write (the home that grows): a drop, two presses and
 * the keyboard all call `placeIn`. It reads the pair's field, writes it on
 * the element that carries it inside that element's lock, refusing there
 * too when the field moved since the light (never overwrite, never repeat),
 * and keeps what it wrote for the sentence and its Undo.
 */

import { fieldLabel } from '@onlyworlds/sdk';
import { isKnownOf } from '../sync/known-of';
import type { Element } from '../core/types';
import { getState } from '../core/state';
import { getActiveStore } from '../core/active-store';
import { pairWrite, patchFor, undoPatchFor, type PairWrite } from '../core/home-grid-pair';
import { nameIn } from '../core/strand-ties';
import { stillAsWritten, tieAround, tieOf } from '../core/tie-line';
import { takeTieAway } from './tie-write';
import { refreshElementsAfterWrite, requestPushIfLinked } from '../sync/sync-attach';
import { inText } from '../core/bidi';
import { missingWords, nameOrUnnamed } from '../core/type-words';
import { strandWord } from '../core/strand-journey';
import { showProblem } from './problem-fixes';
import { toastManager } from './toast-manager';
import { reportGesture } from './guide-note';
import { forgetGiven, placeMemory } from '../core/place-offers';
import { worldIsViewOnly } from '../core/view-only';

/** What the last write said, for the card's "just now" line and its Undo. */
export interface JustNow {
  worldId: string;
  write: PairWrite;
  sentence: string;
  /** The world's element ids when it was written: another element made or gone since makes it no longer the latest act. */
  ids?: ReadonlySet<string>;
  undone?: boolean;
  /** The Location last used before a placing: Undo puts it back, so the next offer is as if it never was. */
  lastBefore?: string;
}

let justNow: JustNow | null = null;

/** The word last written between two people from the picture (`home-grid-ask.ts`): a Relation of its own, where the others are a field. */
let justTied: { worldId: string; made: Element; who: string; ids: ReadonlySet<string> } | null = null;

/** Said on the "just now" line, of `who`, with its Undo; noted as it lands, before the list of elements has it. */
export function noteTie(worldId: string, made: Element, who: string): void {
  justNow = null;
  justTied = { worldId, made, who, ids: idsNow().add(made.id) };
}

/** What the "just now" line says, and Undo takes back: the last write of either kind, while it is the latest act and still true. */
export function justSaidIn(worldId: string): string | null {
  const tied = tiedNow(worldId);
  return tied ?? justNowIn(worldId)?.sentence ?? null;
}

function tiedNow(worldId: string): string | null {
  if (justTied?.worldId !== worldId) return null;
  const { made, who, ids } = justTied;
  const els = getState().data.elements;
  const now = els.find(e => e.id === made.id);
  if (!now || els.length !== ids.size || els.some(e => !ids.has(e.id)) || !stillAsWritten(made, now)) return null;
  const people = new Map(els.map(e => [e.id, e] as const));
  const tie = tieOf(now, people);
  const me = people.get(who);
  if (!tie || !me) return null;
  const around = tieAround(tie, who, people);
  return `${around.before}${nameIn(me, around.before === '')}${around.after}`;
}

const idsNow = (): Set<string> => new Set(getState().data.elements.map(e => e.id));

/**
 * The last write in this world while it is still the latest act and still true: no element made or
 * gone since (from any door, an import or a pull), and its field still holds what it wrote (the code
 * gate's C5: Mira moved elsewhere, the line goes, and no Undo is offered that would do nothing). The
 * sentence is made from the names as they are now. This tab's own memory: another tab never shows it.
 */
export function justNowIn(worldId: string): JustNow | null {
  if (!justNow || justNow.worldId !== worldId) return null;
  const els = getState().data.elements;
  if (justNow.ids && (els.length !== justNow.ids.size || els.some(e => !justNow!.ids!.has(e.id)))) return null;
  const on = els.find(e => e.id === justNow!.write.on);
  if (!on || undoPatchFor(justNow.write, recordOf(on)) === null) return null;
  return { ...justNow, sentence: sentenceFor(justNow.write, on, els.find(e => e.id === justNow!.write.target)) };
}

/**
 * An element's own name or its unnamed form, a Narrative "the unnamed story" as the home says it; one not
 * in the world says it is missing. `start` at a line's start.
 */
const nameOf = (el: Element | undefined, start = false): string =>
  (el ? inText(nameOrUnnamed(el, { start, word: strandWord(el.type) })) : missingWords('element', { start }));

const recordOf = (el: Element): Record<string, unknown> => el as unknown as Record<string, unknown>;

/** The sentence a write says, true of its field: "is in" for a Character's place only; "now lists" for a list. `start`: it begins a line (the default). */
export function sentenceFor(w: PairWrite, on: Element | undefined, target: Element | undefined, start = true): string {
  if (w.single && w.field === 'location' && on?.type === 'character') return `${nameOf(on, start)} is in ${nameOf(target)}`;
  if (w.single) return `${nameOf(on, start)}'s ${fieldLabel(w.field).toLowerCase()} is ${nameOf(target)}`;
  return `${nameOf(on, start)} now lists ${nameOf(target)}`;
}

/** The line before a drop: what the write would say, in the future. `start`: it begins a line (the default). */
export function promiseFor(w: PairWrite, on: Element | undefined, target: Element | undefined, start = true): string {
  if (w.single && w.field === 'location' && on?.type === 'character') return `${nameOf(on, start)} will be in ${nameOf(target)}`;
  if (w.single) return `${nameOf(on, start)}'s ${fieldLabel(w.field).toLowerCase()} will be ${nameOf(target)}`;
  return `${nameOf(on, start)} will list ${nameOf(target)}`;
}

/** What dropping `a` on `b` would write in the world as it is drawn, or null. */
export function writeBetween(aId: string, bId: string): PairWrite | null {
  const els = getState().data.elements;
  const a = els.find(e => e.id === aId);
  const b = els.find(e => e.id === bId);
  // A known-of stub is read-only and holds only a name: never a write's end (its id written into
  // another's field would link to a shell the reader cannot open).
  if (!a || !b || isKnownOf(a) || isKnownOf(b)) return null;
  return pairWrite({ id: a.id, type: a.type, record: recordOf(a) }, { id: b.id, type: b.type, record: recordOf(b) });
}

async function writeLocked(
  worldId: string,
  id: string,
  mutate: (ex: Element) => Record<string, unknown> | null,
  /** Run once the write landed, before the list refreshes: the refresh redraws the home, which reads it. */
  onWrote: () => void = () => {},
): Promise<'wrote' | 'nothing' | 'failed' | 'away'> {
  const store = getActiveStore();
  // A view-only world lights no target; this is the write's own refusal too.
  if (!store || getState().active?.worldId !== worldId || worldIsViewOnly(worldId)) return 'nothing';
  let wrote = false;
  try {
    await store.updateElementWith(id, ex => {
      const patch = mutate(ex);
      wrote = patch !== null;
      return patch as Partial<Element> | null;
    });
  } catch (err) {
    showProblem(err, { doing: 'saving the change', toasts: toastManager });
    return 'failed';
  }
  if (!wrote) return 'nothing';
  onWrote();
  // 'away': it landed, but its world left the screen meanwhile, so no gesture or focus follows.
  if (!(await refreshElementsAfterWrite(store))) return 'away';
  requestPushIfLinked();
  return 'wrote';
}

/** Drop `a` on `b`: the pair's one write, or nothing when the pair is no target now. */
export async function placeIn(worldId: string, aId: string, bId: string): Promise<'wrote' | 'nothing' | 'failed' | 'away'> {
  const w = writeBetween(aId, bId);
  if (!w) return 'nothing';
  const els = getState().data.elements;
  const on = els.find(e => e.id === w.on);
  const sentence = sentenceFor(w, on, els.find(e => e.id === w.target));
  const lastBefore = placeMemory(worldId).last;
  const result = await writeLocked(worldId, w.on, ex => patchFor(w, recordOf(ex)), () => {
    justTied = null;
    justNow = { worldId, write: w, sentence, ids: idsNow(), lastBefore };
  });
  if (result !== 'wrote') return result;
  if (w.field === 'location' && on?.type === 'character') reportGesture({ kind: 'location-set', character: on.id }, { fromAction: true, saidThere: true });
  return 'wrote';
}

/** Undo the last write: only while its field still holds what it wrote. */
export async function undoJustNow(worldId: string): Promise<'wrote' | 'nothing' | 'failed' | 'away'> {
  if (tiedNow(worldId) !== null) {
    const { made } = justTied!;
    const out = await takeTieAway(worldId, made);
    if (out === 'failed') return 'failed';
    // Kept for a reason: it is said, as often as it is asked, and nothing was undone.
    if (out !== 'gone') { toastManager.info(`Not taken away: ${out.kept}`); return 'failed'; }
    if (justTied?.made === made) justTied = null;
    return getState().active?.worldId === worldId ? 'wrote' : 'away';
  }
  const j = justNowIn(worldId);
  if (!j || j.undone) return 'nothing';
  const result = await writeLocked(worldId, j.write.on, ex => undoPatchFor(j.write, recordOf(ex)), () => { justNow = null; });
  if (result === 'nothing') justNow = null;
  if (result === 'wrote' && j.write.field === 'location') forgetGiven(worldId, j.write.target, j.lastBefore);
  return result;
}

/** Test seam. */
export function resetJustNowForTests(): void {
  justNow = null;
  justTied = null;
}

/** Test seam: set what the last write said (its element set the world's as it is, unless given). */
export function setJustNowForTests(j: JustNow): void {
  justNow = { ids: idsNow(), ...j };
}
