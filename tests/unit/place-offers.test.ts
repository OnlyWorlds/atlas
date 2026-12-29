/**
 * Placing people, one at a time (1.129.0): somebody made by hand is offered one Location by name, every
 * time; the Location says who it lists; the × leaves one person without; the stop and its Undo. The store
 * is a small one that writes inside `updateElementWith`, as the offer's press does.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Element, WorldRegistryEntry } from '../../src/core/types';
import { getState, patchSlice } from '../../src/core/state';
import { setActiveStore } from '../../src/core/active-store';
import { guideNoteFocus, noteHand, reportGesture, resetGuideNoteForTests, setGuideHomeSeat } from '../../src/ui/guide-note';
import { placeIn, resetJustNowForTests, undoJustNow } from '../../src/ui/home-grid-place';
import { characterToOffer, locationToOffer, namesToSay, noteEarned } from '../../src/core/guide';
import { placeMemory, rekeyPlaceMemory } from '../../src/core/place-offers';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
let n = 0;
const el = (type: string, name: string, extra: Record<string, unknown> = {}): Element => {
  n++;
  return { id: uuid(n), type, name, created_at: `2026-12-24T10:${String(n).padStart(2, '0')}:00Z`, ...extra } as unknown as Element;
};

const els = () => getState().data.elements;
const set = (next: Element[]) => patchSlice('data', { elements: next } as never);
const store = {
  updateElementWith: async (id: string, mutate: (e: Element) => Partial<Element> | null) => {
    const ex = els().find(e => e.id === id)!;
    const patch = mutate(ex);
    if (patch) held = held.map(e => (e.id === id ? { ...e, ...patch } as Element : e));
    return held.find(e => e.id === id)!;
  },
  listElements: async () => held,
};
let held: Element[] = [];

function world(entry: Partial<WorldRegistryEntry> = {}): void {
  // Every field shown, as somebody chose it: with nothing chosen, a page with little in it asks itself (below, the last).
  patchSlice('registry', { editor_settings: { hide_empty_fields: false }, worlds: [{ id: 'w', name: 'W', where: 'folder', state: 'local-only', ...entry }] } as never);
  patchSlice('active', { worldId: 'w', meta: { name: 'W' } } as never);
  held = [];
  set([]);
  setActiveStore(store as never);
  const slot = document.createElement('div');
  slot.className = 'atlas-guide-slot';
  document.body.appendChild(slot);
}
/** Made elsewhere: the store holds it, nobody's hand here did. */
const arrives = (...e: Element[]) => { held = [...held, ...e]; set(held); };
/** Made by hand: its page opens, then the gesture. */
const make = (type: string, name: string): Element => {
  const e = el(type, name);
  arrives(e);
  window.location.hash = `#/w/w/element/${e.id}`;
  reportGesture({ kind: 'created', id: e.id });
  return e;
};
const note = () => document.querySelector<HTMLElement>('[data-role="guide-note"]');
const line = () => note()?.querySelector('.atlas-guide-note-line')?.textContent ?? null;
const acts = () => [...(note()?.querySelectorAll('[data-note-action]') ?? [])].map(b => b.textContent);
const press = async (verb: string) => {
  note()!.querySelector<HTMLButtonElement>(`[data-note-action="${verb}"]`)!.click();
  await new Promise(r => setTimeout(r, 0));
};
const close = () => note()!.querySelector<HTMLButtonElement>('[data-note-close]')!.click();
const at = (e: Element) => (els().find(x => x.id === e.id) as { location?: unknown }).location;

beforeEach(() => { n = 0; localStorage.clear(); });
afterEach(() => {
  resetGuideNoteForTests();
  resetJustNowForTests();
  setActiveStore(null);
  patchSlice('active', null);
  document.body.innerHTML = '';
  window.location.hash = '';
});

