/**
 * Another Character from Home (Atlas 1.151.0). Whoever begins a world with a Character often has the next one in mind
 * already, while the strand asks for a story and a Location: at the foot of the Character's box in a strand of
 * three, in a small world (`othersOf`), stand the other Characters, a line each (`core/second-person.ts`), and a
 * press that opens a card for one more, right under the box.
 *
 *   Under a line stand the first words of what is written about them (1.172.0), a press to their page.
 *   The card asks a name, who they are to the box's Character or another one here (`tie-line-parts.ts`, the same line
 *   as on a Character's page), whether they were in the strand's story or Event too (1.155.0) and a text. While it stands the card the strand asks for is put away, with what was
 *   typed in it. Nothing here reads or writes the strand's mark.
 *   What was typed is kept by world (`SecondDraft`) through Cancel, Escape, a redraw, another room and another world,
 *   until it is made. Made with its word not saved, the card stays for the word alone (`ui/second-person-write.ts`).
 *   With Home left meanwhile, what did not land is said where the person is now.
 */
import type { Element } from '../core/types';
import { ELEMENT_ICONS, ELEMENT_TYPE_COLORS } from '../core/constants';
import { inText } from '../core/bidi';
import { escapeText, pressOncePerKey } from '../core/dom-utils';
import { openElementTarget } from '../core/element-room';
import { escapeOwned, markEscapeOwned } from '../core/escape-mark';
import { excerpt } from '../core/excerpt';
import { hiddenRowWord } from '../core/hidden-mark';
import { mayAdd, mayChange } from '../core/may-change';
import { elementHash } from '../core/router';
import { lineWhole, peopleLines, PEOPLE_SHOWN, type LinePiece } from '../core/second-person';
import { getState } from '../core/state';
import { nameIn, THREE_TEXT, threeSlot } from '../core/strand-ties';
import { othersOf, wordSentence } from '../core/tie-line';
import { tidyWord } from '../core/tie-word';
import { makeSecond, type SecondOutcome } from '../ui/second-person-write';
import { TYPED_KEPT } from '../ui/strand-write';
import { toastManager } from '../ui/toast-manager';
import { act, holdActs, quietPanel, redrawAfter, type StrandPanelOptions } from './home-strand-acts';
import { field, holdWhileFocused, textInput } from './home-strand-card';
import { clearSecond, flightKey, flying, keepSecond, memory, secondOf, strandContext, type SecondDraft, type StrandContext } from './home-strand-model';
import { buildSameOne } from './home-same-one';
import { wordsPress } from './home-strand-box';
import { wayGroup, wayRow } from './home-three-card';
import { buildTieLine } from './tie-line-parts';

/** More than any width shows of one line. */
const SAID_MAX = 200;

const boxed = (c: StrandContext): Element | undefined => c.byId.get(c.strand.character?.id ?? '');
const others = (c: StrandContext): Element[] | null => { const me = boxed(c); return me ? othersOf(me, c.all, c.entry, c.kept) : null; };

/**
 * Whom the line offers: the box's Character, the others, and whoever the word was typed for while they are in the
 * world, though the list has no room for them any more. Never the one who was made; while they are being made, those
 * it offered at the press.
 */
function peopleFor(c: StrandContext, d: SecondDraft): Element[] {
  if (d.asked) return d.asked.flatMap(id => c.byId.get(id) ?? []);
  const me = boxed(c);
  const named = c.byId.get(d.other ?? '');
  return [...new Set([...(me ? [me] : []), ...(others(c) ?? []), ...(named?.type === 'character' ? [named] : [])])].filter(e => e.id !== d.made?.id);
}

/** What the strand has them in, where this person may write it: the card asks whether they were in it too. Made already, the one the press named. */
function storyFor(c: StrandContext, d: SecondDraft): Element | null {
  if (d.made && !d.made.left.story) return null;
  const el = c.byId.get((d.made ? d.inIt : threeSlot(c.strand, 'opener')?.id) ?? '');
  return el && mayChange(c.entry, el) ? el : null;
}

