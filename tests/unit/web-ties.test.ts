/**
 * The Web and a plain tie (`core/plain-tie.ts`): a line between the two with its word on it, a press of its
 * own; and no world without one drawn any other way than before there were such lines.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildWebLinks, clearContextGraphLayoutMemo, contextGraphLastLayout, mountContextGraph, ringOneOf, webRingOne, type GraphOpts,
} from '../../src/tabs/right/context-pane-graph';
import { headBox, placeLineHead, placeLineWords, type GraphLabelItem, type LineWordItem } from '../../src/tabs/right/graph-labels';
import { homeCentre, resetHomePictureForTests } from '../../src/middle/home-picture';
import { patchSlice } from '../../src/core/state';
import { pairKey } from '../../src/core/plain-tie';
import type { Element, ElementType, WorldRegistryEntry } from '../../src/core/types';
import hyperion from '../../src/demo/hyperion-world.json';
import fluffington from '../fixtures/moppetopia-fluffington-web.json';
import before from '../fixtures/web-layout-before-ties.json';

beforeAll(() => {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() {} disconnect() {} unobserve() {} };
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
});
beforeEach(() => { clearContextGraphLayoutMemo(); resetHomePictureForTests(); });
afterEach(() => { document.body.innerHTML = ''; window.location.hash = ''; vi.useRealTimers(); });

const ID = (n: number) => `0698cccc-0000-7000-8000-${String(n).padStart(12, '0')}`;
const mk = (n: number, type: string, name: string, extra: Record<string, unknown> = {}): Element => ({ id: ID(n), type, name, ...extra }) as unknown as Element;
const joren = mk(1, 'character', 'Joren Oske');
const marit = mk(2, 'character', 'Marit Oske');
const ebba = mk(3, 'character', 'Ebba Lind');
const harbour = mk(4, 'location', 'Harbour');
const people = [joren, marit, ebba, harbour];
const tie = (n: number, word: string, extra: Record<string, unknown> = {}): Element =>
  mk(n, 'relation', word && (extra.actor === ID(2) ? `Marit Oske, ${word} of Joren Oske` : `Joren Oske, ${word} of Marit Oske`), { supertype: 'Personal', subtype: word, actor: ID(1), characters: [ID(2)], ...extra });

function world(elements: Element[], entry: Partial<WorldRegistryEntry> = {}): void {
  patchSlice('registry', { worlds: [{ id: 'w', name: 'W', where: 'folder', state: 'local-only', ...entry }] } as never);
  patchSlice('active', { worldId: 'w', meta: { name: 'W' } } as never);
  patchSlice('data', { elements } as never);
}

function web(elements: Element[], subject: Element, opts: Partial<GraphOpts> = {}) {
  world(elements);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const g = mountContextGraph({ host, subject, onSelect: () => {}, hopDepth: 1, ...opts });
  return {
    g, host,
    drawn: () => contextGraphLastLayout().filter(n => !n.isCenter).map(n => n.id).sort(),
    words: () => [...host.querySelectorAll<HTMLElement>('.atlas-context-graph-tie-word')],
  };
}

/** Every Relation that is no plain tie, in one world. */
const noTie: Element[] = [
  ...people,
  tie(10, 'pact', { characters: [ID(2), ID(3)] }),
  tie(11, 'neighbour', { locations: [ID(4)] }),
  tie(12, ''),
  tie(13, 'brother', { hidden: true }),
  tie(14, 'rival', { x_review_proposed: { by: 'm1' } }),
  tie(15, 'debtor'),
  mk(16, 'narrative', 'The debt', { relations: [ID(15)] }),
];