describe('the offer comes every time', () => {
  it('a Location, then four people: each is offered it by name, one press a head, and the Location says who it lists', async () => {
    world();
    const mill = make('location', 'Low Mill');
    const said: (string | null)[] = [];
    for (const name of ['Ada Reed', 'Bram Reed', 'Cole Reed', 'Dora Reed', 'Ewan Reed', 'Faye Reed', 'Gil Reed']) {
      const p = make('character', name);
      expect(line()).toBe(`${name} has no Location yet.`);
      expect(acts()[0]).toBe(`Place ${name} at Low Mill`);
      expect(acts()[1]).toBe('Another Location');
      await press('place');
      expect(at(p)).toBe(mill.id);
      said.push(line());
    }
    expect(said).toEqual([
      'Ada Reed is at Low Mill, and Low Mill lists Ada Reed.',
      'Low Mill lists Ada Reed and Bram Reed.',
      'Low Mill lists Ada Reed, Bram Reed and Cole Reed.',
      'Low Mill lists Ada Reed, Bram Reed, Cole Reed and Dora Reed.',
      // Past four the one just placed is still named, never left in the count.
      'Low Mill lists Ada Reed, Bram Reed, Cole Reed, Ewan Reed and 1 more.',
      'Low Mill lists Ada Reed, Bram Reed, Cole Reed, Faye Reed and 2 more.',
      'Low Mill lists Ada Reed, Bram Reed, Cole Reed, Gil Reed and 3 more.',
    ]);
  });

  it('on a page that never moved (Home), the next offer takes the place of the last person\'s line', async () => {
    world();
    make('location', 'Low Mill');
    window.location.hash = '#/w/w/home';
    for (const name of ['Ada', 'Bram']) {
      const p = el('character', name);
      arrives(p);
      reportGesture({ kind: 'created', id: p.id });
      expect(line()).toBe(`${name} has no Location yet.`);
      if (name === 'Ada') await press('place');
    }
  });

  it('the Location last made or last given, whichever came later', async () => {
    world();
    const church = make('location', 'Church');
    make('location', 'Low Mill');
    const ada = make('character', 'Ada');
    expect(acts()[0]).toBe('Place Ada at Low Mill');
    // Given another by hand on the page: that is where the next one is offered.
    held = held.map(e => (e.id === ada.id ? { ...e, location: church.id } as Element : e));
    set(held);
    reportGesture({ kind: 'location-set', character: ada.id }, { was: null });
    make('character', 'Bram');
    expect(acts()[0]).toBe('Place Bram at Church');
  });

  it('a Location made by hand is offered the newest Character without one, and no other Location', () => {
    world();
    make('character', 'Ada');
    make('character', 'Bram');
    make('location', 'Low Mill');
    expect(line()).toBe('Bram has no Location yet.');
    expect(acts()).toEqual(['Place Bram at Low Mill']);
  });

  it('a contextual make says nothing, and its Location is the next offer', () => {
    world();
    make('location', 'Church');
    const mill = el('location', 'Low Mill');
    arrives(mill);
    noteHand({ kind: 'created', id: mill.id });
    make('character', 'Ada');
    expect(acts()[0]).toBe('Place Ada at Low Mill');
  });

  it('the first Character of a second world still hears of a Location', () => {
    world();
    make('character', 'Ada');
    expect(note()?.dataset.note).toBe('someone');
    expect(acts()).toEqual(['Add a Location']);
    make('character', 'Bram');
    expect(note()).toBeNull();
    held = [];
    set([]);
    make('character', 'Cole');
    expect(note()?.dataset.note).toBe('someone');
  });
});

describe('what earns nothing, each beside its twin', () => {
  it('what arrived without a hand: no line; many Locations and none by hand: no name is better than a wrong one', () => {
    world();
    arrives(el('location', 'Church'), el('location', 'Low Mill'), el('character', 'Zed'));
    expect(note()).toBeNull();
    make('character', 'Ada');
    expect(note()).toBeNull();
    // The twin: one made by hand, and the next one is offered it.
    make('location', 'Harbour');
    make('character', 'Bram');
    expect(acts()[0]).toBe('Place Bram at Harbour');
  });

  it('a world only viewed says and remembers nothing', () => {
    world({ state: 'api-linked', api: { world_id: 'w', api_key: 'ow_r_x', read_only: true } } as never);
    make('location', 'Low Mill');
    make('character', 'Ada');
    expect(note()).toBeNull();
    expect(placeMemory('w').last).toBeUndefined();
  });

  it('a contributor is never offered somebody only others may change; somebody of their own is the twin', () => {
    world({ state: 'api-linked', api: { world_id: 'w', api_key: 'ow_w_x', member_role: 'contributor', membership: 'me' } } as never);
    arrives(el('character', 'Theirs', { created_by: 'other' }));
    make('location', 'Low Mill');
    expect(note()).toBeNull();
    make('character', 'Mine');
    expect(acts()[0]).toBe('Place Mine at Low Mill');
  });

  it('the notes switched off: no offer', () => {
    world();
    localStorage.setItem('atlas_guide_v1', JSON.stringify({ seen: {}, off: true }));
    make('location', 'Low Mill');
    make('character', 'Ada');
    expect(note()).toBeNull();
  });

  it('Home\'s grid says itself who went where: the world\'s first is said here too, the second is not', () => {
    world();
    const mill = make('location', 'Low Mill');
    window.location.hash = '#/w/w/home';
    for (const [name, want] of [['Ada', 'placed'], ['Bram', undefined]] as const) {
      const p = el('character', name, { location: mill.id });
      arrives(p);
      resetGuideNoteForTests();
      reportGesture({ kind: 'location-set', character: p.id }, { fromAction: true, saidThere: true });
      expect(note()?.dataset.note).toBe(want);
    }
  });
});