/** Made, and nothing of the rest can be asked any more. */
const allLanded = (c: StrandContext, d: SecondDraft): boolean => !!d.made && !d.made.left.word && !storyFor(c, d);

/** Does the card stand? A world that grew past a small one under it leaves it there while it holds something. */
export function secondStands(c: StrandContext): boolean {
  const d = secondOf(c.worldId);
  if (!d.open || !boxed(c) || !mayAdd(c.entry) || peopleFor(c, d).length === 0 || allLanded(c, d)) return false;
  return others(c) !== null || d.made !== null || `${d.name}${d.text}${d.word}${d.inIt ?? ''}`.trim() !== '';
}

/** The name in a line: the person's page. */
function personPress(p: LinePiece, el: Element, worldId: string): HTMLElement {
  const name = document.createElement('button');
  name.type = 'button';
  name.className = 'atlas-btn-link atlas-home-strand-person';
  name.setAttribute('data-strand-key', `second:open:${p.id}`);
  name.setAttribute('role', 'link');
  name.textContent = p.text;
  // The focus comes here from a card made with Enter: the same Enter, still held, is no press of it.
  pressOncePerKey(name);
  name.addEventListener('click', () => openElementTarget(el, worldId));
  return name;
}

/** A tie's words in a line: the tie's own page, where there is room for what is between the two. A link of its own, so it breaks with the sentence. */
function tiePress(p: LinePiece, worldId: string): HTMLElement {
  const a = document.createElement('a');
  a.href = elementHash(worldId, p.id);
  a.className = 'atlas-home-strand-between';
  a.setAttribute('data-strand-key', `second:tie:${p.id}`);
  a.title = 'Open what is between them';
  a.textContent = p.text;
  return a;
}

function linesFor(c: StrandContext, me: Element, people: readonly Element[]): { lines: ReturnType<typeof peopleLines>; shown: ReturnType<typeof peopleLines> } {
  const lines = peopleLines(me, people as Element[], [...c.byId.values()]);
  return { lines, shown: memory.peopleAll === c.worldId ? lines : lines.slice(0, PEOPLE_SHOWN) };
}

/** The other Characters whose lines, and so whose texts, stand in the Character's box. */
export function peopleStanding(c: StrandContext): Element[] {
  const me = boxed(c);
  const people = others(c);
  return me && people ? linesFor(c, me, people).shown.flatMap(l => c.byId.get(l.id) ?? []) : [];
}

/** The foot of the Character's box: the others, and the press that begins one more; null where there is nothing to show. */
export function buildSecondFoot(c: StrandContext, opts: StrandPanelOptions): HTMLElement | null {
  const me = boxed(c);
  const people = others(c);
  if (!me || !people) return null;
  const { worldId } = c;
  const foot = document.createElement('div');
  foot.className = 'atlas-home-strand-people';
  foot.setAttribute('data-role', 'strand-people');
  const { lines, shown } = linesFor(c, me, people);
  if (shown.length > 0) {
    const list = document.createElement('ul');
    list.setAttribute('aria-label', 'Other Characters');
    list.append(...shown.map(l => {
      const el = c.byId.get(l.id)!;
      const li = document.createElement('li');
      li.title = lineWhole(l);
      const words = document.createElement('span');
      words.append(...l.pieces.map(p => (p.opens === 'person' ? personPress(p, el, worldId) : p.opens === 'tie' ? tiePress(p, worldId) : p.text)));
      const ties = l.pieces.filter(p => p.opens === 'tie').length;
      li.classList.toggle('has-tie', ties > 0);
      li.classList.toggle('has-several', ties > 1);
      li.appendChild(words);
      const hidden = hiddenRowWord(el, c.entry?.state);
      if (hidden) li.insertAdjacentHTML('beforeend', hidden);
      // What was written about them stays in sight once they are made: its first words, one line, cut by the width.
      const said = excerpt(el.description, SAID_MAX);
      if (said) {
        const says = document.createElement('span');
        says.className = 'atlas-home-strand-says';
        says.dir = 'auto';
        says.textContent = said;
        wordsPress(says, () => openElementTarget(el, worldId));
        li.appendChild(says);
        const same = buildSameOne(el, c, opts, `second:open:${el.id}`);
        if (same) li.appendChild(same);
      }
      return li;
    }));
    foot.appendChild(list);
  }
  const more = lines.length - shown.length;
  if (more > 0) foot.appendChild(act(`+${more} more`, 'second:more', () => {
    memory.peopleAll = worldId;
    memory.askFocus = { worldId, key: `second:open:${lines[PEOPLE_SHOWN].id}` };
    opts.redraw();
  }, 'atlas-btn-link atlas-home-strand-quiet'));
  if (!secondStands(c)) {
    const add = act('Add another Character', 'second:begin', () => {
      memory.said = null;
      // The one made is all the world has now: nobody is left they could be anything to.
      if (peopleFor(c, secondOf(worldId)).length === 0 || allLanded(c, secondOf(worldId))) clearSecond(worldId);
      // A word typed and rubbed out again leaves nobody behind: with none there, the line begins at the box's own.
      keepSecond(worldId, { open: true, ...(tidyWord(secondOf(worldId).word) === '' ? { other: null } : {}) });
      memory.askFocus = { worldId, key: madeFocus(secondOf(worldId)) };
      opts.redraw();
      // Under a long box on a phone the focus alone would bring in its first field and leave the rest below.
      document.querySelector('[data-role="strand-card"][data-mode="second"]')?.scrollIntoView?.({ block: 'nearest' });
    });
    // Cancel brings the focus here: its Enter, still held, doesn't open the card again.
    pressOncePerKey(add);
    add.insertAdjacentHTML('afterbegin', '<span class="material-symbols-outlined" aria-hidden="true">add</span>');
    foot.appendChild(add);
  }
  // Nobody else yet, and the card open for the first of them.
  return foot.hasChildNodes() ? foot : null;
}

