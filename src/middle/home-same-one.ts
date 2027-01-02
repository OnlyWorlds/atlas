/**
 * Under a text on Home that names somebody or something the world has already (Atlas 1.185.0, `core/same-one.ts`): "Is
 * “the West Light” the one you already have?" with Yes and No. A yes ties the two by a link in that text, whose words
 * stay, and says so in the same spot with Undo; a no is kept in this browser and is not asked again.
 *
 *   One question stands at a time, and it stays the one it is while it holds. Once it is answered the next waits until
 *   something comes into the world or Home is opened anew, so that nothing comes or goes under the hand that pressed: what was said,
 *   and the room a no leaves, stay for this visit.
 */
import { inText } from '../core/bidi';
import { mayChange } from '../core/may-change';
import { asksSameOne, sameOneIn, sameOneKey, type SameOne } from '../core/same-one';
import { linesOf, noteStrandLine } from '../core/strand-lines';
import type { Element } from '../core/types';
import { tieSameOne, untieSameOne } from '../ui/same-one-write';
import { toastManager } from '../ui/toast-manager';
import { act, redrawAfter, type StrandPanelOptions } from './home-strand-acts';
import { memory, type StrandContext } from './home-strand-model';

/** What was answered under a text in this visit: tied, with the text as written, or a no and the height it had. */
type Answered = { q: SameOne; tied: string } | { q: SameOne; height: number };
interface Visit { worldId: string; asked: SameOne | null; answers: Map<string, Answered>; /** How many elements there were at the last answer. */ since: number; busy: boolean }
let visit: Visit | null = null;

/** Home is opened anew. */
export function resetSameOne(): void { if (!visit?.busy) visit = null; }

const visitOf = (worldId: string): Visit => {
  if (visit?.worldId !== worldId) visit = { worldId, asked: null, answers: new Map(), since: -1, busy: false };
  return visit;
};

/** Whose text is asked about in this draw: of those whose texts stand on Home, in the order they stand. */
export function readSameOne(c: StrandContext, texts: readonly (Element | undefined)[]): void {
  const v = visitOf(c.worldId);
  if (v.busy) return;
  // Written anew since, a text has nothing of it to take back.
  for (const [id, a] of v.answers) if ('tied' in a && c.byId.get(id)?.description !== a.tied) v.answers.delete(id);
  const away = linesOf(c.entry).hidden;
  const ask = (el: Element | undefined): SameOne | null => (el && !v.answers.has(el.id) && mayChange(c.entry, el) ? sameOneIn(el, c.all, c.kept, away) : null);
  const still = v.asked && ask(c.byId.get(v.asked.id));
  if (still && texts.some(e => e?.id === still.id)) { v.asked = still; return; }
  v.asked = null;
  if (c.all.length === v.since || !asksSameOne(c.all, c.kept)) return;
  for (const el of texts) { v.asked = ask(el); if (v.asked) return; }
}

/** What stands under this one's text, or null. `back`: the control that has the focus after a no. */
export function buildSameOne(el: Element, c: StrandContext, opts: StrandPanelOptions, back: string): HTMLElement | null {
  const v = visitOf(c.worldId);
  const done = v.answers.get(el.id);
  const q = done?.q ?? (v.asked?.id === el.id ? v.asked : null);
  if (!q) return null;
  const row = document.createElement('div');
  row.className = 'atlas-home-same-one';
  row.dataset.role = 'same-one';
  if (done && 'height' in done) {
    row.style.minHeight = `${done.height}px`;
    row.setAttribute('aria-hidden', 'true');
    row.dataset.role = 'same-one-strut';
    return row;
  }
  const words = document.createElement('p');
  const key = (what: string): string => `one:${el.id}:${what}`;
  /** Where the focus goes after a press, unless whoever pressed is writing elsewhere by now. */
  const focus = (what: string): void => {
    const at = document.activeElement;
    if (!at || at === document.body || at.closest('.atlas-home-same-one')) memory.askFocus = { worldId: c.worldId, key: key(what) };
  };
  /** One press at a time; drawn again once it is through. */
  const run = async (go: () => Promise<void>): Promise<void> => {
    if (v.busy) return;
    v.busy = true;
    const redraw = redrawAfter(opts.redraw); // Home may be left and opened again before it is through
    for (const b of row.querySelectorAll('button')) b.disabled = true;
    try { await go(); } finally { v.busy = false; }
    redraw();
  };
  const acts = document.createElement('div');
  acts.className = 'atlas-home-same-one-acts';
  if (done) {
    words.setAttribute('role', 'status');
    words.textContent = 'Tied together.';
    acts.append(act('Undo', key('undo'), () => void run(async () => {
      const out = await untieSameOne(c.worldId, q, done.tied);
      if (out.result === 'not') { focus('undo'); return; }
      v.answers.delete(el.id);
      v.since = -1;
      if (out.result === 'moved') toastManager.show('That text has changed since, so nothing was taken back.', 'info');
      focus(out.result === 'wrote' ? 'yes' : 'undo');
    }), 'atlas-btn-link'));
  } else {
    row.setAttribute('role', 'group');
    row.setAttribute('data-strand-key', key('ask')); // a redraw finds the focus again
    row.tabIndex = -1; // the focus comes here from the card that made them, on neither of the two presses
    words.id = `atlas-same-one-${el.id}`;
    row.setAttribute('aria-labelledby', words.id);
    words.textContent = `Is \u201c${inText(q.words)}\u201d the one you already have?`;
    acts.append(
      act('Yes', key('yes'), () => void run(async () => {
        const other = c.byId.get(q.other);
        const out = other ? await tieSameOne(c.worldId, q, other.type) : { result: 'moved' as const };
        if (out.result === 'wrote') { v.answers.set(el.id, { q, tied: out.text }); v.since = c.all.length; }
        focus(out.result === 'wrote' ? 'undo' : 'yes');
      })),
      act('No', key('no'), () => {
        if (v.busy) return;
        v.answers.set(el.id, { q, height: row.getBoundingClientRect().height });
        v.since = c.all.length;
        memory.askFocus = { worldId: c.worldId, key: back };
        noteStrandLine(c.worldId, 'hidden', sameOneKey(q));
        opts.redraw();
      }),
    );
  }
  row.append(words, acts);
  if (v.busy) for (const b of row.querySelectorAll('button')) b.disabled = true;
  return row;
}
