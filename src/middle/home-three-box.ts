/**
 * A strand of three's filled boxes (Atlas 1.144.0): the kind's own name over the element's, the first lines
 * of its text, its date, and in one press how it belongs to the boxes drawn before it ("Mara is here now,
 * The salt winter involves it"). The press opens the lines as ticks; each writes at once and the list
 * stays open, the focus on the tick. A link nobody may change here is said in words. The ⋯ holds what a
 * five's box holds, and Clear the strand, since a Character or a Location has no page that offers it.
 *
 * The opener's box says, in a small world, who else was in it, each name the way to their page (`buildWho`).
 * A Character's box ends, in a small world, with the others and the press for one more (`home-three-second.ts`).
 *
 * No line of the box says how the story and the Character join: here that is a tie, true only where a link is.
 */

import type { Element } from '../core/types';
import { ELEMENT_ICONS, ELEMENT_TYPE_COLORS } from '../core/constants';
import { escapeText, pressOncePerKey } from '../core/dom-utils';
import { elementHash } from '../core/router';
import { markEscapeOwned } from '../core/escape-mark';
import { hiddenRowWord } from '../core/hidden-mark';
import { mayChange } from '../core/may-change';
import { roleWords, WHO_NAMED, whoWasIn } from '../core/opener-card';
import { editOpening } from '../core/strand-journey';
import {
  nameIn, otherWords, otherWordsLine, threeName, threeNameIn, threeSlot, tieViews, tieWords, type ThreeSlot, type TieView,
} from '../core/strand-ties';
import { typeNameStart } from '../core/type-words';
import { isKnownOf } from '../sync/known-of';
import { clearStrand, STRAND_MOVED_UNSAVED } from '../ui/strand-write';
import { openCreateDoor } from '../ui/create-element-door';
import { openWebOn } from '../ui/open-web';
import { toastManager } from '../ui/toast-manager';
import { buildSameOne } from './home-same-one';
import { bornOrFounded, buildBoxText, moreMenu, wholeLink } from './home-strand-box';
import { buildBoxDoors, type MenuItem } from './home-strand-room';
import { buildMapQuestion } from './home-map-question';
import { act, quietPanel, redrawAfter, type StrandPanelOptions } from './home-strand-acts';
import { caretKey, closeStart, flightKey, flying, memory, putSecondAway, type StrandContext } from './home-strand-model';
import { askFor, askRow, idsWith, isKeeper, kindOf, linkPromises, mayTie, namesWith, runThree, sayThenRun } from './home-three-acts';
import { tieTicks } from './home-three-card';
import { buildSecondFoot } from './home-three-second';
import { openerOf } from '../core/strand';
import { openFromBox } from './story-caret';

