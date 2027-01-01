/**
 * A strand of three's Make card (Atlas 1.144.0): the question, Name, how it belongs to what is there (one tick a
 * line, the name in the line as it is typed), the text, the date where the type has one (never on a world's first
 * card), Create, "Or pick one from your world" and "Skip for now".
 *
 *   The opener's is written first (1.169.0): whoever comes with a story has it in their head, and a form that asks them
 *   to sort it before they may write it loses them. So its text stands over its Name, large, with the caret in it, and
 *   nothing else is needed: a Name left empty is the text's first line (`core/name-from-text.ts`), and what is made is
 *   a Narrative, which nobody is asked about; an Event is picked. No key and no reload takes the text away
 *   (`home-story-kept.ts`): Create does, and Clear, which asks first where there is much of it.
 *
 *   The opener's asks, in a small world, who else was in it: a tick for each other Character (`core/opener-card.ts`).
 *   Over its text stand one or two stories or Events the world holds already, by name: a press is the pick its foot has.
 *
 *   A pick writes nothing: the card then shows the picked name, its own lines, "Use <name>" and Cancel, which
 *   gives the card back as it was typed. The same card, opened by a box's Use another, puts another element
 *   in a slot that is filled. A single link that holds something else, an element another takes the place
 *   of and a mark Atlas can't read are said before a second press, all in one promise.
 *
 *   What was typed and ticked lives in memory by world and slot (`ThreeDraft`), so every redraw, a
 *   refusal and a world switch give it back; a tick nobody touched follows the world, a touched one stays.
 */

import type { Element } from '../core/types';
import { ELEMENT_ICONS, ELEMENT_TYPE_COLORS } from '../core/constants';
import { inText } from '../core/bidi';
import { escapeText } from '../core/dom-utils';
import { escapeOwned, markEscapeOwned } from '../core/escape-mark';
import { offerable, storedMark, strandBegun } from '../core/strand';
import { badWhenWords, EMPTY_VALUES, parseWhen, whenOf, type CardValues } from '../core/strand-journey';
import {
  isTicked, markPromises, pickedTitle, STORY_ASK_FROM, STORY_CLEAR, STORY_EMPTY, STORY_NAME_HELP, THREE_TEXT, threeNameIn, threeQuestion, threeSlot, threeType,
  tieChanges, tieGroup, tieLine, tieQuestion, TIE_UNDER, nameIn, type OpenerKind, type ThreeNames, type ThreeSlot, type TieTicks, type TieView,
} from '../core/strand-ties';
import {
  haveOne, HAVE_QUESTION, rolesIn, roleWords, ticksOn, touchLine, touchWho, WHO_QUESTION, whoChanges, whoElse, whoOn, whoShown, whoTicked, type OwnedTicks, type WhoElse, type WhoTick, type WhoTicks,
} from '../core/opener-card';
import { nameFromText } from '../core/name-from-text';
import { nextFor } from '../ui/strand-three-write';
import { act, holdActs, openPickList, type StrandPanelOptions } from './home-strand-acts';
import { field, holdWhileFocused, textInput, valuesIn, whenField } from './home-strand-card';
import {
  caretKey, clearThreeDraft, closeStart, flightKey, flying, giveStoryBack, holdsDraft, holdsStory, keepThreeDraft, memory, skip, threeDraftOf, type StrandContext,
} from './home-strand-model';
import { START_CARD_ID } from './home-three-doors';
import { anyPick, askFor, askRow, cardViews, elementNames, linkPromises, namesWith, promiseRow, runThree, sayThenRun, threePicks } from './home-three-acts';

let groupSeq = 0;

/** A tick or a choice as a row that is all pressable: its words, and the smaller ones under them. */
export function wayRow(input: HTMLInputElement, under?: string): { row: HTMLLabelElement; words: HTMLElement } {
  const row = document.createElement('label');
  row.className = 'atlas-home-strand-way';
  const text = document.createElement('span');
  text.className = 'atlas-home-strand-way-text';
  const words = document.createElement('span');
  words.className = 'atlas-home-strand-way-words';
  text.appendChild(words);
  if (under) {
    const u = document.createElement('span');
    u.className = 'atlas-home-strand-way-under';
    u.textContent = under;
    text.appendChild(u);
  }
  row.append(input, text);
  return { row, words };
}