/** Where the focus begins: the Name, or the first thing that is left of somebody made. */
const madeFocus = (d: SecondDraft): string => (!d.made ? 'second:name' : d.made.left.word ? 'second:word' : 'second:in-it');

/** The card, drawn under the box while it stands (`secondStands`). */
export function buildSecondCard(c: StrandContext, opts: StrandPanelOptions, level: 2 | 3): HTMLElement {
  const { worldId } = c;
  let d = secondOf(worldId);
  if (d.made && c.byId.has(d.made.id)) d = keepSecond(worldId, { made: { ...d.made, seen: true } });
  // It was here and is not any more: nobody is asked who they are, and they can be made again.
  else if (d.made?.seen) d = keepSecond(worldId, { made: null, said: GONE(d.made.name) });
  const { made } = d;
  const madeNow = made ? c.byId.get(made.id) : undefined;
  const people = peopleFor(c, d);
  let other = people.find(e => e.id === d.other) ?? people[0];
  if (d.other !== null && other.id !== d.other && !d.asked) {
    // Whose it was is gone from the world: the word stays, and whose it is now is said.
    d = keepSecond(worldId, { other: d.word.trim() ? other.id : null, ...(d.word.trim() ? { said: `That Character is not in this world any more, so the line now names ${nameIn(other)}.` } : {}) });
  }

  const form = document.createElement('form');
  form.className = 'atlas-home-strand-card is-second';
  form.noValidate = true;
  form.setAttribute('data-role', 'strand-card');
  form.setAttribute('data-mode', 'second');
  form.style.setProperty('--type-color', ELEMENT_TYPE_COLORS.character);
  const h = document.createElement(level === 2 ? 'h2' : 'h3');
  h.className = 'atlas-home-strand-card-title';
  h.innerHTML = `<span class="material-symbols-outlined" aria-hidden="true">${escapeText(ELEMENT_ICONS.character)}</span><span></span>`;
  form.appendChild(h);
  const letGo = holdWhileFocused(form, worldId);

  const note = document.createElement('p');
  note.className = 'atlas-home-strand-card-note';
  note.setAttribute('role', 'status');
  note.setAttribute('data-role', 'strand-card-note');
  note.textContent = d.said;
  const keep = (patch: Parameters<typeof keepSecond>[1]): void => {
    keepSecond(worldId, { ...patch, said: '' });
    note.textContent = '';
  };

  const tie = buildTieLine({
    key: 'second',
    typed: word => keep({ word, other: other.id }),
    chose: id => { keep({ other: id }); other = people.find(e => e.id === id) ?? other; paint(); },
    enter: () => submit(),
  });
  const story = storyFor(c, d);
  const inIt = story && wayGroup();
  if (story && inIt) {
    inIt.set.setAttribute('data-role', 'strand-in-it');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = d.inIt === story.id;
    box.setAttribute('data-strand-key', 'second:in-it');
    box.addEventListener('change', () => keep({ inIt: box.checked ? story.id : null }));
    const { row, words } = wayRow(box);
    words.textContent = `in ${nameIn(story)}`;
    inIt.set.appendChild(row);
  }
  const paint = (): void => {
    const name = made?.name ?? secondOf(worldId).name.trim();
    if (inIt) inIt.legend.textContent = name ? `Was ${inText(name)} in it too?` : 'Were they in it too?';
    tie.drawWho(name ? inText(name) : 'the new Character', people, other);
    h.querySelector('span:last-child')!.textContent = made
      ? `${madeNow ? nameIn(madeNow, true) : inText(made.name)} is in your world. ${made.left.word || !story ? `Who they are to ${nameIn(other)}` : `That they were in ${nameIn(story)}`} is not saved yet.` : 'Create another Character.';
  };
  paint();
  tie.box.value = d.word;
  tie.fit();
  // Where the style can't make the box as tall as its words, it is measured once it stands on the page.
  queueMicrotask(tie.fit);

  const name = textInput('second:name', 'name', d.name);
  // An Enter still held from the press before, whose answer brought the focus here, is no press of its own.
  form.addEventListener('keydown', e => { if (e.key === 'Enter' && e.repeat && !(e.target instanceof HTMLTextAreaElement)) e.preventDefault(); });
  if (made) form.append(...(made.left.word ? [tie.line, tie.full] : []), ...(inIt ? [inIt.set] : []));
  else {
    name.required = true;
    name.setAttribute('aria-required', 'true');
    name.addEventListener('input', () => { keep({ name: name.value }); paint(); });
    const text = document.createElement('textarea');
    text.className = 'atlas-input atlas-home-strand-text';
    text.rows = 3;
    text.value = d.text;
    text.setAttribute('data-field', 'text');
    text.setAttribute('data-strand-key', 'second:text');
    text.addEventListener('input', () => keep({ text: text.value }));
    form.append(field('Name', name), tie.line, tie.full, ...(inIt ? [inIt.set] : []), field(THREE_TEXT.character, text));
  }
  form.appendChild(note);

  const close = (): void => {
    letGo();
    // The one made stays in the world, and with it closed nobody is asked about them again.
    if (secondOf(worldId).made) clearSecond(worldId);
    else keepSecond(worldId, { open: false, said: '' });
    memory.askFocus = { worldId, key: others(c) ? 'second:begin' : 'character:open' };
    opts.redraw();
  };
  const go = document.createElement('button');
  go.type = 'submit';
  go.className = 'atlas-btn-primary atlas-home-strand-act';
  go.setAttribute('data-act', 'second-make');
  go.setAttribute('data-strand-key', 'second:make');
  go.textContent = made ? 'Save' : 'Create';
  const acts = document.createElement('div');
  acts.className = 'atlas-home-strand-card-acts';
  acts.append(go, act(made ? 'Close' : 'Cancel', 'second:cancel', close));
  form.appendChild(acts);

  function submit(): void {
    if (flying(worldId)) return;
    const now = secondOf(worldId);
    const into = story && now.inIt === story.id ? story : null;
    if (now.made && !into && (!now.made.left.word || tidyWord(now.word) === '')) { close(); return; }
    if (!now.made && !now.name.trim()) { note.textContent = 'Type a name first'; name.focus(); return; }
    void run(c, other, people, into, opts);
  }
  form.addEventListener('submit', e => { e.preventDefault(); submit(); });
  form.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || e.isComposing || escapeOwned(e) || flying(worldId)) return;
    e.preventDefault();
    markEscapeOwned(e);
    close();
  });
  if (flying(worldId)) holdActs(form);
  return form;
}