describe('the × and the stop', () => {
  it('the × leaves one person without, says so on its name, and the next is offered again; a later Location never asks for them', () => {
    world();
    make('location', 'Low Mill');
    make('character', 'The lodger');
    const x = note()!.querySelector('[data-note-close]')!;
    expect(x.getAttribute('aria-label')).toBe('Leave The lodger without a Location');
    close();
    expect(note()).toBeNull();
    make('character', 'His sister');
    expect(acts()[0]).toBe('Place His sister at Low Mill');
    close();
    make('location', 'Harbour');
    expect(note()).toBeNull();
  });

  it('the stop is there from the second offer on, answers with an Undo, and the Undo brings the offer back', async () => {
    world();
    make('location', 'Low Mill');
    make('character', 'Ada');
    expect(acts()).toEqual(['Place Ada at Low Mill', 'Another Location']);
    make('character', 'Bram');
    expect(acts()).toEqual(['Place Bram at Low Mill', 'Another Location', 'Stop offering Locations in this world']);
    await press('stop-offers');
    expect(line()).toBe("Atlas won't offer Locations in this world.");
    expect(acts()).toEqual(['Undo']);
    await press('undo-stop');
    expect(acts()[0]).toBe('Place Bram at Low Mill');
    await press('stop-offers');
    window.location.hash = '#/w/w/home';
    await new Promise(r => setTimeout(r, 20));
    make('character', 'Cole');
    expect(note()).toBeNull();
    make('location', 'Harbour');
    expect(note()).toBeNull();
    // The path's other notes are not touched by it.
    make('event', 'The Flood');
    expect(note()?.dataset.note).toBe('event');
  });
});