/** One group of rows under its question. */
export function wayGroup(): { set: HTMLFieldSetElement; legend: HTMLLegendElement } {
  const set = document.createElement('fieldset');
  set.className = 'atlas-home-strand-ways';
  const legend = document.createElement('legend');
  set.appendChild(legend);
  return { set, legend };
}

/** The lines as ticks, by question. `reword` puts a new name into them, the focus unmoved. */
export function tieTicks(
  of: ThreeSlot, views: readonly TieView[], ticked: (v: TieView) => boolean, key: (v: TieView) => string, names: ThreeNames, change: (v: TieView, on: boolean) => void,
): { groups: HTMLElement[]; reword: (n: ThreeNames) => void } {
  const said: Array<(n: ThreeNames) => void> = [];
  const groups: HTMLElement[] = [];
  for (const g of ['do', 'belong'] as const) {
    const mine = views.filter(v => tieGroup(v.key) === g);
    if (mine.length === 0) continue;
    const { set, legend } = wayGroup();
    set.setAttribute('data-ties', g);
    said.push(n => { legend.textContent = tieQuestion(g, n, of); });
    for (const v of mine) {
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = ticked(v);
      box.setAttribute('data-tie', v.key);
      box.setAttribute('data-strand-key', key(v));
      box.addEventListener('change', () => change(v, box.checked));
      const { row, words } = wayRow(box, TIE_UNDER[v.key]);
      said.push(n => { words.textContent = tieLine(v.key, n); });
      set.appendChild(row);
    }
    groups.push(set);
  }
  const reword = (n: ThreeNames): void => { for (const s of said) s(n); };
  reword(names);
  return { groups, reword };
}

/** One or two the world has already, each a press that picks it. It stays while somebody writes, so nothing moves under the hand. */
function haveGroup(els: readonly Element[], pick: (id: string) => void): HTMLElement {
  const group = document.createElement('div');
  group.className = 'atlas-home-strand-have';
  group.setAttribute('role', 'group');
  group.setAttribute('data-role', 'strand-have');
  const p = document.createElement('p');
  p.id = `atlas-strand-have-${++groupSeq}`;
  p.textContent = HAVE_QUESTION;
  group.setAttribute('aria-labelledby', p.id);
  group.append(p, ...els.map(el => act(nameIn(el, true), `card:opener:have-${el.id}`, () => pick(el.id))));
  return group;
}

/** Who else was in the opener, a tick each, and in words whoever its story has another word for. */
function whoGroup(w: WhoElse, kind: OpenerKind, touched: WhoTicks, change: (t: WhoTick, shown: boolean) => void, worldId: string, again: (key: string) => void): HTMLElement {
  const { set, legend } = wayGroup();
  set.setAttribute('data-role', 'strand-who');
  legend.textContent = WHO_QUESTION;
  const shown = whoShown(w, touched, memory.whoAll === worldId);
  for (const t of shown) {
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = whoTicked(t, touched);
    box.setAttribute('data-who', t.el.id);
    box.setAttribute('data-strand-key', `card:opener:who-${t.el.id}`);
    box.addEventListener('change', () => change(t, !box.checked));
    const { row, words } = wayRow(box);
    words.textContent = t.leads ? `${nameIn(t.el, true)} was in it.` : nameIn(t.el, true);
    set.appendChild(row);
  }
  const next = w.ticks.find(t => !shown.includes(t));
  if (next) set.appendChild(act(`+${w.ticks.length - shown.length} more`, 'card:opener:who-more', () => {
    memory.whoAll = worldId;
    again(`card:opener:who-${next.el.id}`);
  }, 'atlas-btn-link atlas-home-strand-quiet'));
  for (const s of w.said) {
    const p = document.createElement('p');
    p.className = 'atlas-home-strand-way-help';
    p.textContent = `${nameIn(s.el, true)} ${roleWords(s.roles, kind)}.`;
    set.appendChild(p);
  }
  return set;
}