describe('a world without a plain tie is laid out as before', () => {
  const layouts = (): Record<string, Array<[string, number, number]>> => {
    const out: Record<string, Array<[string, number, number]>> = {};
    const at = (key: string, elements: Element[], subject: Element, hopDepth: 1 | 2): void => {
      const w = web(elements, subject, { hopDepth });
      out[key] = contextGraphLastLayout().map(n => [n.id, Math.round(n.x * 100) / 100, Math.round(n.y * 100) / 100]);
      w.g.destroy();
    };
    const moppet = fluffington as unknown as Element[];
    at('fluffington 2', moppet, moppet.find(e => e.name === 'Admiral Fluffington')!, 2);
    const hyp = (hyperion as unknown as { elements: Element[] }).elements;
    for (const e of hyp.filter(x => x.type === 'character').slice(0, 3)) at(`hyperion ${e.name}`, hyp, e, 2);
    at('relations joren', noTie, joren, 2);
    at('relations ebba', noTie, ebba, 1);
    return out;
  };

  it('the same nodes, in the same order, at the same places', () => {
    const now = layouts();
    if (process.env.WRITE_LAYOUTS) throw new Error(`LAYOUTS${JSON.stringify(now)}LAYOUTS`);
    expect(Object.keys(now)).toEqual(Object.keys(before));
    for (const [key, nodes] of Object.entries(before as unknown as typeof now)) {
      expect(now[key].map(n => n[0]), key).toEqual(nodes.map(n => n[0]));
      nodes.forEach(([id, x, y], i) => {
        // Half a unit for another engine's last digits.
        expect(Math.hypot(now[key][i][1] - x, now[key][i][2] - y), `${key} ${id}`).toBeLessThan(0.5);
      });
    }
  });
});

