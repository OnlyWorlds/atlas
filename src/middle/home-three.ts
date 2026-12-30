/**
 * Home's Strand tab for a strand of three (Atlas 1.144.0): a story or something that happened, a Character
 * and a Location, begun with any of them. One wide cell on top and two below; what stands on top is decided
 * when Home opens and kept for that visit, so no press moves a filled box (`topFor`). The one slot asked for
 * is drawn as its card (`home-three-card.ts`), a filled one as its box (`home-three-box.ts`), a skipped one
 * as "Add ...". While the strand is empty, a line under the card names the other two starts, and a small
 * world with no mark is offered what it already holds.
 *
 * A world with no mark, or one Atlas cannot draw, draws the empty three: no strand of five is begun again.
 */

import { mayAdd } from '../core/may-change';
import { strandBegun } from '../core/strand';
import { strandWhole } from '../core/strand-journey';
import {
  askedThree, firstThreeWords, markOfThree, OTHER_STARTS, THREE_SLOTS, threeSlot, type ThreeSlot,
} from '../core/strand-ties';
import { act, holdActs, type StrandPanelOptions } from './home-strand-acts';
import { buildEditCard } from './home-strand-card';
import { buildStrandLine } from './home-strand-room';
import {
  askSlot, dropEditDraftsNotOn, flightKey, flying, forcedSlot, isSkipped, memory, putSecondAway, startWith, topFor, type StrandContext,
} from './home-strand-model';
import { firstIds, heldFirst, isKeeper, runThree } from './home-three-acts';
import { buildThreeCard } from './home-three-card';
import { buildThreeBox, buildThreeWhole } from './home-three-box';
import { buildSecondCard, secondStands } from './home-three-second';

const ADD_WORDS: Record<ThreeSlot, string> = { opener: 'Add a story, or something that happened', character: 'Add a Character', location: 'Add a Location' };

const isThreeSlot = (s: string | null): s is ThreeSlot => s === 'opener' || s === 'character' || s === 'location';

/** The slot asked now: the start chosen while nothing is there, else what the strand still lacks. */
export function askedNow(c: StrandContext): ThreeSlot | null {
  const forced = forcedSlot(c.worldId);
  const start = strandBegun(c.strand) ? null : memory.threeStart.get(c.worldId) ?? null;
  return askedThree(c.strand, s => isSkipped(c.worldId, s), start ?? (isThreeSlot(forced) ? forced : null));
}

/** What a small world with no mark holds already, and the press that makes them the strand: the mark, no link. */
function heldOffer(c: StrandContext, opts: StrandPanelOptions): HTMLElement | null {
  const first = heldFirst(c);
  if (!first) return null;
  const words = firstThreeWords(first);
  const wrap = document.createElement('div');
  wrap.className = 'atlas-home-strand-first';
  wrap.setAttribute('data-role', 'strand-first');
  const p = document.createElement('p');
  p.textContent = words.line;
  wrap.append(p, act(words.press, 'first:make', () => {
    memory.said = null;
    const next = (): Record<string, unknown> => markOfThree(null, {
      opener: first.opener ? { type: first.opener.type as 'narrative' | 'event', id: first.opener.id } : undefined,
      character: first.character?.id ?? null, location: first.location?.id ?? null,
    });
    void runThree({ next, needs: firstIds(first) }, { slot: 'opener', card: false, names: {}, then: 'next:opener', back: 'first:make' }, c, opts);
  }));
  return wrap;
}

/** "Or start with a Character or Location": the other two starts, the name and the text coming along. */
function otherStarts(asked: ThreeSlot, c: StrandContext, opts: StrandPanelOptions): HTMLElement {
  const p = document.createElement('p');
  p.className = 'atlas-home-strand-starts';
  p.setAttribute('data-role', 'strand-starts');
  for (const part of OTHER_STARTS[asked]) {
    if (!('slot' in part)) { p.appendChild(document.createTextNode(part.text)); continue; }
    p.appendChild(act(part.text, `start:${part.slot}`, () => {
      memory.said = null;
      memory.ask = null;
      startWith(c.worldId, asked, part.slot);
      memory.askFocus = { worldId: c.worldId, key: `card:${part.slot}:name` };
      opts.redraw();
    }, 'atlas-btn-link'));
  }
  return p;
}

