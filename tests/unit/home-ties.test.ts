/**
 * Home's picture and a plain tie: in the grid a line between two squares with its word while one is asked, no
 * square and nothing "not shown"; in the centred picture the title goes along with whoever is pressed, and a
 * phone keeps a strip free above the circles and below them.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { gridInput } from '../../src/middle/home-grid-picture';
import { drawGrid, geometryFor } from '../../src/middle/home-grid-view';
import { resetGridActsForTests, wireGridActs } from '../../src/middle/home-grid-acts';
import { GRID_WORDS, placeTieWords, tieWords } from '../../src/middle/home-grid-ties';
import { buildHomePicture, resetHomePictureForTests } from '../../src/middle/home-picture';
import { clearContextGraphLayoutMemo } from '../../src/tabs/right/context-pane-graph';
import { patchSlice } from '../../src/core/state';
import type { Element } from '../../src/core/types';

beforeAll(() => {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() {} disconnect() {} unobserve() {} };
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
});
beforeEach(() => { resetHomePictureForTests(); clearContextGraphLayoutMemo(); });
const media = window.matchMedia;
afterEach(() => { document.body.innerHTML = ''; resetGridActsForTests(); window.matchMedia = media; });

const ID = (n: number) => `0698cccc-0000-7000-8000-${String(n).padStart(12, '0')}`;
const mk = (n: number, type: string, name: string, extra: Record<string, unknown> = {}): Element => ({ id: ID(n), type, name, ...extra }) as unknown as Element;
const joren = mk(1, 'character', 'Joren Oske');
const marit = mk(2, 'character', 'Marit Oske');
const ebba = mk(3, 'character', 'Ebba Lind');
const tie = (n: number, word: string, extra: Record<string, unknown> = {}): Element =>
  mk(n, 'relation', word && (extra.actor === ID(2) ? `Marit Oske, ${word} of Joren Oske` : `Joren Oske, ${word} of Marit Oske`), { supertype: 'Personal', subtype: word, actor: ID(1), characters: [ID(2)], ...extra });

describe('the grid', () => {
  const read = (...els: Element[]) => { const all = [joren, marit, ebba, ...els]; return gridInput(all, all)!; };

  it('a tie is a line between the two squares and no square; its two are linked to each other', () => {
    const input = read(tie(10, 'brother'), tie(11, 'debtor'));
    expect(input.ids).toEqual([ID(1), ID(2), ID(3)]);
    expect(input.count).toBe(3);
    expect(input.grid(4).cells.map(c => c.id)).toEqual([ID(1), ID(2), ID(3)]);
    expect(input.grid(4).links.map(l => [l.source, l.target])).toEqual([[ID(1), ID(2)]]);
    expect(input.linkedTo(ID(2))).toEqual([ID(1)]);
    expect(input.names.isLoose(ID(1))).toBe(false);
    expect(input.names.isLoose(ID(3))).toBe(true);
    expect(input.ties).toEqual([{ a: ID(1), b: ID(2), to: ID(2), words: 'brother of · debtor of', whole: 'Joren Oske, brother of Marit Oske\nJoren Oske, debtor of Marit Oske' }]);
  });

  it('a link of the two\'s own is the line; four words and more are counted', () => {
    const friends = { ...joren, friends: [ID(2)] } as unknown as Element;
    const all = [friends, marit, ...['a', 'b', 'c', 'd'].map((w, i) => tie(10 + i, w))];
    const input = gridInput(all, all)!;
    expect(input.grid(4).links).toHaveLength(1);
    expect(input.ties[0].words).toBe('a of · b of · c of · +1');
  });

  it('a long word is cut as the Web cuts it, the whole of it in the title', () => {
    const word = 'W'.repeat(60);
    const input = read(tie(10, word));
    expect(input.ties[0]).toMatchObject({ words: `${'W'.repeat(23)}…`, to: ID(2), whole: `Joren Oske to Marit Oske: ${word}` });
    const host = document.createElement('div');
    const geo = geometryFor(600);
    drawGrid(host, input.grid(geo.perLine), geo, input.names, null, input.ties);
    expect(host.querySelector<HTMLElement>('.atlas-home-grid-tie')!.title).toContain(word);
  });

  it('any other Relation is a square, and so is one with an end the grid leaves out', () => {
    expect(read(tie(10, 'pact', { characters: [ID(2), ID(3)] })).ids).toContain(ID(10));
    expect(read(tie(10, ''))!.ids).toContain(ID(10));
    const waiting = { ...marit, x_review_proposed: { by: 'an agent' } } as unknown as Element;
    const all = [joren, waiting, tie(10, 'brother')];
    expect(gridInput(all, all)!.ids).toEqual([ID(1), ID(10)]);
  });

  it('somebody hidden stands there with a crossed-out eye, and their tie is a line', () => {
    const input = (() => { const all = [joren, { ...marit, hidden: true } as unknown as Element, tie(10, 'brother')]; return gridInput(all, all)!; })();
    expect([input.ids, input.linkedTo(ID(1))]).toEqual([[ID(1), ID(2)], [ID(2)]]);
    const host = document.createElement('div');
    const geo = geometryFor(600);
    drawGrid(host, input.grid(geo.perLine), geo, input.names, null, input.ties, input.written);
    const cells = [...host.querySelectorAll<HTMLElement>('[data-grid-id]')];
    expect(cells.map(c => [c.title, c.querySelectorAll('.atlas-home-grid-eye').length])).toEqual([['Joren Oske', 0], ['Marit Oske, hidden', 1]]);
  });

  it('a link written into a text is a dotted line, where no link draws one', () => {
    const says = (el: Element, text: string): Element => ({ ...el, description: text }) as unknown as Element;
    const about = says(joren, `Owes [her](ow://character/${ID(2)}) and [Ebba](ow://character/${ID(3)}), and [her](ow://character/${ID(2)}) again.`);
    const all = [about, says(marit, `See [him](ow://character/${ID(1)}).`), ebba, tie(10, 'brother')];
    const input = gridInput(all, all)!;
    expect(input.ids).toEqual([ID(1), ID(2), ID(3)]);
    expect(input.grid(4).links.map(l => [l.source, l.target])).toEqual([[ID(1), ID(2)], [ID(1), ID(3)]]);
    expect([input.linkedTo(ID(1)), input.linkedTo(ID(3)), input.names.isLoose(ID(3))]).toEqual([[ID(2), ID(3)], [ID(1)], false]);
    const host = document.createElement('div');
    const geo = geometryFor(600);
    drawGrid(host, input.grid(geo.perLine), geo, input.names, null, input.ties, input.written);
    expect([...host.querySelectorAll('.is-written')].map(p => p.getAttribute('data-ends'))).toEqual([`${ID(1)} ${ID(3)}`]);
  });

  it('where the hidden ones leave the squares no room, the picture without them is at hand, and says how many', () => {
    const notes = Array.from({ length: 30 }, (_, i) => mk(200 + i, 'narrative', `Note ${i}`, { hidden: true }));
    const full = read(...notes);
    expect([full.count, full.notDrawn, full.bare!()!.count, full.bare!()!.notDrawn]).toEqual([33, 0, 3, 30]);
    // What is drawn nowhere is not counted as left out.
    const waits = read(...notes, mk(260, 'character', 'Odo', { hidden: true, x_review_proposed: { by: 'an agent' } }));
    expect(waits.bare!()!.notDrawn).toBe(30);
    // Too many for any width: only the bare one is left.
    const crowd = read(...notes, ...notes.map((n, i) => mk(300 + i, 'object', `Thing ${i}`, { hidden: true })));
    expect([crowd.count, crowd.notDrawn]).toEqual([3, 60]);
    expect(read().bare).toBeUndefined();
  });

  it('a proposal, a Relation and an area tie nobody by a text', () => {
    const says = `About [her](ow://character/${ID(3)}).`;
    const loose = (...els: Element[]): boolean => read(...els).names.isLoose(ID(3));
    expect(loose(mk(50, 'character', 'Odo', { description: says }))).toBe(false);
    expect(loose(mk(50, 'character', 'Odo', { description: says, x_review_proposed: { by: 'an agent' } }))).toBe(true);
    expect(loose(tie(10, 'brother', { description: says }))).toBe(true);
  });

  it('a text that names nobody here, itself, or somebody left out draws nothing', () => {
    const text = `[a](ow://character/${ID(99)}) [b](ow://character/${ID(1)}) [c](ow://character/${ID(2)}) ow://character/abc`;
    const all = [{ ...joren, description: text, x_note: `ow://character/${ID(3)}` }, { ...marit, x_review_proposed: { by: 'an agent' } }, ebba] as unknown as Element[];
    const input = gridInput(all, all)!;
    expect([input.linkedTo(ID(1)), input.written.size, input.names.isLoose(ID(3))]).toEqual([[], 0, true]);
  });

  it('ties do not make a world too big for the grid', () => {
    const forty = Array.from({ length: 45 }, (_, i) => mk(100 + i, 'object', `Thing ${i}`));
    expect(read(...forty, ...['a', 'b', 'c', 'd'].map((w, i) => tie(10 + i, w)))).not.toBeNull();
    expect(gridInput([joren, marit, ...forty, ...[1, 2].map(i => tie(10 + i, ''))], [])).toBeNull();
  });

  it('the word stands while one of the two is hovered, focused or pressed', () => {
    const input = read(tie(10, '<b>brother</b>'));
    const host = document.createElement('div');
    document.body.appendChild(host);
    const geo = geometryFor(600);
    drawGrid(host, input.grid(geo.perLine), geo, input.names, null, input.ties);
    const unwire = wireGridActs(host, {
      worldId: 'w', targetsOf: () => [], linkedTo: id => input.linkedTo(id), writeOf: () => null, cannotLink: () => null,
      say: () => {}, drop: () => {}, open: () => {}, onSelect: () => {},
    });
    const word = host.querySelector<HTMLElement>('.atlas-home-grid-tie')!;
    const cell = (id: string) => host.querySelector<HTMLElement>(`[data-grid-id="${id}"]`)!;
    expect(word.textContent).toBe('<b>brother</b> of');
    const head = host.querySelector<HTMLElement>('.atlas-home-grid-tie-head')!;
    expect([word.hidden, head.hidden]).toEqual([true, true]);
    for (const [on, off] of [['mouseenter', 'mouseleave'], ['focus', 'blur']]) {
      cell(ID(2)).dispatchEvent(new Event(on));
      expect([word.hidden, head.hidden]).toEqual([false, false]);
      cell(ID(2)).dispatchEvent(new Event(off));
      expect(word.hidden).toBe(true);
    }
    cell(ID(3)).dispatchEvent(new Event('mouseenter'));
    expect(word.hidden).toBe(true);
    unwire();
  });
});

describe('where the words stand on the grid', () => {
  /** A host 400 wide with straight paths that can be measured, as a browser's can, and words 60 by 16. */
  const scene = (lines: Array<{ ends: string; from: [number, number]; to: [number, number] }>, words: string[]) => {
    const host = document.createElement('div');
    host.getBoundingClientRect = () => ({ left: 0, top: 0, right: 400, bottom: 400, width: 400, height: 400 }) as DOMRect;
    const svg = host.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'svg'));
    for (const { ends, from, to } of lines) {
      const p = document.createElementNS('http://www.w3.org/2000/svg', 'path') as SVGPathElement;
      p.setAttribute('data-ends', ends);
      const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
      p.getTotalLength = () => length;
      p.getPointAtLength = d => ({ x: from[0] + (to[0] - from[0]) * d / length, y: from[1] + (to[1] - from[1]) * d / length }) as DOMPoint;
      svg.appendChild(p);
    }
    return { host, els: words.map(ends => {
      const w = document.createElement('span');
      w.dataset.tieEnds = ends;
      Object.defineProperty(w, 'offsetWidth', { value: 60 });
      Object.defineProperty(w, 'offsetHeight', { value: 16 });
      return host.appendChild(w);
    }) };
  };
  const at = (w: HTMLElement): [number, number] => [parseFloat(w.style.left), parseFloat(w.style.top)];

  it('in the middle of its own line, whichever end is named first', () => {
    const { host, els } = scene([{ ends: 'b a', from: [50, 100], to: [350, 100] }], ['a b']);
    placeTieWords(host, els);
    expect(at(els[0])).toEqual([200, 100]);
  });

  it('with the head of a word that goes one way, at the edge of the square it points at, turned to the line whichever end it is drawn from', () => {
    for (const [from, to] of [[[50, 100], [350, 100]], [[350, 100], [50, 100]]] as Array<[[number, number], [number, number]]>) {
      const { host, els } = scene([{ ends: 'a b', from, to }], ['a b', 'a b']);
      const cell = host.appendChild(document.createElement('div'));
      cell.dataset.gridId = 'b';
      const square = cell.appendChild(document.createElement('span'));
      square.className = 'atlas-home-grid-square';
      square.getBoundingClientRect = () => ({ left: 318, right: 382, top: 68, bottom: 132 }) as DOMRect;
      els[1].dataset.tieTo = 'b';
      placeTieWords(host, els);
      const [x, y] = at(els[1]);
      expect(y).toBe(100);
      // Its middle a pixel or two before the edge at 318.
      expect(x).toBeLessThanOrEqual(317);
      expect(x).toBeGreaterThan(314);
      expect(parseFloat(els[1].style.rotate)).toBeCloseTo(0);
      expect(at(els[0])).toEqual([200, 100]);
    }
  });

  it('a little into the margin rather than over what a square shows', () => {
    const { host, els } = scene([{ ends: 'a b', from: [20, 300], to: [100, 100] }], ['a b']);
    const icon = host.appendChild(document.createElement('span'));
    icon.className = 'atlas-home-grid-square';
    const glyph = icon.appendChild(document.createElement('span'));
    glyph.className = 'material-symbols-outlined';
    glyph.getBoundingClientRect = () => ({ left: 50, right: 90, top: 60, bottom: 260 }) as DOMRect;
    placeTieWords(host, els);
    // Below the glyph the line runs near the left edge: the word reaches a few pixels over it.
    expect(at(els[0])[1]).toBeGreaterThan(260);
    expect(at(els[0])[0] - 30).toBeLessThan(0);
  });

  it('a head at the end of a short way down from a lane points down at the square', () => {
    const { host, els } = scene([{ ends: 'a b', from: [100, 92], to: [100, 100] }], ['a b']);
    const cell = host.appendChild(document.createElement('div'));
    cell.dataset.gridId = 'b';
    const square = cell.appendChild(document.createElement('span'));
    square.className = 'atlas-home-grid-square';
    square.getBoundingClientRect = () => ({ left: 68, right: 132, top: 100, bottom: 164 }) as DOMRect;
    els[0].dataset.tieTo = 'b';
    placeTieWords(host, els);
    expect(at(els[0])[1]).toBeGreaterThan(97);
    expect(parseFloat(els[0].style.rotate)).toBeCloseTo(Math.PI / 2);
  });

  it('where two lines run close, on a stretch that is its own line\'s alone', () => {
    const { host, els } = scene([
      { ends: 'a b', from: [40, 100], to: [360, 100] },
      { ends: 'a c', from: [360, 104], to: [180, 104] },
    ], ['a b', 'a c']);
    placeTieWords(host, els);
    // The second line ends at 180: the first word stands left of it.
    expect(at(els[0])[0] + 30).toBeLessThan(180);
    // The second has no stretch of its own; it keeps off the first word at least.
    expect(at(els[1])[0] - 30).toBeGreaterThanOrEqual(at(els[0])[0] + 30);
  });
});