describe('the outside read\'s findings', () => {
  it('people who came by an import are never offered to a Location made by hand; somebody made by hand is', () => {
    world();
    arrives(el('character', 'Xan Imported'), el('character', 'Yan Imported'));
    make('location', 'Low Mill');
    expect(note()).toBeNull();
    make('character', 'Ada');
    close();
    make('character', 'Bram');
    make('location', 'Harbour');
    expect(line()).toBe('Bram has no Location yet.');
  });

  it('the second press of a double press does nothing: the sentence stays', async () => {
    world();
    make('location', 'Low Mill');
    make('character', 'Ada');
    await press('place');
    const at = window.location.hash;
    note()!.querySelector('[data-note-action="open-place"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    await new Promise(r => setTimeout(r, 0));
    expect(window.location.hash).toBe(at);
    expect(line()).toBe('Ada is at Low Mill, and Low Mill lists Ada.');
    // Its twin: a press of its own opens the page.
    note()!.querySelector('[data-note-action="open-place"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    await new Promise(r => setTimeout(r, 0));
    expect(window.location.hash).not.toBe(at);
  });

  it('a placing on Home taken back does not decide the next offer; one that stands does', async () => {
    world();
    const church = make('location', 'Church');
    make('location', 'Low Mill');
    const ada = make('character', 'Ada');
    close();
    expect(await placeIn('w', ada.id, church.id)).toBe('wrote');
    expect(placeMemory('w').last).toBe(church.id);
    expect(await undoJustNow('w')).toBe('wrote');
    make('character', 'Bram');
    expect(acts()[0]).toBe('Place Bram at Low Mill');
    close();
    expect(await placeIn('w', ada.id, church.id)).toBe('wrote');
    make('character', 'Cole');
    expect(acts()[0]).toBe('Place Cole at Church');
  });

  it('a write that is refused leaves the offer for a second try', async () => {
    world();
    make('location', 'Church');
    const ada = make('character', 'Ada');
    const works = store.updateElementWith;
    store.updateElementWith = async () => { throw new Error('refused'); };
    try { await press('place'); } finally { store.updateElementWith = works; }
    expect(line()).toBe('Ada has no Location yet.');
    await press('place');
    expect((els().find(e => e.id === ada.id) as { location?: string }).location).toBeTruthy();
    expect(line()).not.toBe('Ada has no Location yet.');
  });

  it('pressed by the keyboard, the line that follows has the focus', async () => {
    world();
    make('location', 'Church');
    make('character', 'Ada');
    note()!.querySelector<HTMLButtonElement>('[data-note-action="place"]')!.focus();
    await press('place');
    await new Promise(r => setTimeout(r, 5));
    expect(line()).not.toBe('Ada has no Location yet.');
    expect(document.activeElement).toBe(note());
  });

  it('a redraw gives the focus back to the same press, never to the ×', () => {
    world();
    const mill = make('location', 'Low Mill');
    make('character', 'Ada');
    const rename = (name: string): void => { held = held.map(e => (e.id === mill.id ? { ...e, name } as Element : e)); set(held); };
    note()!.querySelector<HTMLButtonElement>('[data-note-action="another-place"]')!.focus();
    rename('High Mill');
    expect(document.activeElement?.textContent).toBe('Another Location');
    // Whoever stood on the × stays there: it is the same press.
    note()!.querySelector<HTMLButtonElement>('[data-note-close]')!.focus();
    rename('Old Mill');
    expect(document.activeElement?.hasAttribute('data-note-close')).toBe(true);
    // A press that is gone after the redraw hands the focus to the line, not to the ×.
    note()!.querySelector<HTMLButtonElement>('[data-note-action="place"]')!.focus();
    document.activeElement!.setAttribute('data-note-action', 'gone');
    rename('New Mill');
    expect(document.activeElement).toBe(note());
  });

  it('with the storage refused, the × and the stop still hold for the page\'s life', async () => {
    world();
    make('location', 'Low Mill');
    const refuse = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    try {
      make('character', 'The lodger');
      close();
      make('location', 'Harbour');
      expect(note()).toBeNull();
      make('character', 'Bram');
      expect(acts()[0]).toBe('Place Bram at Harbour');
      await press('stop-offers');
      window.location.hash = '#/w/w/home';
      await new Promise(r => setTimeout(r, 20));
      make('character', 'Cole');
      expect(note()).toBeNull();
    } finally { refuse.mockRestore(); }
    // Storage taking writes again: what was held goes there.
    noteHand({ kind: 'created', id: make('character', 'Dora').id });
    expect(JSON.parse(localStorage.getItem('atlas_place_offers_v1')!).w.off).toBe(true);
  });
});

describe('Home\'s own seat for the line, on a narrow window', () => {
  const wide = window.innerWidth;
  const narrow = (w: number): void => { Object.defineProperty(window, 'innerWidth', { value: w, configurable: true, writable: true }); };
  const newSeat = (): HTMLElement => { const h = document.createElement('div'); h.className = 'seat'; document.body.appendChild(h); return h; };
  afterEach(() => { setGuideHomeSeat(null); narrow(wide); });

  it('the line stands there, survives Home\'s redraw with its focus, and goes back when Home goes', () => {
    world();
    narrow(390);
    make('location', 'Low Mill');
    const first = newSeat();
    setGuideHomeSeat(first);
    make('character', 'Ada');
    const drawn = note()!;
    expect(drawn.parentElement).toBe(first);
    drawn.querySelector<HTMLButtonElement>('[data-note-action="place"]')!.focus();
    // A redraw: what had the focus is asked for first, then Home is emptied and built again.
    const had = guideNoteFocus();
    first.remove();
    const second = newSeat();
    setGuideHomeSeat(second, had);
    expect(note()).toBe(drawn);
    expect(drawn.parentElement).toBe(second);
    expect(document.activeElement?.textContent).toBe('Place Ada at Low Mill');
    setGuideHomeSeat(null);
    expect(drawn.parentElement?.className).toBe('atlas-guide-slot');
  });

  it('Home\'s "isn\'t connected" for the same person is left away while the offer stands, and comes back with the ×; for another person it stays', () => {
    world();
    make('location', 'Low Mill');
    const ada = make('character', 'Ada');
    const loose = (id: string): HTMLElement => {
      const p = document.createElement('p');
      p.setAttribute('data-role', 'grow-loose');
      p.setAttribute('data-loose-id', id);
      document.body.appendChild(p);
      return p;
    };
    const [hers, other] = [loose(ada.id), loose('somebody-else')];
    setGuideHomeSeat(null); // Home drew
    expect([hers.hidden, other.hidden]).toEqual([true, false]);
    close();
    expect([hers.hidden, other.hidden]).toEqual([false, false]);
  });

  it('its twin: at a desk the seat is not used', () => {
    world();
    narrow(1366);
    make('location', 'Low Mill');
    setGuideHomeSeat(newSeat());
    make('character', 'Ada');
    expect(note()!.parentElement?.className).toBe('atlas-guide-slot');
  });
});

describe('the choices and the names', () => {
  it('somebody begun on a Location\'s own page is offered that one, before the one last used', () => {
    const [mill, head, ann] = [el('location', 'Mill Cottage'), el('location', 'Keld Head'), el('character', 'Agnes')];
    const all = [mill, head, ann], offered = (on?: string) => noteEarned({ kind: 'created', id: ann.id, on }, all, false, { last: head.id })?.location;
    expect(offered(mill.id)).toBe(mill.id);
    expect(offered()).toBe(head.id);
    expect(offered('gone')).toBe(head.id);
  });

  it('the memory\'s Location gone: the one there is, or none', () => {
    const [a, b] = [el('location', 'A'), el('location', 'B')];
    expect(locationToOffer([a], { last: 'gone' })?.id).toBe(a.id);
    expect(locationToOffer([a, b], { last: 'gone' })).toBeNull();
    expect(locationToOffer([a, b], { last: a.id })?.id).toBe(a.id);
  });

  it('a Location only known of is not offered, last used or the only one; one that is here is the twin', () => {
    const stub = el('location', 'Rumoured keep', { known_of: true });
    expect(locationToOffer([stub], {})).toBeNull();
    expect(locationToOffer([stub], { last: stub.id })).toBeNull();
    const here = el('location', 'Low Mill');
    expect(locationToOffer([stub, here], {})?.id).toBe(here.id);
  });

  it('only somebody made by hand, the newest of them; an arrival never', () => {
    const mine = el('character', 'Mine');
    const newer = el('character', 'Newer');
    expect(characterToOffer([mine, newer], { hand: [mine.id] })?.id).toBe(mine.id);
    expect(characterToOffer([mine, newer], {})).toBeNull();
    expect(characterToOffer([mine, newer], { hand: [mine.id, newer.id] })?.id).toBe(newer.id);
    expect(characterToOffer([mine, newer], { hand: [mine.id, newer.id], skipped: [newer.id] })?.id).toBe(mine.id);
  });

  it('four names, then three with the one just placed and a count', () => {
    expect(namesToSay(['a', 'b', 'c', 'd'], 'b')).toEqual({ say: ['a', 'b', 'c', 'd'], more: 0 });
    expect(namesToSay(['a', 'b', 'c', 'd', 'e', 'f', 'g'], 'b')).toEqual({ say: ['a', 'c', 'd', 'b'], more: 3 });
  });

  it('a re-key moves what is remembered', () => {
    world();
    const mill = make('location', 'Low Mill');
    const ada = make('character', 'Ada');
    close();
    rekeyPlaceMemory('w', new Map([[mill.id, 'm2'], [ada.id, 'a2']]));
    expect(placeMemory('w')).toMatchObject({ last: 'm2', hand: ['a2'], skipped: ['a2'] });
  });
});

describe('a page that asks about a Location itself (1.149.0)', () => {
  const nothingChosen = () => patchSlice('registry', { ...getState().registry, editor_settings: {} } as never);
  it('no line offers one too, for a Character or for a Location; made while another page stands, it is offered', () => {
    world();
    nothingChosen();
    make('location', 'Low Mill');
    make('character', 'Ada');
    expect(note()).toBeNull();
    make('location', 'Harbour');
    expect(note()).toBeNull();
    const bram = el('character', 'Bram');
    arrives(bram);
    window.location.hash = '#/w/w';
    reportGesture({ kind: 'created', id: bram.id });
    expect(line()).toBe('Bram has no Location yet.');
  });
});