/** How this box belongs to the ones drawn before it: a tie stands on the later of its two boxes. */
function buildTies(slot: ThreeSlot, c: StrandContext, order: readonly ThreeSlot[], opts: StrandPanelOptions): HTMLElement | null {
  const before = order.slice(0, order.indexOf(slot)).filter(s => threeSlot(c.strand, s));
  if (before.length === 0) return null;
  const ids = idsWith(c, slot, threeSlot(c.strand, slot)!.id, before);
  const views = tieViews(slot, ids, kindOf(c, 'narrative'), c.byId);
  const names = namesWith(c, slot, { start: threeName(c.strand, slot, true)!, mid: threeName(c.strand, slot)! });
  const words = views.filter(v => v.now).map(v => tieWords(v.key, slot, names));
  const said = slot === 'location' ? [] : otherWords(ids, c.byId).map(f => otherWordsLine(f, slot, names));
  const mine = views.filter(v => mayTie(v, c));
  const wrap = document.createElement('div');
  wrap.className = 'atlas-home-strand-ties';
  wrap.setAttribute('data-role', 'strand-ties');
  const plain = (text: string): void => {
    const p = document.createElement('p');
    p.className = 'atlas-home-strand-ties-words';
    p.setAttribute('data-role', 'strand-ties-words');
    p.textContent = text;
    wrap.appendChild(p);
  };
  if (mine.length === 0) {
    if (words.length + said.length === 0) return null;
    plain([...words, ...said].join(', '));
    return wrap;
  }
  if (said.length > 0) plain(said.join(', '));
  // Nothing is typed here, so Home redraws as it likes: the list and the focus come back by their keys.
  const open = memory.tiesOpen?.worldId === c.worldId && memory.tiesOpen.slot === slot;
  const press = document.createElement('button');
  press.type = 'button';
  press.className = 'atlas-home-strand-act atlas-home-strand-ties-press';
  press.setAttribute('data-act', 'ties');
  press.setAttribute('data-strand-key', `ties:${slot}`);
  press.setAttribute('aria-expanded', String(open));
  const text = document.createElement('span');
  text.textContent = words.length > 0 ? words.join(', ') : `How does ${names[slot]!.mid} belong?`;
  press.appendChild(text);
  press.insertAdjacentHTML('beforeend', `<span class="material-symbols-outlined" aria-hidden="true">${open ? 'expand_less' : 'expand_more'}</span>`);
  const toggle = (to: boolean): void => {
    memory.said = null;
    memory.ask = null;
    memory.tiesOpen = to ? { worldId: c.worldId, slot } : null;
    memory.askFocus = { worldId: c.worldId, key: `ties:${slot}` };
    opts.redraw();
  };
  press.addEventListener('click', () => toggle(!open));
  wrap.appendChild(press);
  if (!open) return wrap;
  const list = document.createElement('div');
  list.className = 'atlas-home-strand-ties-list';
  list.setAttribute('data-role', 'strand-ties-list');
  const change = (v: TieView, on: boolean): void => {
    const changes = [{ view: v, set: on }];
    const key = `tie:${slot}:${v.key}`;
    sayThenRun({
      slot, where: 'tie', lines: linkPromises(changes, names, c), press: 'Change', back: key,
      go: (now, nowOpts) => void runThree({ changes, next: null }, { slot, card: false, names, then: key, back: key }, now, nowOpts),
    }, c, opts);
  };
  list.append(...tieTicks(slot, mine, v => v.now, v => `tie:${slot}:${v.key}`, names, change).groups);
  const ask = askFor(slot, 'tie', c);
  if (ask) {
    for (const t of list.querySelectorAll<HTMLInputElement>('input')) t.disabled = true;
    press.disabled = true;
    list.appendChild(askRow(ask, c, opts));
  }
  wrap.appendChild(list);
  wrap.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || ask || e.defaultPrevented) return;
    e.preventDefault();
    markEscapeOwned(e);
    toggle(false);
  });
  return wrap;
}

/** A Character's name inside a sentence: a link, so a long one breaks with the words around it. */
function personLink(el: Element, worldId: string, start: boolean): HTMLElement {
  const a = document.createElement('a');
  a.href = elementHash(worldId, el.id);
  a.className = 'atlas-home-strand-person';
  a.setAttribute('data-strand-key', `who:open:${el.id}`);
  a.textContent = nameIn(el, start);
  // The press for the rest brings the focus here: its Enter, still held, opens nobody.
  a.addEventListener('keydown', e => { if (e.key === 'Enter' && e.repeat) e.preventDefault(); });
  return a;
}

/**
 * Who was in the opener beside the strand's Character, read from the world: "With Bram Tolley and Ilse Marrow",
 * and whoever the story has another word for in that word. A line of its own, since each name is a press.
 */