describe('the words at rest on the grid', () => {
  /** Squares 48 wide at these places, a line between each pair, a word 60 by 16 that says the pair. */
  const grid = (squares: Record<string, [number, number]>, pairs: Array<[string, string]>) => {
    const host = document.createElement('div');
    const rect = (l: number, t: number, r: number, b: number) => ({ left: l, top: t, right: r, bottom: b, width: r - l, height: b - t }) as DOMRect;
    host.getBoundingClientRect = () => rect(0, 0, 600, 300);
    for (const [id, [x, y]] of Object.entries(squares)) {
      const cell = host.appendChild(document.createElement('div'));
      cell.dataset.gridId = id;
      const square = cell.appendChild(document.createElement('span'));
      square.className = 'atlas-home-grid-square';
      square.getBoundingClientRect = () => rect(x, y, x + 48, y + 48);
      const name = cell.appendChild(document.createElement('span'));
      name.className = 'atlas-home-grid-name';
      name.getBoundingClientRect = () => rect(x, y + 52, x + 48, y + 66);
    }
    for (const [a, b] of pairs) {
      const [[x, y], [x2, y2]] = [squares[a], squares[b]].map(p => [p[0] + 24, p[1] + 24]);
      const p = document.createElementNS('http://www.w3.org/2000/svg', 'path') as SVGPathElement;
      p.setAttribute('data-ends', `${a} ${b}`);
      const length = Math.hypot(x2 - x, y2 - y);
      p.getTotalLength = () => length;
      p.getPointAtLength = d => ({ x: x + (x2 - x) * d / length, y: y + (y2 - y) * d / length }) as DOMPoint;
      host.prepend(p);
      const w = host.appendChild(document.createElement('span'));
      w.className = 'atlas-home-grid-tie';
      w.dataset.tieEnds = `${a} ${b}`;
      w.title = `${a} and ${b}`;
      w.appendChild(document.createElement('span')).textContent = `${a}${b}`;
      Object.defineProperty(w, 'offsetWidth', { value: 60, configurable: true });
      Object.defineProperty(w, 'offsetHeight', { value: 16, configurable: true });
    }
    const words = [...host.querySelectorAll<HTMLElement>('.atlas-home-grid-tie')];
    return { host, words, up: () => words.filter(w => !w.hidden).map(w => w.textContent) };
  };

  it('stand with nobody asked; one beside an asked one gives way only where that one took its spot', () => {
    // a and b are far apart; c and d cross their line in the middle, so of the two words one stands there at a time.
    const { host, words, up } = grid({ a: [0, 100], b: [400, 100], c: [200, 0], d: [200, 200], e: [0, 230], f: [150, 230] }, [['a', 'b'], ['c', 'd'], ['e', 'f']]);
    const t = tieWords(host);
    t.show(new Set());
    expect(up()).toEqual(['ab', 'cd', 'ef']);
    const stood = words.map(w => w.style.left + w.style.top);
    t.show(new Set(['a']));
    expect(up()).toEqual(['ab', 'cd', 'ef']);
    expect(words.map(w => w.style.left + w.style.top)).toEqual(stood);
    expect(words.map(w => w.classList.contains('is-asked'))).toEqual([true, false, false]);
  });

  it('with nine squares a word between two neighbours waits; asked for, it stands and one at rest in its way gives way', () => {
    const nine = Object.fromEntries('abcdefghi'.split('').map((id, i) => [id, [i * 66, 100] as [number, number]]));
    const { host, words, up } = grid({ ...nine, j: [30, 0], k: [30, 200] }, [['a', 'b'], ['j', 'k']]);
    const t = tieWords(host);
    t.show(new Set());
    expect(up()).toEqual(['jk']);
    // Its spot is taken from it by hand: whoever is asked comes first.
    const at = [parseFloat(words[1].style.left), parseFloat(words[1].style.top)];
    host.querySelectorAll<SVGPathElement>('path').forEach(p => { if (p.getAttribute('data-ends') === 'a b') p.getPointAtLength = () => ({ x: at[0], y: at[1] }) as DOMPoint; });
    t.again();
    expect(up()).toHaveLength(1);
    t.show(new Set(['b']));
    expect(up()).toEqual(['ab']);
    t.show(new Set());
    expect(up()).toHaveLength(1);
  });

  it('a cut one is whole again for whoever is asked, and says the whole of it under a mouse, never taking the press', () => {
    const { host, words } = grid({ a: [0, 0], b: [80, 0] }, [['a', 'b']]);
    const [w] = words;
    const ink = w.firstElementChild!;
    ink.textContent = 'schwiegermutter';
    Object.defineProperty(w, 'offsetWidth', { get: () => (ink.textContent!.length > 6 ? 200 : 30), configurable: true });
    // The names stand right under the squares: 200 wide the word would lie over nothing but squares, so an icon says no.
    for (const s of host.querySelectorAll<HTMLElement>('.atlas-home-grid-square')) {
      const i = s.appendChild(document.createElement('span'));
      i.className = 'material-symbols-outlined';
      const r = s.getBoundingClientRect();
      i.getBoundingClientRect = () => ({ left: r.left + 13, right: r.right - 13, top: 13, bottom: 35 }) as DOMRect;
    }
    const t = tieWords(host);
    t.show(new Set());
    expect([w.hidden, w.textContent]).toEqual([false, 'schwi…']);
    w.getBoundingClientRect = () => ({ left: 49, right: 79, top: 16, bottom: 32 }) as DOMRect;
    expect([t.saidAt(60, 20), t.saidAt(60, 60)]).toEqual(['a and b', '']);
    t.show(new Set(['a']));
    expect(w.textContent).toBe('schwiegermutter');
    t.show(new Set());
    expect(w.textContent).toBe('schwi…');
  });

  it('two short words that are 48 wide in one row break between them before they are cut', () => {
    const { host, words: [w] } = grid({ a: [0, 100], b: [80, 100] }, [['a', 'b']]);
    // No room for 48 between the two icons.
    for (const [n, s] of [...host.querySelectorAll('.atlas-home-grid-square')].entries()) {
      const i = s.appendChild(document.createElement('span'));
      i.className = 'material-symbols-outlined';
      i.getBoundingClientRect = () => ({ left: n ? 86 : 10, right: n ? 118 : 42, top: 113, bottom: 135 }) as DOMRect;
    }
    const ink = w.firstElementChild as HTMLElement;
    ink.textContent = 'sister of';
    // As a browser would: narrower than the row it breaks into two of 36 and 14; cut, it fits on one of 30.
    const two = (): boolean => ink.textContent === 'sister of' && parseFloat(w.style.maxWidth) < 48;
    const wide = (): number => (two() ? 36 : ink.textContent!.length > 6 ? 48 : 30);
    Object.defineProperty(w, 'offsetWidth', { get: wide, configurable: true });
    Object.defineProperty(w, 'offsetHeight', { get: () => (two() ? 32 : 16), configurable: true });
    const t = tieWords(host);
    t.show(new Set());
    expect([w.hidden, w.textContent]).toEqual([false, 'sister of']);
    expect(parseFloat(w.style.maxWidth)).toBeLessThan(48);
  });

  it('are measured again when the fonts have come, on the grid as Home draws it', () => {
    const { host, words } = grid({ a: [0, 0], b: [200, 0] }, [['a', 'b']]);
    const unwire = wireGridActs(host, {
      worldId: 'w', targetsOf: () => [], linkedTo: () => [], writeOf: () => null, cannotLink: () => null,
      say: () => {}, drop: () => {}, open: () => {}, onSelect: () => {},
    });
    expect(words[0].style.left).toBe('124px');
    const name = host.querySelector<HTMLElement>('.atlas-home-grid-name')!;
    name.getBoundingClientRect = () => ({ left: 90, right: 160, top: 10, bottom: 40 }) as DOMRect;
    host.dispatchEvent(new Event(GRID_WORDS));
    expect(parseFloat(words[0].style.left)).not.toBe(124);
    unwire();
    name.getBoundingClientRect = () => ({ left: 0, right: 48, top: 52, bottom: 66 }) as DOMRect;
    host.dispatchEvent(new Event(GRID_WORDS));
    expect(parseFloat(words[0].style.left)).not.toBe(124);
  });
});