describe('a plain tie in the Web', () => {
  it('is a line between the two and no dot, its word a press that opens the Relation', () => {
    const w = web([...people, tie(10, 'brother')], marit);
    expect(w.drawn()).toEqual([ID(1)]);
    expect(w.words().map(b => [b.tagName, b.textContent, b.getAttribute('aria-label')]))
      .toEqual([['BUTTON', 'brother of', 'Joren Oske, brother of Marit Oske. Open']]);
    w.words()[0].click();
    expect(window.location.hash).toContain(ID(10));
    // Drawn from both ends alike: neither is only pointed at.
    expect(w.host.querySelector('.is-backlink')).toBeNull();
    expect(w.host.querySelector('.atlas-context-graph-legend')).toBeNull();
    w.g.destroy();
  });

  it('a word is text, and a long one is cut with the whole of it in its title', () => {
    const word = '<img src=x onerror=alert(1)> sworn brother in every storm since';
    const w = web([...people, tie(10, word)], joren);
    expect(w.host.querySelector('img')).toBeNull();
    expect(w.words()[0].textContent).toMatch(/^.{23}…$/);
    expect(w.words()[0].title).toBe(`Joren Oske to Marit Oske: ${word}`);
    w.g.destroy();
  });

  it('several between the same two are one line; past three a press shows the rest', () => {
    const many = ['brother', 'debtor', 'rival', 'old friend', 'heir'].map((word, i) => tie(10 + i, word, i % 2 ? { actor: ID(2), characters: [ID(1)] } : {}));
    const w = web([...people, ...many], joren);
    expect(w.host.querySelectorAll('.atlas-context-graph-tie')).toHaveLength(1);
    expect(w.words().map(b => b.textContent)).toEqual(['brother', 'debtor', 'rival', '+2']);
    w.words()[3].click();
    expect(w.words().map(b => b.textContent)).toEqual(['brother', 'debtor', 'rival', 'old friend', 'heir']);
    expect(document.activeElement).toBe(w.words()[3]);
    w.g.destroy();
  });

  describe('on a tie\'s own page', () => {
    const here = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>('[aria-current="page"]')].map(b => b.textContent);
    const centre = () => contextGraphLastLayout().find(n => n.isCenter)!.id;

    it('two people and the line between them, its word marked as the one that is open; no dot for it', () => {
      const deckhand = tie(10, 'deckhand', { actor: ID(2), characters: [ID(1)] });
      const w = web([...people, deckhand, tie(11, 'rival')], deckhand);
      // Around the one it is said of.
      expect([centre(), w.drawn()]).toEqual([ID(2), [ID(1)]]);
      expect(w.words().map(b => b.textContent)).toEqual(['deckhand of', 'rival']);
      expect(here(w.host)).toEqual(['deckhand of']);
      expect(w.host.querySelector('[aria-current]')!.getAttribute('aria-label')).toBe('Marit Oske, deckhand of Joren Oske');
      expect(w.host.querySelectorAll('.atlas-context-graph-tie-head')).toHaveLength(1);
      w.g.destroy();
    });

    it('a son\'s page is around the son, not his parent, who is the actor', () => {
      const son = mk(10, 'relation', 'Joren Oske, son of Marit Oske', { supertype: 'Kinship', subtype: 'Parent', actor: ID(2), characters: [ID(1)] });
      const w = web([...people, son], son);
      expect(centre()).toBe(ID(1));
      w.g.destroy();
    });

    it('both people are pressed as in any web, and the way back is to the tie', () => {
      const pressed: Array<string | null> = [];
      const rival = tie(10, 'rival');
      const w = web([...people, rival], rival, { onSelect: id => { pressed.push(id); } });
      w.host.querySelector<HTMLElement>('.is-center')!.click();
      w.host.querySelector<HTMLElement>(`[data-element-id="${ID(2)}"]`)!.click();
      expect(centre()).toBe(ID(2));
      expect(here(w.host)).toEqual(['rival']);
      w.host.querySelector<HTMLElement>('[data-trail-index="-1"]')!.click();
      expect(pressed).toEqual([ID(1), ID(2), null]);
      expect(centre()).toBe(ID(1));
      w.g.destroy();
    });

    it('its word stands though Relations are switched off, and is never behind the "+2"', () => {
      const many = ['a', 'b', 'c', 'd', 'e'].map((word, i) => tie(10 + i, word));
      const w = web([...people, ...many], many[4]);
      expect(w.words()).toHaveLength(5);
      expect(here(w.host)).toEqual(['e of']);
      w.g.setHiddenTypes(new Set<ElementType>(['relation']));
      expect(w.words().map(b => b.textContent)).toEqual(['e of']);
      expect(w.drawn()).toEqual([ID(2)]);
      w.g.setHiddenTypes(new Set());
      w.g.setLockLayout(true);
      w.g.setHiddenTypes(new Set<ElementType>(['relation']));
      expect(w.host.querySelector<HTMLElement>('.atlas-context-graph-tie')!.hidden).toBe(false);
      w.g.destroy();
    });

    it('the other stands in a ring too full for everybody', () => {
      const crowd = Array.from({ length: 70 }, (_, i) => mk(100 + i, 'character', `C${i}`, { friends: [ID(1), ID(100 + ((i + 1) % 70))] }));
      const rival = tie(10, 'rival');
      const w = web([...people, ...crowd, rival], rival);
      expect(w.drawn()).toContain(ID(2));
      expect(here(w.host)).toEqual(['rival']);
      w.g.destroy();
    });

    it('any other Relation\'s web is around itself, as before', () => {
      const pact = noTie.find(e => e.id === ID(10))!;
      const w = web(noTie, pact);
      expect(centre()).toBe(ID(10));
      expect(w.drawn()).toEqual([ID(1), ID(2), ID(3)]);
      w.g.destroy();
    });
  });

  it('a Relation of three is a dot, as before', () => {
    const w = web(noTie, ebba);
    expect(w.drawn()).toEqual([ID(10)]);
    expect(w.words()).toEqual([]);
    w.g.destroy();
  });

  it('Relations switched off: the line goes, and the type can be switched on again', () => {
    const off = new Set<ElementType>(['relation']);
    const w = web([...people, tie(10, 'brother')], joren, { hiddenTypes: off });
    expect(w.drawn()).toEqual([]);
    expect(w.words()).toEqual([]);
    expect(w.g.getPresentTypes().has('relation')).toBe(true);
    w.g.setHiddenTypes(new Set());
    expect(w.drawn()).toEqual([ID(2)]);
    expect(w.g.getPresentTypes().has('relation')).toBe(true);
    // With the layout locked nobody moves, and the words go.
    w.g.setLockLayout(true);
    w.g.setHiddenTypes(off);
    expect(w.host.querySelector<HTMLElement>('.atlas-context-graph-tie')!.hidden).toBe(true);
    w.g.setHiddenTypes(new Set());
    expect(w.host.querySelector<HTMLElement>('.atlas-context-graph-tie')!.hidden).toBe(false);
    w.g.destroy();
  });

  it('a link of the two\'s own keeps its direction, the word on the same line', () => {
    const friend = { ...joren, friends: [ID(2)] } as unknown as Element;
    const links = buildWebLinks([friend, marit, tie(10, 'brother')], ID(2));
    expect(ringOneOf(links, ID(2))).toEqual({ cast: [], back: [ID(1)] });
    expect([...links.ties.keys()]).toEqual([pairKey(ID(1), ID(2))]);
    expect(links.tieOnly.size).toBe(0);
  });

  const heads = (host: HTMLElement) => host.querySelectorAll<HTMLElement>('.atlas-context-graph-tie-head');
  it('a word that goes one way has a head by the other; one true both ways, and two that go different ways, have none', () => {
    const one = web([...people, tie(10, 'debtor')], marit);
    expect(heads(one.host)).toHaveLength(1);
    expect(heads(one.host)[0].getAttribute('aria-hidden')).toBe('true');
    one.g.setLockLayout(true);
    one.g.setHiddenTypes(new Set<ElementType>(['relation']));
    expect(heads(one.host)[0].hidden).toBe(true);
    one.g.destroy();
    for (const ties of [[tie(10, 'rival')], [tie(10, 'debtor'), tie(11, 'heir', { actor: ID(2), characters: [ID(1)] })]]) {
      const w = web([...people, ...ties], marit);
      expect(heads(w.host)).toHaveLength(0);
      w.g.destroy();
    }
  });

  it('beside a link of the two\'s own, the line has the head of its word and not the link\'s small arrow', () => {
    // The picture's ink, counted: an arrow is two strokes in one path, a line one.
    const ink = { arrows: 0, legs: 0 };
    const ctx = { clearRect: () => { ink.arrows = 0; }, beginPath: () => { ink.legs = 0; }, moveTo() {}, setLineDash() {}, lineTo: () => { ink.legs++; }, stroke: () => { if (ink.legs === 2) ink.arrows++; } };
    const real = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = (() => ctx) as never;
    try {
      const friend = { ...joren, friends: [ID(2)] } as unknown as Element;
      const arrows = (...ties: Element[]) => {
        const w = web([friend, marit, ...ties], marit);
        const drawn = [ink.arrows, heads(w.host).length];
        return { w, drawn };
      };
      const plain = arrows();
      expect(plain.drawn).toEqual([1, 0]);
      plain.w.g.destroy();
      const rival = arrows(tie(10, 'rival'));
      expect(rival.drawn).toEqual([1, 0]);
      rival.w.g.destroy();
      const debtor = arrows(tie(10, 'debtor'));
      expect(debtor.drawn).toEqual([0, 1]);
      // Relations switched off with the layout locked: the word and its head go, and the link has its own again.
      debtor.w.g.setLockLayout(true);
      debtor.w.g.setHiddenTypes(new Set<ElementType>(['relation']));
      expect(ink.arrows).toBe(1);
      debtor.w.g.destroy();
    } finally { HTMLCanvasElement.prototype.getContext = real; }
  });

  it('the other person is directly linked for the guide and for Home\'s centre', () => {
    const all = [...people, tie(10, 'brother'), tie(11, 'debtor', { characters: [ID(3)] }), mk(5, 'event', 'Fire', { characters: [ID(1)] })];
    world(all);
    expect(webRingOne(joren).sort()).toEqual([ID(2), ID(3), ID(5)]);
    expect(webRingOne(joren, new Set(['relation'])).sort()).toEqual([ID(5)]);
    expect(homeCentre('w', 'a')).toBe(ID(1));
    // Its ties switched off, nobody has three around them.
    world(all, { context_filters_off: ['relation'] } as never);
    expect(homeCentre('w', 'a')).toBeNull();
  });

  it('a person hovered, focused or pressed asks for the words of their lines', () => {
    vi.useFakeTimers();
    const w = web([...people, tie(10, 'brother')], joren);
    const line = w.host.querySelector<HTMLElement>('.atlas-context-graph-tie')!;
    const other = w.host.querySelector<HTMLElement>(`[data-element-id="${ID(2)}"]`)!;
    expect(line.classList.contains('is-asked')).toBe(false);
    other.dispatchEvent(new MouseEvent('mouseenter'));
    expect(line.classList.contains('is-asked')).toBe(true);
    other.dispatchEvent(new MouseEvent('mouseleave'));
    // On the way from the person to the word, it is still there.
    line.dispatchEvent(new MouseEvent('mouseenter'));
    vi.advanceTimersByTime(1000);
    expect(line.classList.contains('is-asked')).toBe(true);
    line.dispatchEvent(new MouseEvent('mouseleave'));
    vi.advanceTimersByTime(1000);
    expect(line.classList.contains('is-asked')).toBe(false);
    other.click();
    expect(w.host.querySelector('.atlas-context-graph-tie')!.classList.contains('is-asked')).toBe(true);
    w.g.destroy();
  });
});