const GONE = (name: string): string => `${inText(name)} is not in this world any more. Create makes a new one.`;

/** Write what the card holds, and say what came of it. */
async function run(c: StrandContext, other: Element, people: readonly Element[], into: Element | null, opts: StrandPanelOptions): Promise<void> {
  const { worldId } = c;
  const d = secondOf(worldId);
  const name = d.made?.name ?? d.name.trim();
  const word = tidyWord(d.word);
  const key = flightKey(worldId, 'character');
  memory.inFlight.add(key);
  memory.said = null;
  keepSecond(worldId, { said: '', asked: people.map(e => e.id) });
  if (!memory.tabs.has(worldId)) memory.tabs.set(worldId, 'strand');
  quietPanel();
  const redraw = redrawAfter(opts.redraw);
  let out: SecondOutcome = { result: 'not', words: null };
  try {
    out = await makeSecond({ worldId, name, text: d.text, other: other.id, word, made: d.made?.id, story: into?.id });
  } catch (err) {
    console.error('[home] another Character failed:', err);
  } finally {
    memory.inFlight.delete(key);
    keepSecond(worldId, { asked: null });
  }
  const here = getState().active?.worldId === worldId;
  if (into && (out.result === 'wrote' || (out.result === 'half' && !out.left.story))) memory.whoAsked.add(into.id);
  if (out.result === 'wrote') {
    clearSecond(worldId);
    const id = out.id;
    const now = here ? strandContext(worldId) : null;
    const at = now ? (others(now) ?? []).findIndex(e => e.id === id) : -1;
    if (at >= PEOPLE_SHOWN) memory.peopleAll = worldId;
    // A world grown past a small one lists nobody: then the panel's line says it.
    if (here && at < 0) memory.said = { worldId, text: `${inText(name)} is in your world now.` };
    if (here) memory.askFocus = { worldId, key: at >= 0 ? `second:open:${id}` : now && boxed(now) ? 'character:open' : 'next:character' };
  } else {
    if (out.result === 'half') keepSecond(worldId, { made: { id: out.id, name, seen: d.made?.seen ?? false, left: out.left }, inIt: out.left.story && into ? into.id : null, ...(out.left.word ? {} : { word: '' }), said: out.words === null ? '' : `Not saved: ${out.words}` });
    else if (out.result === 'gone') keepSecond(worldId, { made: null, said: GONE(name) });
    else keepSecond(worldId, { said: out.words === null ? `Nothing was created. ${TYPED_KEPT}` : `Nothing was created: ${out.words}` });
    if (here) memory.askFocus = { worldId, key: out.result === 'half' ? madeFocus(secondOf(worldId)) : out.result === 'not' && out.words !== null && word !== '' ? 'second:word' : 'second:name' };
  }
  // The box is gone, its Character with it, and so is the card: the focus goes to what the strand asks next.
  const stands = here && out.result !== 'wrote' ? strandContext(worldId) : null;
  if (stands && !secondStands(stands)) memory.askFocus = { worldId, key: 'next:character' };
  redraw();
  if (out.result === 'wrote' || (here && document.querySelector('[data-role="strand-card"][data-mode="second"]'))) return;
  // Home was left, and the card with it: said where the person is now. What was typed waits on the card.
  const left = out.result === 'half' ? out.left : { word: word !== '', story: !!into };
  const sentence = [
    ...(left.word ? [wordSentence({ type: 'character', name } as unknown as Element, other, word)] : []),
    ...(left.story && into ? [`${inText(name)} was in ${nameIn(into)}`] : []),
  ].join('. ');
  if (out.result === 'half') toastManager.show(`${inText(name)} is in the world. Not saved: ${sentence}.`, 'info', 20000);
  else if (out.result === 'gone') toastManager.show(`Not saved: ${sentence}. ${inText(name)} is not in that world any more.`, 'info', 20000);
  else if (out.words !== null) toastManager.show(`${inText(name)} was not created: ${out.words} What you typed is kept.`, 'info', 20000);
}