function buildWho(opener: Element, c: StrandContext, opts: StrandPanelOptions): HTMLElement | null {
  const people = whoWasIn(opener, c.strand.character?.id ?? null, c.all, c.entry, c.kept, memory.whoAsked.has(opener.id));
  if (!people || people.length === 0) return null;
  const { worldId } = c;
  const shown = memory.whoNamed === worldId ? people : people.slice(0, WHO_NAMED);
  const rest = people.length - shown.length;
  const line = document.createElement('p');
  line.className = 'atlas-home-strand-who';
  line.setAttribute('data-role', 'strand-box-who');
  const plain = shown.filter(w => w.roles.length === 0);
  shown.forEach((w, i) => {
    // The first one starts the line, unless a word stands before it.
    const name = personLink(w.el, worldId, w.roles.length > 0);
    if (w.roles.length === 0) line.append(i === 0 ? 'With ' : rest === 0 && i === plain.length - 1 ? ' and ' : ', ', name);
    else line.append(...(i === 0 ? [] : [' \u00b7 ']), name, ` ${roleWords(w.roles, 'narrative')}`);
    const hidden = hiddenRowWord(w.el, c.entry?.state);
    if (hidden) name.insertAdjacentHTML('afterend', ` ${hidden}`);
  });
  if (rest > 0) line.append(' ', act(`+${rest} more`, 'who:more', () => {
    memory.whoNamed = worldId;
    memory.askFocus = { worldId, key: `who:open:${people[WHO_NAMED].el.id}` };
    opts.redraw();
  }, 'atlas-btn-link atlas-home-strand-quiet'));
  return line;
}

/** Clear the strand, from its promise's second press. */
async function clearIt(slot: ThreeSlot, c: StrandContext, opts: StrandPanelOptions): Promise<void> {
  if (flying(c.worldId)) return;
  const key = flightKey(c.worldId, slot);
  memory.inFlight.add(key);
  quietPanel();
  const redraw = redrawAfter(opts.redraw);
  let out: Awaited<ReturnType<typeof clearStrand>>;
  try {
    out = await clearStrand(c.worldId, c.mark);
  } finally {
    memory.inFlight.delete(key);
  }
  memory.said = out === 'refused' ? { worldId: c.worldId, text: STRAND_MOVED_UNSAVED } : null;
  if (out === 'wrote') { memory.skips.delete(c.worldId); memory.forced = null; memory.tiesOpen = null; closeStart(c.worldId); }
  memory.askFocus = { worldId: c.worldId, key: out === 'wrote' ? `next:${slot}` : `box:${slot}` };
  redraw();
}

