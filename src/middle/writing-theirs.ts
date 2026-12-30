/**
 * What the writing room says over the prose of a scene two hands wrote (1.152.1), drawn from its record
 * (`core/scene-record.ts`) and nothing else: the choice between somebody else's text and mine, my own given up for
 * theirs, to be copied until the scene is left, and one quiet line. The room places it and does what is pressed.
 */
import { pressOncePerKey } from '../core/dom-utils';
import { withoutAddresses } from '../core/ow-links';
import type { SceneRecord } from '../core/scene-record';
import { getState } from '../core/state';
import { nameOrUnnamed } from '../core/type-words';

/** Said while the person chooses: what they write goes on, and is not saved. */
export const MEANWHILE = 'Somebody changed this scene meanwhile. Yours is not saved yet.';
const GIVEN = 'You see their text. Yours stands here to be copied, and goes when you leave the scene.';
const GIVEN_BEFORE = 'An earlier text of yours stands here to be copied, and goes when you leave the scene.';
const SHUT = 'This scene can\'t be changed here any more. What you typed in it stands here to be copied.';

export interface NoticeDeps {
  /** One quiet line, gone with the next letter. */
  line: string | null;
  /** Nothing may be written here now: a text that waits is only to be copied. */
  viewOnly: boolean;
  keepTheirs: (e: MouseEvent) => void;
  saveMine: (e: MouseEvent) => void;
  /** Around a change of height: the prose's lines stay where they are. */
  keepLines: (change: () => void) => void;
}

/** Null where there is nothing to say. */
export function sceneNotices(rec: SceneRecord, deps: NoticeDeps): HTMLElement | null {
  const all = document.createElement('div');
  all.className = 'atlas-writing-notices';
  if (deps.line) all.append(paragraph('atlas-writing-notice', deps.line, 'writing-notice'));
  if (deps.viewOnly) {
    const texts = [...rec.given, ...(rec.mine ? [rec.mine.markdown] : [])];
    if (texts.length > 0) all.append(mineBlock(texts, SHUT, deps));
  } else {
    if (rec.theirs) all.append(choiceBlock(rec, deps));
    if (rec.given.length > 0) all.append(mineBlock(rec.given, rec.theirs ? GIVEN_BEFORE : GIVEN, deps));
  }
  return all.hasChildNodes() ? all : null;
}

function paragraph(cls: string, text: string, role?: string): HTMLElement {
  const p = document.createElement('p');
  p.className = cls;
  if (role) p.dataset.role = role;
  p.textContent = text;
  return p;
}

function blockOf(role: string, line: string, presses: readonly HTMLElement[], quote: HTMLElement): HTMLElement {
  const block = document.createElement('div');
  block.className = 'atlas-writing-notice is-choice';
  block.dataset.role = role;
  block.setAttribute('role', 'group');
  block.setAttribute('aria-label', line);
  const acts = document.createElement('div');
  acts.className = 'atlas-writing-notice-acts';
  acts.append(...presses);
  block.append(paragraph('atlas-writing-notice-line', line), acts, quote);
  return block;
}

function choiceBlock(rec: SceneRecord, deps: NoticeDeps): HTMLElement {
  const quote = quoteOf(rec.theirs!.story, 'Their text is empty.');
  return blockOf('writing-theirs', MEANWHILE, [
    unfolds(quote, 'theirs', deps), press('Keep theirs', 'theirs-keep', deps.keepTheirs), press('Save mine', 'theirs-mine', deps.saveMine),
  ], quote);
}

function mineBlock(texts: readonly string[], line: string, deps: NoticeDeps): HTMLElement {
  // Given up more than once: each stands, the last one first.
  const all = [...texts].reverse().join('\n\n* * *\n\n');
  const quote = quoteOf(all, 'Your text is empty.');
  const see = unfolds(quote, 'yours', deps);
  const copy = press('Copy the text', 'mine-copy', () => {
    navigator.clipboard.writeText(all).then(() => { copy.textContent = 'Copied'; }, () => {
      // No clipboard here: the text stands selected, to be copied by hand.
      if (quote.hidden) see.click();
      window.getSelection()?.selectAllChildren(quote);
      copy.textContent = 'Selected, copy it by hand';
    });
  });
  return blockOf('writing-mine', line, [see, copy], quote);
}

/** The press that unfolds a text under it, folded to begin with: a long one would take half a phone. */
function unfolds(quote: HTMLElement, whose: 'theirs' | 'yours', deps: NoticeDeps): HTMLButtonElement {
  quote.id = `atlas-writing-${whose}`;
  quote.hidden = true;
  const see = press(`See ${whose}`, `${whose}-see`, () => {
    deps.keepLines(() => { quote.hidden = !quote.hidden; });
    see.setAttribute('aria-expanded', String(!quote.hidden));
    see.textContent = `${quote.hidden ? 'See' : 'Hide'} ${whose}`;
  });
  see.setAttribute('aria-expanded', 'false');
  see.setAttribute('aria-controls', quote.id);
  return see;
}

/** A text to read and to copy, scrolling in itself; a link in it reads as its words. */
function quoteOf(story: unknown, empty: string): HTMLElement {
  const box = document.createElement('div');
  box.className = 'atlas-writing-notice-text';
  const text = typeof story === 'string' ? withoutAddresses(story, id => nameOrUnnamed(getState().data.elements.find(e => e.id === id) ?? { type: 'element' })) : '';
  box.textContent = text.trim() === '' ? empty : text;
  box.tabIndex = 0;
  return box;
}

function press(label: string, act: string, run: (e: MouseEvent) => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'atlas-btn-ghost';
  b.dataset.action = act;
  b.textContent = label;
  pressOncePerKey(b);
  b.addEventListener('click', run);
  return b;
}
