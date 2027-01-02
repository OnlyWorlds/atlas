/**
 * Two people linked from Home's picture (1.179.0): between two Characters there is no field to write, only a word of a
 * person's own, so their + asks for it. "Rose is Ida Marl's [ sister ]" stands over the squares, where a promise does,
 * and nothing is written until a word is. The line itself is `tie-line-parts.ts`, its rules `core/tie-line.ts`, its
 * write `ui/tie-write.ts`, as on a Character's own page.
 *
 *   Enter writes. So does leaving the line, by a press elsewhere, the Tab key or another page: whoever typed has said
 *   it, and the "just now" line has its Undo. Left empty it goes, and Escape lets the word go.
 *   While it stands it carries `data-grid-open`, so no redraw takes the box from under the hand.
 *   A word that is refused stays in the box with the reason; refused after the line was left, it is said where the
 *   person is then.
 */
import { onLeaveWorld } from '../core/leave-flush';
import { markEscapeOwned } from '../core/escape-mark';
import { getState } from '../core/state';
import { nameIn } from '../core/strand-ties';
import { wordSentence } from '../core/tie-line';
import { tidyWord } from '../core/tie-word';
import type { Element } from '../core/types';
import { noteTie } from '../ui/home-grid-place';
import { keepInSight } from '../ui/in-sight';
import { writeTie } from '../ui/tie-write';
import { toastManager } from '../ui/toast-manager';
import { GRID_OPEN_ATTR, watchLeave } from './home-grid-kinds';
import { buildTieLine } from './tie-line-parts';

/**
 * How the line went: a word written by Enter; `said`, one the world had already, with that as a sentence; let go by
 * Escape or an empty Enter; left by a press elsewhere, which goes on to what it was made on; or left another way.
 */
export type AskEnd = { how: 'wrote' | 'let-go' | 'press' | 'left' } | { how: 'said'; words: string };

const writes = new Set<Promise<unknown>>();
/** The line on Home now, left as by a press elsewhere. */
let leaveOpen: (() => void) | null = null;

onLeaveWorld(async () => {
  leaveOpen?.();
  while (writes.size > 0) await Promise.all([...writes]);
});
// The page put away, a phone's or a tab's: it may not come back, so the word is written then, as on a Character's page.
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') leaveOpen?.(); });

const byId = (id: string): Element | undefined => getState().data.elements.find(e => e.id === id);

/**
 * Ask in `slot` who `from` is to `to`. `ended` runs once, after the line is gone from the page. Returns leaving it, for
 * whoever takes the picture away.
 */
export function askWho(slot: HTMLElement, worldId: string, from: string, to: string, ended: (end: AskEnd) => void): () => void {
  const me = byId(from), other = byId(to);
  if (!me || !other) { ended({ how: 'left' }); return () => {}; }
  let open = true;
  let writing = false;
  /** Left while its word was on the way: what comes back is no more to be shown here. */
  let gone = false;

  const root = document.createElement('div');
  root.className = 'atlas-home-grid-ask';
  root.setAttribute('data-role', 'grid-ask');
  root.setAttribute(GRID_OPEN_ATTR, '');
  const { line, box, full, drawWho, fit } = buildTieLine({
    key: 'grid-ask',
    typed: () => { note.textContent = ''; },
    chose: () => {},
    enter: () => enter(),
  });
  const lead = document.createElement('strong');
  lead.className = 'atlas-tie-me';
  // The space is for whoever hears the line, or copies it.
  lead.textContent = `${nameIn(me, true)} `;
  line.prepend(lead);
  const note = document.createElement('p');
  note.className = 'atlas-home-strand-card-note';
  note.setAttribute('role', 'status');
  drawWho(nameIn(me), [other], other);
  root.append(line, note, full);

  const end = (how: AskEnd): void => {
    if (!open) return;
    open = false;
    if (leaveOpen === leave) leaveOpen = null;
    unwatch();
    letScroll();
    root.remove();
    ended(how);
  };
  const write = (word: string): Promise<Awaited<ReturnType<typeof writeTie>>> => {
    const run = writeTie(worldId, from, to, word).catch(err => {
      console.error('[home-grid-ask] a word between two failed:', err);
      return { result: 'not' as const, words: null };
    }).then(out => { if (out.result === 'wrote') noteTie(worldId, out.made, from); return out; });
    writes.add(run);
    void run.finally(() => writes.delete(run));
    return run;
  };
  const enter = (): void => {
    const word = tidyWord(box.value);
    if (writing) return;
    if (word === '') { end({ how: 'let-go' }); return; }
    writing = true;
    box.readOnly = true;
    void write(word).then(out => {
      writing = false;
      box.readOnly = false;
      if (out.result === 'wrote') { end({ how: 'wrote' }); return; }
      if (out.result === 'there') { if (gone) toastManager.info(out.words); else end({ how: 'said', words: out.words }); return; }
      if (gone) lost(word, out.words); else note.textContent = out.words === null ? 'Not saved' : `Not saved: ${out.words}`;
    });
  };
  const lost = (word: string, why: string | null): void => {
    const [a, b] = [byId(from) ?? me, byId(to) ?? other];
    toastManager.show(why === null ? `Not saved: ${wordSentence(a, b, word)}.` : `Not saved, ${wordSentence(a, b, word)}: ${why}`, 'info', 20000);
  };
  const left = (how: 'press' | 'left'): void => {
    if (!open) return;
    const word = tidyWord(box.value);
    gone = true;
    // One on its way already is not written twice, and says itself how it went.
    if (word !== '' && !writing) void write(word).then(out => {
      if (out.result === 'there') toastManager.info(out.words);
      else if (out.result === 'not') lost(word, out.words);
    });
    end({ how });
  };
  const leave = (): void => left('left');

  // A press on the line's own words is none elsewhere: the caret stays.
  root.addEventListener('mousedown', e => { if (e.target !== box) e.preventDefault(); });
  box.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || e.isComposing || writing) return;
    e.preventDefault();
    markEscapeOwned(e);
    end({ how: 'let-go' });
  });

  slot.replaceChildren(root);
  slot.setAttribute('data-said', 'ask');
  fit();
  const unwatch = watchLeave(root, t => root.contains(t), how => left(how === 'press' ? 'press' : 'left'));
  box.focus({ preventScroll: true });
  const letScroll = keepInSight(root, slot.closest<HTMLElement>('.atlas-world-home'));
  leaveOpen = leave;
  return leave;
}
