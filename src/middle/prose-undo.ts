/**
 * Undo and redo in a text two people write (`prose-take.ts`): they never take away a word that came from somebody else.
 *
 * The editor's history takes back a step by what lies between its two ends now, so a new paragraph taken back takes
 * with it what somebody else wrote into that place meanwhile. No step can be mended to be right in every case, so each
 * time something of theirs comes in, all that can be undone and redone is gone through once without the screen; at the
 * first that would touch theirs, undo (or redo) ends from then on. What is typed later can be taken back as ever.
 */
import { Extension } from '@tiptap/core';
import { closeHistory, isHistoryTransaction, redo, redoDepth, undo, undoDepth } from '@tiptap/pm/history';
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state';

/**
 * How many of the oldest of what can be undone, and of what can be redone, stay as they are; `steps` is how many could
 * be undone before the last change, `typed` whether that one was a step of one's own.
 */
interface Ends { undo: number; redo: number; steps: number; typed: boolean }
const key = new PluginKey<Ends>('atlasUndoEnds');

const historyOf = (state: EditorState): Plugin | undefined => state.plugins.find(p => (p as unknown as { key: string }).key.startsWith('history$'));

/** Where theirs stands: from and to. */
type Places = [number, number][];

/** What a change put in, where it stands after it. */
function putIn(tr: Transaction): Places {
  const out: Places = [];
  tr.mapping.maps.forEach((map, n) => map.forEach((_from, _to, from, to) => {
    const rest = tr.mapping.slice(n + 1);
    const [a, b] = [rest.map(from, 1), rest.map(to, -1)];
    if (a < b) out.push([a, b]);
  }));
  return out;
}

/** Those places after a change; null where it takes something out of one of them, or puts something into it. */
function after(places: Places, tr: Transaction): Places | null {
  let now = places;
  for (const map of tr.mapping.maps) {
    let touched = false;
    map.forEach((from, to) => { touched ||= now.some(([a, b]) => from < b && to > a); });
    if (touched) return null;
    now = now.map(([a, b]) => [map.map(a, 1), map.map(b, -1)]);
  }
  return now;
}

/** Of all that can be taken back in turn from here, how many are left where the next would touch theirs. */
function endOf(state: EditorState, places: Places, back: typeof undo, depth: (state: EditorState) => number, end: number): number {
  let [at, theirs] = [state, places];
  while (depth(at) > end) {
    let tr: Transaction | null = null;
    back(at, made => { tr = made; });
    const next = tr && after(theirs, tr);
    if (!tr || !next) return depth(at);
    [at, theirs] = [at.apply(tr), next];
  }
  return end;
}

/** The ends as they are at a state: past a length the history drops its oldest steps, and those that stay as they are are the oldest. */
function endsAt(state: EditorState): Ends | undefined {
  const ends = key.getState(state);
  if (!ends) return undefined;
  const steps = undoDepth(state) as number;
  const dropped = ends.typed && steps < ends.steps ? ends.steps + 1 - steps : 0;
  return { undo: Math.min(steps, Math.max(0, ends.undo - dropped)), redo: Math.min(redoDepth(state) as number, ends.redo), steps, typed: false };
}

/** `tr` brings in what somebody else wrote: it is no step of one's own, and undo and redo end before they would touch it. */
export function bringsTheirs(state: EditorState, tr: Transaction): Transaction {
  // What is typed next is a step of its own, not one with what was typed before.
  closeHistory(tr.setMeta('addToHistory', false));
  const [history, ends] = [historyOf(state), endsAt(state)];
  if (!history || !ends) return tr;
  const bare = state.reconfigure({ plugins: [history] }).apply(tr);
  const places = putIn(tr);
  return tr.setMeta(key, { ...ends, undo: endOf(bare, places, undo, undoDepth, ends.undo), redo: endOf(bare, places, redo, redoDepth, ends.redo) });
}

export const UndoEnds = Extension.create({
  name: 'atlasUndoEnds',
  addProseMirrorPlugins: () => [new Plugin<Ends>({
    key,
    state: {
      init: () => ({ undo: 0, redo: 0, steps: 0, typed: false }),
      apply: (tr, _, before) => (tr.getMeta(key) as Ends | undefined) ?? { ...endsAt(before)!, typed: tr.docChanged && !isHistoryTransaction(tr) },
    },
    filterTransaction: (tr, state) => {
      if (!isHistoryTransaction(tr)) return true;
      const ends = endsAt(state)!;
      const { redo: again } = tr.getMeta(historyOf(state)!.spec.key!) as { redo: boolean };
      return again ? redoDepth(state) > ends.redo : undoDepth(state) > ends.undo;
    },
  })],
});