/** A filled slot's box, `order` the slots as drawn. */
export function buildThreeBox(slot: ThreeSlot, c: StrandContext, order: readonly ThreeSlot[], opts: StrandPanelOptions): HTMLElement {
  const filled = threeSlot(c.strand, slot)!;
  const type = filled.type;
  const el = c.byId.get(filled.id);
  const box = document.createElement('div');
  box.className = `atlas-home-strand-box is-filled${order[0] === slot ? ' is-story' : ''}`;
  box.setAttribute('data-box', type);
  box.style.setProperty('--type-color', ELEMENT_TYPE_COLORS[type]);
  const head = document.createElement('div');
  head.className = 'atlas-home-strand-box-head';
  head.innerHTML = `<span class="material-symbols-outlined" aria-hidden="true">${escapeText(ELEMENT_ICONS[type] ?? 'category')}</span><span class="atlas-home-strand-word">${escapeText(typeNameStart(type))}</span>`;
  box.appendChild(head);
  const name = document.createElement('button');
  name.type = 'button';
  name.className = 'atlas-btn-link atlas-home-strand-name';
  name.setAttribute('data-strand-key', `${type}:open`);
  name.setAttribute('role', 'link');
  name.textContent = threeName(c.strand, slot, true);
  name.title = `Open ${threeNameIn(c.strand, slot)}`;
  // A press beside it brings the focus here: its Enter, still held, doesn't open the page.
  pressOncePerKey(name);
  name.addEventListener('click', () => { if (el) openFromBox(el, c.worldId); });
  const nameRow = document.createElement('div');
  nameRow.className = 'atlas-home-strand-box-name';
  nameRow.appendChild(name);
  const hidden = el ? hiddenRowWord(el, c.entry?.state) : '';
  if (hidden) nameRow.insertAdjacentHTML('beforeend', hidden);
  box.appendChild(nameRow);
  const p = (cls: string, text: string | null, role?: string): void => {
    if (!text) return;
    const x = document.createElement('p');
    x.className = cls;
    if (role) x.setAttribute('data-role', role);
    x.textContent = text;
    box.appendChild(x);
  };
  const text = buildBoxText(el, c.worldId);
  if (text) box.appendChild(text);
  const same = text && el ? buildSameOne(el, c, opts, `box:${slot}`) : null;
  if (same) box.appendChild(same);
  p('atlas-home-strand-box-date', el ? bornOrFounded(el, c) : null, 'strand-box-date');
  const ties = buildTies(slot, c, order, opts);
  if (ties) box.appendChild(ties);
  const was = slot === 'opener' && el ? buildWho(el, c, opts) : null;
  if (was) box.appendChild(was);
  const foot = slot === 'character' ? buildSecondFoot(c, opts) : null;
  if (foot) box.appendChild(foot);
  const clearing = askFor(slot, 'clear', c);
  if (clearing) { box.appendChild(askRow(clearing, c, opts)); return box; }
  const items: MenuItem[] = [];
  if (el && !isKnownOf(el) && mayChange(c.entry, el)) {
    items.push({ label: 'Edit here', key: `${type}:edit`, run: () => {
      memory.said = null;
      const { values, raw } = editOpening(el);
      putSecondAway(c.worldId);
      memory.editing = { worldId: c.worldId, slot: type, id: el.id, opened: values, raw };
      memory.askFocus = { worldId: c.worldId, key: `edit:${type}:name` };
      opts.redraw();
    } });
  }
  if (el) items.push(...buildBoxDoors(type, el, c, opts.redraw));
  if (isKeeper(c)) {
    items.push({ label: `Use another ${slot === 'opener' ? 'story or Event' : typeNameStart(type)}`, key: `${type}:another`, run: () => {
      memory.said = null;
      memory.ask = null;
      putSecondAway(c.worldId);
      memory.another = { worldId: c.worldId, slot, id: filled.id };
      memory.askFocus = { worldId: c.worldId, key: caretKey(slot) };
      opts.redraw();
    } }, { label: 'Put nothing first', key: `${type}:clear`, run: () => { putSecondAway(c.worldId); sayThenRun({
      slot, where: 'clear', press: 'Put nothing first', back: `${type}:more`,
      lines: ['Nothing will stand first in your world. Everything you wrote stays, with its links.'],
      go: (now, nowOpts) => void clearIt(slot, now, nowOpts),
    }, c, opts); } });
  }
  if (items.length > 0) nameRow.appendChild(moreMenu(type, `More for ${threeNameIn(c.strand, slot)}`, items));
  return box;
}

/** All three filled: what that means, another element, and the world's picture and Web. */
export function buildThreeWhole(c: StrandContext, opts: StrandPanelOptions, mayAdd: boolean): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'atlas-home-strand-whole is-three';
  wrap.setAttribute('data-role', 'strand-whole');
  wrap.tabIndex = -1;
  const where = buildMapQuestion(c, opts);
  if (where) wrap.appendChild(where);
  const p = document.createElement('p');
  p.textContent = 'Your world has its first three. Everything else grows from here.';
  wrap.appendChild(p);
  if (mayAdd) wrap.appendChild(act('Add another element', 'whole:add', () => openCreateDoor(toastManager), 'atlas-btn-primary'));
  const see = document.createElement('p');
  see.append(
    document.createTextNode("See them in your world's "),
    wholeLink('picture', 'strand-whole-picture', () => opts.showPicture?.()),
    document.createTextNode(', or on '),
    wholeLink('the Web', 'strand-whole-web', () => openWebOn(c.worldId, openerOf(c.strand)!.id)),
    document.createTextNode(', which draws these links among everything else you make.'),
  );
  wrap.appendChild(see);
  return wrap;
}