describe('where a line\'s words stand', () => {
  const frame = { w: 400, h: 400 };
  const name = (id: string, cx: number, cy: number): GraphLabelItem => ({ id, cx, cy, r: 18, w: 60, h: 12, priority: 1 });
  const line = (extra: Partial<LineWordItem> = {}): LineWordItem =>
    ({ id: 'l', a: { x: 60, y: 200, r: 18 }, b: { x: 340, y: 200, r: 18 }, w: 50, h: 14, ...extra });
  const none = new Map<string, null>();

  it('in the middle of the line, and further along where a name stands there', () => {
    expect(placeLineWords([line()], [], none, frame).get('l')).toEqual({ x: 200, y: 200 });
    // A name just under a node above the line's middle.
    const at = placeLineWords([line()], [name('n', 200, 175)], new Map([['n', 'below' as const]]), frame).get('l')!;
    expect(at.y).toBe(200);
    expect(at.x).not.toBe(200);
  });

  it('nowhere clear: it waits, and asked for it stands where it covers least', () => {
    const crowd = [80, 140, 200, 260, 320].flatMap((x, i) => [130, 165, 200, 235, 270].map((y, j) => name(`n${i}${j}`, x, y)));
    expect(placeLineWords([line()], crowd, none, frame).get('l')).toBeNull();
    expect(placeLineWords([line({ always: true })], crowd, none, frame).get('l')).not.toBeNull();
  });

  it('a head stands off the rim it points at, and before a name that lies on the line', () => {
    const { a, b } = line();
    const bare = placeLineHead(a, b, [], none);
    expect(bare).toMatchObject({ x: 340 - 18 - 4.5 - 2, y: 200 });
    expect(bare.angle).toBeCloseTo(0);
    // From the other end it is turned round.
    expect(Math.abs(placeLineHead(b, a, [], none).angle)).toBeCloseTo(Math.PI);
    const named = [{ ...name('b', 340, 200) }];
    const off = placeLineHead(a, b, named, new Map([['b', 'left' as const]]));
    expect(headBox(off).right).toBeLessThanOrEqual(340 - 18 - 4 - 60 - 1);
    // A word keeps off a head as it does off a name.
    expect(placeLineWords([line()], [], none, frame, [headBox({ x: 200, y: 200 })]).get('l')).not.toEqual({ x: 200, y: 200 });
  });

  it('beside the line where they don\'t fit on it, and never on another line', () => {
    const short = line({ a: { x: 150, y: 200, r: 18 }, b: { x: 250, y: 200, r: 18 }, w: 120 });
    const at = placeLineWords([short], [name('a', 150, 200), name('b', 250, 200)], new Map([['a', 'below' as const], ['b', 'below' as const]]), frame).get('l')!;
    // Past the two discs, on the side their names leave free.
    expect(at.x).toBe(200);
    expect(at.y + 7).toBeLessThan(200 - 18);
    const bare = (lines: Parameters<typeof placeLineWords>[5]) => placeLineWords([short], [name('a', 150, 200), name('b', 250, 200)], none, frame, [], lines).get('l')!;
    const free = bare([short]);
    const moved = bare([short, { a: { x: 100, y: free.y }, b: { x: 300, y: free.y } }]);
    expect(Math.sign(moved.y - 200)).toBe(-Math.sign(free.y - 200));
  });

  it('two lines\' words keep off each other', () => {
    const cross = line({ id: 'm', a: { x: 200, y: 60, r: 18 }, b: { x: 200, y: 340, r: 18 } });
    const at = placeLineWords([line(), cross], [], none, frame);
    expect(at.get('l')).toEqual({ x: 200, y: 200 });
    expect(Math.abs(at.get('m')!.y - 200)).toBeGreaterThan(14);
  });
});