/** The panel's body for a three, into `section`. */
export function buildThreePanel(section: HTMLElement, c: StrandContext, opts: StrandPanelOptions, level: 2 | 3): void {
  const { worldId } = c;
  const keeper = isKeeper(c);
  const begun = strandBegun(c.strand);
  const top = topFor(c);
  // While the card for another Character stands, the one the strand asks for waits, with what was typed in it.
  // Cleared by another hand or from a page, the strand lets the card go as its own Clear does.
  if (!begun) putSecondAway(worldId);
  const second = secondStands(c);
  const asked = keeper && !second ? askedNow(c) : null;
  // What was open lets go once what it was opened on moved.
  if (memory.ask && (memory.ask.worldId !== worldId || memory.ask.mark !== c.mark)) memory.ask = null;
  const an = memory.another;
  if (an && (an.worldId !== worldId || !keeper || threeSlot(c.strand, an.slot)?.id !== an.id)) memory.another = null;
  const ed = memory.editing;
  if (ed && (ed.worldId !== worldId || c.strand[ed.slot]?.id !== ed.id || !c.byId.get(ed.id))) memory.editing = null;
  for (const slot of ['narrative', 'event', 'character', 'location'] as const) dropEditDraftsNotOn(worldId, slot, c.strand[slot]?.id ?? null);

  if (!begun) {
    const held = heldOffer(c, opts);
    if (held) section.appendChild(held);
  }
  const first = top ?? asked ?? 'opener';
  const order: ThreeSlot[] = [first, ...THREE_SLOTS.filter(s => s !== first)];
  const grid = document.createElement('ol');
  grid.className = 'atlas-home-strand-grid is-three';
  order.forEach((slot, i) => {
    const li = document.createElement('li');
    li.className = `atlas-home-strand-cell ${i === 0 ? 'is-top' : i === 1 ? 'is-left' : 'is-right'}`;
    li.setAttribute('data-slot', slot);
    if (memory.inFlight.has(flightKey(worldId, slot))) li.setAttribute('aria-busy', 'true');
    const filled = threeSlot(c.strand, slot);
    if (filled) {
      const el = c.byId.get(filled.id);
      const line = el ? buildStrandLine(filled.type, el, c, opts.redraw) : null;
      if (line) li.appendChild(line);
      if (memory.another?.slot === slot) li.appendChild(buildThreeCard(slot, c, top, opts, level));
      else if (memory.editing?.slot === filled.type && el) li.appendChild(buildEditCard(filled.type, c, el, opts, level));
      else li.appendChild(buildThreeBox(slot, c, order, opts));
      if (slot === 'character' && second) li.appendChild(buildSecondCard(c, opts, level));
    } else if (slot === asked) li.appendChild(buildThreeCard(slot, c, top, opts, level));
    else if (keeper && begun && isSkipped(worldId, slot)) {
      li.classList.add('is-add');
      li.appendChild(act(ADD_WORDS[slot], `${slot}:add`, () => {
        askSlot(worldId, slot);
        memory.askFocus = { worldId, key: `card:${slot}:name` };
        opts.redraw();
      }, 'atlas-btn-link atlas-home-strand-quiet'));
    } else {
      li.classList.add('is-empty');
      li.setAttribute('aria-hidden', 'true');
    }
    grid.appendChild(li);
  });
  section.appendChild(grid);
  if (!begun && asked) section.appendChild(otherStarts(asked, c, opts));
  const say = document.createElement('p');
  say.className = 'atlas-home-strand-say';
  say.setAttribute('data-role', 'strand-say');
  say.setAttribute('role', 'status');
  say.textContent = memory.said && memory.said.worldId === worldId ? memory.said.text : '';
  section.appendChild(say);
  if (strandWhole(c.strand)) section.appendChild(buildThreeWhole(c, opts, mayAdd(c.entry)));
  if (flying(worldId)) holdActs(section);
}