/** The story's text is as tall as what is in it, between the heights its style sets. A browser whose style can't do it is helped. */
function fitText(text: HTMLTextAreaElement): void {
  if (typeof CSS !== 'undefined' && CSS.supports?.('field-sizing', 'content')) return;
  // The page is shorter for a moment, and must not scroll for that.
  const home = text.closest<HTMLElement>('.atlas-world-home');
  const at = home?.scrollTop ?? 0;
  text.style.height = 'auto';
  if (text.scrollHeight > 0) text.style.height = `${text.scrollHeight + text.offsetHeight - text.clientHeight}px`;
  if (home) home.scrollTop = at;
}

/** The card for `slot`: `another` when it holds an element already. */
export function buildThreeCard(slot: ThreeSlot, c: StrandContext, top: ThreeSlot | null, opts: StrandPanelOptions, level: 2 | 3 | 4): HTMLElement {
  const worldId = c.worldId;
  const held = threeSlot(c.strand, slot);
  /** The opener's card: a story to be written. */
  const story = slot === 'opener';
  if (story) giveStoryBack(worldId);
  const draft = threeDraftOf(worldId, slot);
  // A picked element that is gone, or no longer one to pick, gives the card back; the choice is kept with the
  // draft, so a sync round that brings it back loses nothing.
  const pickedEl = draft.pick ? c.byId.get(draft.pick) : undefined;
  const fits = (e: Element): boolean => (story ? offerable(e, 'narrative') || offerable(e, 'event') : offerable(e, slot));
  const picked = pickedEl && fits(pickedEl) && !c.kept(pickedEl.id) && pickedEl.id !== held?.id ? pickedEl : null;
  // What is written here is a story, in place of an Event too; an Event comes from the world.
  const kind: OpenerKind = picked?.type === 'event' ? 'event' : 'narrative';
  const type = threeType(slot, kind);
  /** The very first card of an empty strand, under the doors. */
  const first = !held && !strandBegun(c.strand);
  // Nobody begins a world with a date: every later card and the element's page ask for it. One typed before the strand
  // was cleared is shown here all the same.
  // Nor does a card ask when a Location was founded: a shoe repair was never founded. Its page asks it.
  const dated = !!whenOf(type) && ((!first && type !== 'location') || draft.values.when !== '');

  const form = document.createElement('form');
  form.className = 'atlas-home-strand-card is-make is-three';
  form.noValidate = true;
  if (first) form.id = START_CARD_ID;
  form.setAttribute('data-role', 'strand-card');
  form.setAttribute('data-mode', 'make');
  form.setAttribute('data-card-slot', slot);
  form.setAttribute('data-kind', type);
  form.style.setProperty('--type-color', ELEMENT_TYPE_COLORS[type]);
  const h = document.createElement(`h${level}`);
  h.className = 'atlas-home-strand-card-title';
  h.id = `atlas-strand-title-${++groupSeq}`;
  h.innerHTML = `<span class="material-symbols-outlined" aria-hidden="true">${escapeText(ELEMENT_ICONS[type] ?? 'category')}</span><span></span>`;
  h.querySelector('span:last-child')!.textContent = held
    ? `Use another ${slot === 'opener' ? 'story or Event' : slot === 'character' ? 'Character' : 'Location'} in place of ${threeNameIn(c.strand, slot)}.`
    : picked ? pickedTitle(type) : threeQuestion(slot, c.strand, top);
  form.appendChild(h);
  const letGo = holdWhileFocused(form, worldId);
  // A press here redraws the card and moves the focus, often onto what submits it: an Enter still held is no press of that.
  form.addEventListener('keydown', e => { if (e.key === 'Enter' && e.repeat && !(e.target instanceof HTMLTextAreaElement)) e.preventDefault(); });
  /** The card drawn again with the focus on `key`, its own hold let go first. */
  const again = (key: string): void => {
    letGo();
    memory.askFocus = { worldId, key };
    opts.redraw();
  };

  /** What one with these values is called: the Name as typed, else a story's first line. '' for neither. */
  const calledBy = (v: CardValues): string => v.name.trim() || (story ? nameFromText(v.text) : '');
  const own = (): { start: string; mid: string } | null => {
    if (picked) return elementNames(picked);
    const typed = calledBy(threeDraftOf(worldId, slot).values);
    return typed ? { start: typed, mid: typed } : null;
  };
  // Who founded a Location is asked where somebody goes to change how it belongs, and on its page: here it read as a
  // claim about it. A picked one that has its founder says so.
  const views = cardViews(c, slot, picked?.id ?? null, kind).filter(v => v.key !== 'founded' || v.now);
  // The ticks of this side of the card, the card's own or the pick's: read anew at each press.
  const mine = (): { ticks: OwnedTicks; who: WhoTicks } => {
    const d = threeDraftOf(worldId, slot);
    return picked ? { ticks: d.pickTicks, who: d.pickWho } : { ticks: d.ticks, who: d.who };
  };
  const keepMine = (t: ReturnType<typeof mine>): void => keepThreeDraft(worldId, slot, picked ? { pickTicks: t.ticks, pickWho: t.who } : t);
  const touched = (): TieTicks => ticksOn(views, slot, mine().ticks, mine().who);
  const me = slot === 'opener' ? c.byId.get(c.strand.character?.id ?? '') : undefined;
  /** Another leads the picked story: whether this press puts them out of that place changes what is asked of them. */
  const otherLeads = !!picked && !!me && c.all.some(e => e.type === 'character' && e.id !== me.id && rolesIn(picked, e.id).includes('protagonist'));
  const ties = tieTicks(slot, views, v => isTicked(v, touched()), v => `card:${slot}:tie-${v.key}`, namesWith(c, slot, own()), (v, on) => {
    keepMine(touchLine(v, on, views, slot, mine().ticks, mine().who));
    if (v.key === 'lead' && otherLeads) again(`card:${slot}:tie-lead`);
  });
  const whoTouched = (): WhoTicks => whoOn(mine().ticks, mine().who);
  const lead = views.find(v => v.key === 'lead');
  const who = slot !== 'opener' ? null : whoElse({
    me, picked, kind, all: c.all, entry: c.entry, kept: c.kept,
    stays: Object.keys(whoTouched()).some(id => id !== me?.id), leadGoes: !!lead && !lead.now && isTicked(lead, touched()),
  });
  // What they did in it, then who else was: both of people, before how a Location belongs.
  const groups = [...ties.groups];
  if (who) {
    const after = groups.findIndex(g => g.getAttribute('data-ties') === 'do') + 1;
    groups.splice(after, 0, whoGroup(who, kind, whoTouched(), (t, shown) => keepMine(touchWho(t.el.id, shown, t.start, mine().ticks, mine().who)), worldId, again));
  }

  const note = document.createElement('p');
  note.className = 'atlas-home-strand-card-note';
  note.setAttribute('role', 'status');
  note.setAttribute('data-role', 'strand-card-note');
  const ask = askFor(slot, 'card', c);
  const acts = document.createElement('div');
  acts.className = 'atlas-home-strand-card-acts';

  /** Create or Use: the promise where something would be replaced, else the write. */
  const press = (values: ReturnType<typeof valuesIn> | null): void => {
    const names = namesWith(c, slot, own());
    const changes = [...tieChanges(views, touched()), ...whoChanges(who, whoTouched())];
    const whoNames = who && new Map(who.ticks.map(t => [t.el.id, { start: nameIn(t.el, true), mid: nameIn(t.el) }]));
    const word = picked ? `Use ${inText(own()!.mid)}` : 'Create';
    const back = picked ? `card:${slot}:use` : caretKey(slot);
    const lines = [
      ...markPromises(storedMark(c.meta), c.strand, slot, { name: inText(own()!.start), type, id: picked?.id }, c.byId, false, c.whole),
      ...linkPromises(changes, names, c),
    ];
    letGo();
    sayThenRun({
      slot, where: 'card', lines, press: word, back,
      go: (now, nowOpts) => void runThree(
        { make: picked ? undefined : { type, values: values! }, pick: picked?.id, changes, next: nextFor(slot, type) },
        { slot, card: true, names, who: whoNames ?? undefined, then: held ? `${type}:open` : `next:${slot}`, back }, now, nowOpts,
      ),
    }, c, opts);
  };

  if (picked) {
    const p = document.createElement('p');
    p.className = 'atlas-home-strand-picked';
    p.setAttribute('data-role', 'strand-picked');
    p.textContent = own()!.start;
    form.append(p, ...groups, note);
    if (ask) form.appendChild(askRow(ask, c, opts));
    else {
      const use = document.createElement('button');
      use.type = 'submit';
      use.className = 'atlas-btn-primary atlas-home-strand-act';
      use.setAttribute('data-act', 'use');
      use.setAttribute('data-strand-key', `card:${slot}:use`);
      use.textContent = `Use ${inText(own()!.mid)}`;
      acts.append(use, act('Cancel', `card:${slot}:unpick`, () => {
        keepThreeDraft(worldId, slot, { pick: null, pickTicks: {}, pickWho: {} });
        again(caretKey(slot));
      }));
      form.appendChild(acts);
    }
    form.addEventListener('submit', e => {
      e.preventDefault();
      if (flying(worldId) || ask) return;
      press(null);
    });
    form.addEventListener('keydown', e => {
      if (e.key !== 'Escape' || escapeOwned(e) || ask) return;
      e.preventDefault();
      markEscapeOwned(e);
      keepThreeDraft(worldId, slot, { pick: null, pickTicks: {}, pickWho: {} });
      again(caretKey(slot));
    });
    if (flying(worldId) || ask) holdCard(form, !!ask);
    return form;
  }

  const text = document.createElement('textarea');
  text.className = `atlas-input atlas-home-strand-text${story ? ' atlas-home-strand-story' : ''}`;
  text.rows = story ? 7 : 3;
  text.value = draft.values.text;
  text.setAttribute('data-field', 'text');
  text.setAttribute('data-strand-key', `card:${slot}:text`);
  const remember = (): void => keepThreeDraft(worldId, slot, { values: valuesIn(form, threeDraftOf(worldId, slot).values) });
  const name = textInput(`card:${slot}:name`, 'name', draft.values.name);
  name.addEventListener('input', () => { remember(); ties.reword(namesWith(c, slot, own())); });
  const pickIt = (id: string): void => {
    keepThreeDraft(worldId, slot, { pick: id, pickTicks: {}, pickWho: {} });
    again(`card:${slot}:use`);
  };
  const has = story ? haveOne([c.strand.narrative?.id, c.strand.event?.id], c.all, c.kept) : [];
  if (has.length > 0) form.appendChild(haveGroup(has, pickIt));
  const nameField = field('Name', name);
  const textField = field(THREE_TEXT[slot], text);
  /** Clear, and what it asks: only on the story's card, whose text no key takes away. */
  let clear: HTMLButtonElement | null = null;
  let clearAsk: HTMLElement | null = null;
  const drawClear = (): void => { if (clear) clear.hidden = text.value === '' || clearAsk !== null; };
  if (story) {
    const help = document.createElement('p');
    help.className = 'atlas-home-strand-way-help';
    help.id = `${name.id}-help`;
    help.textContent = STORY_NAME_HELP;
    nameField.appendChild(help);
    name.setAttribute('aria-describedby', help.id);
    const readName = (): void => { name.placeholder = nameFromText(text.value); };
    readName();
    text.addEventListener('input', () => {
      remember();
      readName();
      ties.reword(namesWith(c, slot, own()));
      // Somebody who writes on has answered.
      clearAsk?.remove();
      clearAsk = null;
      drawClear();
      fitText(text);
    });
    // Enter is a new line here, so Create has a key of its own.
    text.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || e.isComposing) return;
      e.preventDefault();
      if (!e.repeat) form.requestSubmit();
    });
    // Its height can be read once the card stands on the page, before it is painted.
    queueMicrotask(() => { if (text.isConnected) fitText(text); });
    form.append(textField, nameField, ...groups);
  } else {
    name.required = true;
    name.setAttribute('aria-required', 'true');
    text.addEventListener('input', remember);
    form.append(nameField, ...groups, textField);
  }
  if (dated) form.appendChild(whenField(c, type, `card:${slot}:when`, draft.values.when, remember).wrap);
  form.appendChild(note);
  const pickHost = document.createElement('div');
  pickHost.className = 'atlas-home-strand-card-pick';
  if (ask) form.appendChild(askRow(ask, c, opts));
  else {
    const make = document.createElement('button');
    make.type = 'submit';
    make.className = 'atlas-btn-primary atlas-home-strand-act';
    make.setAttribute('data-act', 'make');
    make.setAttribute('data-strand-key', `card:${slot}:make`);
    make.textContent = 'Create';
    acts.appendChild(make);
    if (memory.pickAtPress.get(flightKey(worldId, slot)) ?? anyPick(slot, c)) {
      const pick = act('Or pick one from your world', `card:${slot}:pick`, () => openPickList(pickHost, threePicks(slot, c), c, pick, pickIt), 'atlas-btn-link');
      acts.appendChild(pick);
    }
    if (held) {
      acts.appendChild(act('Cancel', `card:${slot}:keep`, () => {
        // A story written here waits for the next Use another: Clear is the press that throws it away.
        if (!holdsStory(worldId, slot)) clearThreeDraft(worldId, slot);
        memory.another = null;
        again(`${held.type}:more`);
      }));
    } else if (strandBegun(c.strand)) {
      acts.appendChild(act('Skip for now', `card:${slot}:skip`, () => {
        skip(worldId, slot);
        again(`next:${slot}`);
      }, 'atlas-btn-link atlas-home-strand-quiet'));
    }
    if (story) {
      const clearIt = (): void => { keepThreeDraft(worldId, slot, { values: EMPTY_VALUES }); again(caretKey(slot)); };
      clear = act(STORY_CLEAR.yes, 'card:opener:empty', () => {
        if (text.value.length < STORY_ASK_FROM) { clearIt(); return; }
        clearAsk = promiseRow({
          lines: [STORY_CLEAR.question], press: STORY_CLEAR.yes, no: STORY_CLEAR.no, key: 'card:opener:empty', go: clearIt,
          cancel: () => { clearAsk?.remove(); clearAsk = null; drawClear(); clear?.focus(); },
        });
        clearAsk.setAttribute('role', 'group');
        clearAsk.setAttribute('aria-label', STORY_CLEAR.question);
        acts.after(clearAsk);
        drawClear();
        clearAsk.querySelector<HTMLElement>('[data-act="cancel"]')!.focus();
      }, 'atlas-btn-link atlas-home-strand-quiet');
      drawClear();
      acts.appendChild(clear);
    }
    form.appendChild(acts);
  }
  form.appendChild(pickHost);

  form.addEventListener('submit', e => {
    e.preventDefault();
    if (flying(worldId) || ask) return;
    remember();
    const v = threeDraftOf(worldId, slot).values;
    const called = calledBy(v);
    if (!called) { note.textContent = story ? STORY_EMPTY : 'Type a name first'; (story ? text : name).focus(); return; }
    if (dated && parseWhen(v.when) === 'bad') {
      note.textContent = badWhenWords(type);
      form.querySelector<HTMLInputElement>('[data-field="when"]')?.focus();
      return;
    }
    note.textContent = '';
    press({ ...v, name: called });
  });
  form.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || escapeOwned(e) || ask || e.isComposing) return;
    e.preventDefault();
    markEscapeOwned(e);
    // A page of writing is not a line in a field: the key leaves the field it is in, for the card, where Tab goes on
    // from and a second Escape finds nothing more to do.
    if (holdsStory(worldId, slot)) {
      if (e.target !== text && e.target !== name) return;
      form.tabIndex = -1;
      form.setAttribute('aria-labelledby', h.id);
      form.focus({ preventScroll: true });
      return;
    }
    // A first card that holds nothing closes, and its door has the focus again; one that holds something is emptied.
    const close = first && !holdsDraft(worldId, slot);
    clearThreeDraft(worldId, slot);
    if (close) closeStart(worldId);
    again(close ? `start:${slot}` : caretKey(slot));
  });
  if (flying(worldId) || ask) holdCard(form, !!ask);
  return form;
}

/** The card held: all of it while a write runs; while a promise waits, all but the promise's own two presses. */
function holdCard(form: HTMLElement, asking: boolean): void {
  holdActs(form);
  for (const f of form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('[data-field]')) f.readOnly = true;
  if (asking) for (const b of form.querySelectorAll<HTMLButtonElement>('[data-role="strand-promise"] button')) b.disabled = false;
}
