/**
 * Somebody new in an answer (Atlas 1.183.0, DESIGN_HOME "The second evening"): a small card under it, for a Character
 * alone. A name, who they are to the one the two lines name, where they name one, in the line a Character's page has
 * (`tie-line-parts.ts`), and the answer as the text about them. What is typed stays through a redraw of Home until the
 * card is let go or they are made. Made, the answer has its place; a word between the two that did not land is said.
 */
import { ELEMENT_ICONS, ELEMENT_TYPE_COLORS } from '../core/constants';
import type { Found } from '../core/find-out';
import { escapeOwned, markEscapeOwned } from '../core/escape-mark';
import { nameIn, THREE_TEXT } from '../core/strand-ties';
import { tidyWord } from '../core/tie-word';
import { inText } from '../core/bidi';
import type { Element } from '../core/types';
import { makeSecond } from '../ui/second-person-write';
import { toastManager } from '../ui/toast-manager';
import { field, holdWhileFocused, textInput } from './home-strand-card';
import { buildTieLine } from './tie-line-parts';

/** `from`: the answer its text was last made from; `own`: somebody typed in that text, so a corrected answer no longer goes into it. */
interface Draft { at: string; name: string; word: string; text: string; from: string; own: boolean }
/** The card that stands, by world. */
const drafts = new Map<string, Draft>();

export const beginSomebody = (worldId: string, found: Found): void => { drafts.set(worldId, { at: found.at, name: '', word: '', text: found.text, from: found.text, own: false }); };
export const somebodyBegun = (worldId: string, found: Pick<Found, 'at'>): boolean => drafts.get(worldId)?.at === found.at;
export const letSomebodyGo = (worldId?: string): void => { if (worldId === undefined) drafts.clear(); else drafts.delete(worldId); };

const FOLLOW = 'atlas:answer';
/** The answer over the card was corrected: its text takes it on, unless somebody typed there. */
export const followAnswer = (card: HTMLElement): void => { card.dispatchEvent(new Event(FOLLOW)); };

/** `other`: the one Character the two lines name. `answer`: as it is now. `made` is told which answer went into it; it and `back` draw what comes after. */
export function buildSomebody(worldId: string, other: Element | null, answer: () => string, made: (id: string, answer: string) => void, back: () => void): HTMLElement {
  const d = drafts.get(worldId)!;
  const follow = (): void => { if (!d.own) { d.from = answer(); d.text = d.from; } };
  follow();
  const form = document.createElement('form');
  form.className = 'atlas-home-strand-card atlas-find-new';
  form.noValidate = true;
  form.dataset.role = 'find-out-new';
  form.style.setProperty('--type-color', ELEMENT_TYPE_COLORS.character);
  const h = document.createElement('h2');
  h.className = 'atlas-home-strand-card-title';
  const sign = document.createElement('span');
  sign.className = 'material-symbols-outlined';
  sign.setAttribute('aria-hidden', 'true');
  sign.textContent = ELEMENT_ICONS.character;
  const title = document.createElement('span');
  title.textContent = 'Somebody new';
  h.append(sign, title);
  const letGo = holdWhileFocused(form, worldId);
  const note = document.createElement('p');
  note.className = 'atlas-home-strand-card-note';
  note.setAttribute('role', 'status');

  const name = textInput('find-new:name', 'name', d.name);
  name.setAttribute('data-find-key', 'new-name');
  name.required = true;
  const text = document.createElement('textarea');
  text.className = 'atlas-input atlas-home-strand-text';
  text.rows = 3;
  text.value = d.text;
  text.setAttribute('data-field', 'text');
  text.addEventListener('input', () => { d.text = text.value; d.own = true; });
  form.addEventListener(FOLLOW, () => { follow(); text.value = d.text; });
  const tie = other ? buildTieLine({ key: 'find-new', typed: w => { d.word = w; note.textContent = ''; }, chose: () => {}, enter: () => submit() }) : null;
  const paint = (): void => { if (tie && other) tie.drawWho(d.name.trim() ? inText(d.name.trim()) : 'the new Character', [other], other); };
  if (tie) { tie.box.value = d.word; queueMicrotask(tie.fit); }
  paint();
  name.addEventListener('input', () => { d.name = name.value; note.textContent = ''; paint(); });

  const go = document.createElement('button');
  go.type = 'submit';
  go.className = 'atlas-btn-primary atlas-home-strand-act';
  go.textContent = 'Create';
  const no = document.createElement('button');
  no.type = 'button';
  no.className = 'atlas-btn-ghost atlas-home-strand-act';
  no.textContent = 'Cancel';
  const acts = document.createElement('div');
  acts.className = 'atlas-home-strand-card-acts';
  acts.append(go, no);
  form.append(h, field('Name', name), ...(tie ? [tie.line, tie.full] : []), field(THREE_TEXT.character, text), note, acts);

  let busy = false;
  const close = (): void => { if (busy) return; letSomebodyGo(worldId); letGo(); back(); };
  no.addEventListener('click', close);
  form.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || e.isComposing || escapeOwned(e)) return;
    e.preventDefault();
    markEscapeOwned(e);
    close();
  });
  function submit(): void {
    if (busy) return;
    const called = d.name.trim();
    if (!called) { note.textContent = 'Type a name first'; name.focus(); return; }
    const word = other ? tidyWord(d.word) : '';
    follow();
    text.value = d.text;
    busy = true;
    for (const c of [go, no]) c.disabled = true;
    for (const c of [name, text, ...(tie ? [tie.box] : [])]) c.readOnly = true;
    void makeSecond({ worldId, name: called, text: d.text, other: other?.id ?? '', word }).catch(err => {
      console.error('[home] somebody new from an answer failed:', err);
      return { result: 'not' as const, words: null };
    }).then(out => {
      busy = false;
      if (out.result === 'wrote' || out.result === 'half') {
        letSomebodyGo(worldId);
        if (out.result === 'half') toastManager.show(`${inText(called)} is in your world. Who they are to ${other ? nameIn(other) : 'the other'} is not saved${out.words ? `: ${out.words}` : '.'}`, 'info', 20_000);
        letGo();
        made(out.id, d.from);
        return;
      }
      for (const c of [go, no]) c.disabled = false;
      for (const c of [name, text, ...(tie ? [tie.box] : [])]) c.readOnly = false;
      note.textContent = out.result === 'not' && out.words ? `Not saved: ${out.words}` : 'Not saved';
    });
  }
  form.addEventListener('submit', e => { e.preventDefault(); submit(); });
  return form;
}