describe('the centred picture', () => {
  const folk = ['Ada', 'Bram', 'Cole'].map((n, i) => mk(20 + i, 'character', n, { location: ID(4) }));
  const keep = mk(4, 'location', 'Hollow Keep');
  const mounted = (elements: Element[]) => {
    patchSlice('registry', { worlds: [{ id: 'w', name: 'W', where: 'folder', state: 'local-only' }] } as never);
    patchSlice('active', { worldId: 'w', meta: { name: 'W' } } as never);
    patchSlice('data', { elements } as never);
    const p = buildHomePicture('w', String(Math.random()))!;
    document.body.appendChild(p.section);
    p.mount();
    return p;
  };
  const title = () => document.querySelector('.atlas-home-picture-title')!.textContent;
  const open = () => document.querySelector<HTMLElement>('[data-action="home-picture-open"]')!;

  it('the title and the link go along with whoever is pressed, and back', () => {
    const p = mounted([keep, ...folk]);
    expect(title()).toBe('Hollow Keep and what it touches');
    document.querySelector<HTMLElement>(`[data-element-id="${ID(21)}"]`)!.click();
    expect(title()).toBe('Bram and what it touches');
    expect(open().textContent).toBe('Open Bram');
    // A press beside the circles leaves Bram's picture, so the title too.
    document.querySelector<HTMLElement>('.atlas-home-picture-graph')!.click();
    expect(title()).toBe('Bram and what it touches');
    document.querySelector<HTMLElement>('[data-trail-index="-1"]')!.click();
    expect(title()).toBe('Hollow Keep and what it touches');
    expect(open().hidden).toBe(true);
    p.destroy();
  });

  it('a tie is not among the ones not shown', () => {
    const many = Array.from({ length: 11 }, (_, i) => mk(40 + i, 'object', `Thing ${i}`));
    const hub = { ...joren, objects: many.map(m => m.id) } as unknown as Element;
    const p = mounted([hub, marit, ...many, tie(10, 'brother'), tie(11, 'debtor')]);
    expect(title()).toBe('Joren Oske and what it touches');
    expect(document.querySelector('.atlas-context-graph-legend-more')).toBeNull();
    p.destroy();
  });

  it('on a phone the circles keep out of a strip above and one below; elsewhere they fill the picture', () => {
    const tops = (phone: boolean): number[] => {
      window.matchMedia = ((q: string) => ({ matches: phone, media: q, addEventListener() {}, removeEventListener() {} })) as never;
      HTMLElement.prototype.getBoundingClientRect = function () { return { width: 340, height: phone ? 338 : 260, left: 0, top: 0, right: 0, bottom: 0 } as DOMRect; };
      const p = mounted([keep, ...folk]);
      const out = [...document.querySelectorAll<HTMLElement>('.atlas-context-graph-node')].map(n => parseFloat(n.style.top));
      p.destroy();
      document.body.innerHTML = '';
      return out;
    };
    const real = HTMLElement.prototype.getBoundingClientRect;
    try {
      const desk = tops(false);
      // The very same picture, moved down by the strip above.
      expect(tops(true).map(t => t - 34)).toEqual(desk.map(t => expect.closeTo(t, 3)));
    } finally { HTMLElement.prototype.getBoundingClientRect = real; }
  });
});
