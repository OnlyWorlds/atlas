/**
 * The home grid's acts by presses and keys (the home that grows, release b):
 * a holding target writes on the second press; a line target's first press
 * says its promise and writes nothing, and a second press or Place writes; a
 * press on a third square writes nothing; a pair the table offers nothing for
 * says so; a second press on the selected square opens its page; Tab walks the
 * targets in grid order, a target that arrived before the held square included;
 * each lit target carries its promise.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { watchPresses } from '../../src/ui/press';
import type { AskEnd } from '../../src/middle/home-grid-ask';
import { openedFromPicture, resetGridActsForTests, wireGridActs, type ActsOptions } from '../../src/middle/home-grid-acts';

interface Sq { id: string; line: number; pos: number; row?: number }

/** Squares appended in the order given (arrival), placed where `line`, `pos`, `row` say. */
function grid(squares: Sq[]): HTMLElement {
  const host = document.createElement('div');
  for (const s of squares) {
    const cell = document.createElement('div');
    cell.setAttribute('data-grid-id', s.id);
    cell.setAttribute('data-line', String(s.line));
    cell.setAttribute('data-pos', String(s.pos));
    cell.setAttribute('data-row', String(s.row ?? 0));
    cell.appendChild(document.createElement('span')).className = 'atlas-home-grid-square';
    const name = document.createElement('span');
    name.className = 'atlas-home-grid-name';
    name.textContent = s.id;
    cell.appendChild(name);
    host.appendChild(cell);
  }
  document.body.appendChild(host);
  return host;
}

/** Mira (a character) holds into a place, lists into an event; Ilse is a character too (no pair). */
function acts(host: HTMLElement, over: Partial<ActsOptions> = {}) {
  const drops: [string, string][] = [];
  const said: (string | null)[] = [];
  let place: (() => void) | undefined;
  const targets: Record<string, string[]> = { Mira: ['Harbour', 'Founding'], Ilse: ['Harbour', 'Founding'] };
  const unwire = wireGridActs(host, {
    worldId: 'w',
    targetsOf: id => targets[id] ?? [],
    linkedTo: () => [],
    writeOf: (from, to) => to === 'Harbour' ? { promise: `${from} will be in ${to}`, holds: true }
      : to === 'Founding' ? { promise: `${to} will list ${from}`, holds: false } : null,
    cannotLink: (a, b) => a !== b && ['Mira', 'Ilse'].includes(a) && ['Mira', 'Ilse'].includes(b) ? `${a} and ${b} cannot be linked by placing` : null,
    say: (text, p) => { said.push(text); place = p; },
    drop: (a, b) => { drops.push([a, b]); },
    open: () => {},
    onSelect: () => {},
    ...over,
  });
  return { drops, said, place: () => place, unwire };
}

const cell = (host: HTMLElement, id: string) => host.querySelector<HTMLElement>(`[data-grid-id="${id}"]`)!;
const key = (el: HTMLElement, k: string, shift = false) => {
  const e = new KeyboardEvent('keydown', { key: k, shiftKey: shift, bubbles: true, cancelable: true });
  el.dispatchEvent(e);
  return e;
};

afterEach(() => { resetGridActsForTests(); document.body.innerHTML = ''; });

describe('presses', () => {
  it('a + stands on each that could be linked to, and goes with the press', () => {
    const host = grid([{ id: 'Mira', line: 0, pos: 0 }, { id: 'Harbour', line: 0, pos: 1 }, { id: 'Ilse', line: 0, pos: 2 }]);
    acts(host);
    cell(host, 'Mira').click();
    expect([...host.querySelectorAll('[data-grid-id]')].map(c => c.querySelectorAll('.atlas-home-grid-offer').length)).toEqual([0, 1, 0]);
    key(cell(host, 'Mira'), 'Escape');
    expect(host.querySelector('.atlas-home-grid-offer')).toBeNull();
  });

  it('a promise, and the one pressed, go when a redraw leaves their square out', () => {
    const host = grid([{ id: 'Mira', line: 0, pos: 0 }, { id: 'Founding', line: 0, pos: 1 }]);
    acts(host);
    cell(host, 'Mira').click();
    cell(host, 'Founding').click();
    const again = acts(grid([{ id: 'Mira', line: 0, pos: 0 }]));
    expect(again.said).toEqual([null]);
    const let_go: (string | null)[] = [];
    acts(grid([{ id: 'Ilse', line: 0, pos: 0 }]), { onSelect: id => { let_go.push(id); } });
    expect(let_go).toEqual([null]);
  });

  it('one that is tied to already has no +, and a press there looks at that one: nothing is written or said', () => {
    const host = grid([{ id: 'Mira', line: 0, pos: 0 }, { id: 'Harbour', line: 0, pos: 1 }, { id: 'Ilse', line: 0, pos: 2 }]);
    const a = acts(host, { linkedTo: id => (id === 'Mira' ? ['Harbour', 'Ilse'] : []) });
    cell(host, 'Mira').click();
    expect(host.querySelector('[data-grid-promises]')!.textContent).toContain('Tied to Harbour and Ilse. Enter opens its page');
    const said = (id: string) => document.getElementById(cell(host, id).getAttribute('aria-describedby') ?? '')?.textContent;
    expect([said('Harbour'), said('Ilse')]).toEqual(['Tied to Mira', 'Tied to Mira']);
    key(cell(host, 'Mira'), 'ArrowRight');
    expect(document.activeElement).toBe(cell(host, 'Harbour'));
    expect(host.querySelector('.atlas-home-grid-offer')).toBeNull();
    for (const other of ['Harbour', 'Ilse']) {
      cell(host, other).click();
      expect([a.drops, a.said.filter(Boolean), cell(host, other).classList.contains('is-selected')]).toEqual([[], [], true]);
      key(cell(host, other), 'Escape');
      cell(host, 'Mira').click();
    }
  });

  it('a holding target writes on the second press', () => {
    const host = grid([{ id: 'Mira', line: 0, pos: 0 }, { id: 'Harbour', line: 0, pos: 1 }]);
    const a = acts(host);
    cell(host, 'Mira').click();
    expect(cell(host, 'Harbour').classList.contains('is-target')).toBe(true);
    cell(host, 'Harbour').click();
    expect(a.drops).toEqual([['Mira', 'Harbour']]);
  });

  it('a line target\'s first press says its promise and writes nothing; the second press writes', () => {
    const host = grid([{ id: 'Mira', line: 0, pos: 0 }, { id: 'Founding', line: 0, pos: 1 }]);
    const a = acts(host);
    cell(host, 'Mira').click();
    cell(host, 'Founding').click();
    expect(a.drops).toEqual([]);
    expect(a.said[a.said.length - 1]).toBe('Founding will list Mira');
    expect(cell(host, 'Mira').classList.contains('is-selected')).toBe(true);
    cell(host, 'Founding').click();
    expect(a.drops).toEqual([['Mira', 'Founding']]);
  });

  it('Place writes the promised line', () => {
    const host = grid([{ id: 'Mira', line: 0, pos: 0 }, { id: 'Founding', line: 0, pos: 1 }]);
    const a = acts(host);
    cell(host, 'Mira').click();
    cell(host, 'Founding').click();
    a.place()!();
    expect(a.drops).toEqual([['Mira', 'Founding']]);
  });

  it('press Mira, press The Founding, press a third square: nothing written, the selection moves', () => {
    const host = grid([{ id: 'Mira', line: 0, pos: 0 }, { id: 'Founding', line: 0, pos: 1 }, { id: 'Harbour', line: 0, pos: 2 }]);
    const a = acts(host);
    cell(host, 'Mira').click();
    cell(host, 'Founding').click();
    cell(host, 'Harbour').click();
    expect(a.drops).toEqual([]);
    expect(cell(host, 'Harbour').classList.contains('is-selected')).toBe(true);
    expect(a.said[a.said.length - 1]).toBeNull();
  });

  it('two Characters: no target, and the line says they cannot be linked by placing', () => {
    const host = grid([{ id: 'Mira', line: 0, pos: 0 }, { id: 'Ilse', line: 0, pos: 1 }]);
    const a = acts(host);
    cell(host, 'Mira').click();
    expect(cell(host, 'Ilse').classList.contains('is-target')).toBe(false);
    cell(host, 'Ilse').click();
    expect(a.drops).toEqual([]);
    expect(a.said[a.said.length - 1]).toBe('Mira and Ilse cannot be linked by placing');
  });

  describe('two people', () => {
    const people = (over: Partial<ActsOptions> = {}) => {
      const host = grid([{ id: 'Mira', line: 0, pos: 0 }, { id: 'Ilse', line: 0, pos: 1 }, { id: 'Harbour', line: 0, pos: 2 }]);
      const asked: [string, string][] = [];
      let end: (how: AskEnd) => void = () => {};
      const a = acts(host, {
        targetsOf: id => ['Mira', 'Ilse', 'Harbour'].filter(x => x !== id),
        writeOf: (_, to) => (to === 'Harbour' ? { promise: 'x', holds: true } : { promise: 'Asks', holds: false, asks: true }),
        ask: (from, to, _, ended) => { asked.push([from, to]); end = ended; return () => ended('left-word'); },
        ...over,
      });
      return { host, asked, ...a, end: (how: AskEnd) => end(how) };
    };
    const offers = (host: HTMLElement) => host.querySelectorAll('.atlas-home-grid-offer').length;

    it('the + asks for the word and writes nothing; the two stand lit and no other + meanwhile', () => {
      const t = people();
      cell(t.host, 'Mira').click();
      expect(offers(t.host)).toBe(2);
      cell(t.host, 'Ilse').click();
      expect(t.asked).toEqual([['Mira', 'Ilse']]);
      expect(t.drops).toEqual([]);
      expect(offers(t.host)).toBe(0);
      expect(cell(t.host, 'Mira').classList.contains('is-selected')).toBe(true);
      expect(cell(t.host, 'Ilse').classList.contains('is-pending')).toBe(true);
      t.end('let-go');
      expect(offers(t.host)).toBe(2);
      expect(document.activeElement).toBe(cell(t.host, 'Ilse'));
    });

    it('written, the press is let go; left by a press elsewhere, that press looks at whom it is made on and places nobody', async () => {
      const t = people();
      cell(t.host, 'Mira').click();
      cell(t.host, 'Ilse').click();
      t.end('wrote');
      expect(t.host.querySelector('.is-selected')).toBeNull();
      cell(t.host, 'Mira').click();
      cell(t.host, 'Ilse').click();
      // The press is down when it leaves the line, and its click may come a turn after the release.
      watchPresses();
      window.dispatchEvent(new Event('pointerdown'));
      t.end('press');
      window.dispatchEvent(new Event('pointerup'));
      await new Promise(r => setTimeout(r, 30));
      cell(t.host, 'Harbour').click();
      expect(t.drops).toEqual([]);
      expect(cell(t.host, 'Harbour').classList.contains('is-selected')).toBe(true);
    });

    it('a press with no pointer before it ends the line by its own road, and lights whom it is made on', () => {
      let left = 0;
      const t = people({ ask: (_, __, ___, ended) => () => { left++; ended('left-word'); } });
      cell(t.host, 'Mira').click();
      cell(t.host, 'Ilse').click();
      cell(t.host, 'Harbour').click();
      expect(left).toBe(1);
      expect(t.drops).toEqual([]);
      expect(cell(t.host, 'Harbour').classList.contains('is-selected')).toBe(true);
    });

    it('the second half of a double press on the + leaves the line standing', () => {
      let left = 0;
      let still: (t: Node) => boolean = () => false;
      const t = people({ ask: (_, __, same, ended) => { still = same; return () => { left++; ended('left'); }; } });
      cell(t.host, 'Mira').click();
      cell(t.host, 'Ilse').click();
      expect(still(cell(t.host, 'Ilse').firstElementChild!)).toBe(true);
      expect(still(cell(t.host, 'Harbour'))).toBe(false);
      cell(t.host, 'Ilse').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
      expect(left).toBe(0);
    });

    it('a click beside the squares while the line stands lets nothing go: it began in the box', () => {
      const home = document.createElement('div');
      home.className = 'atlas-world-home';
      document.body.append(home);
      const host = grid([{ id: 'Mira', line: 0, pos: 0 }, { id: 'Ilse', line: 0, pos: 1 }]);
      home.append(host);
      let left = 0;
      acts(host, { targetsOf: () => ['Ilse'], writeOf: () => ({ promise: 'Asks', holds: false, asks: true }), ask: (_, __, ___, ended) => () => { left++; ended('left'); } });
      cell(host, 'Mira').click();
      cell(host, 'Ilse').click();
      home.click();
      expect(left).toBe(0);
      expect(cell(host, 'Mira').classList.contains('is-selected')).toBe(true);
    });

    it('a picture taken away leaves the line, and the next one asks nobody', () => {
      let left = 0;
      const t = people({ ask: (_, __, ___, ended) => () => { left++; ended('left'); } });
      cell(t.host, 'Mira').click();
      cell(t.host, 'Ilse').click();
      t.unwire();
      expect(left).toBe(1);
      expect(people().asked).toEqual([]);
    });
  });

  it('a said line goes with Escape, another press or an act', () => {
    const host = grid([{ id: 'Mira', line: 0, pos: 0 }, { id: 'Ilse', line: 0, pos: 1 }, { id: 'Harbour', line: 0, pos: 2 }]);
    const a = acts(host);
    cell(host, 'Mira').click();
    cell(host, 'Ilse').click();
    expect(a.said[a.said.length - 1]).toBe('Mira and Ilse cannot be linked by placing');
    key(cell(host, 'Ilse'), 'Escape');
    expect(a.said[a.said.length - 1]).toBeNull();
    cell(host, 'Mira').click();
    cell(host, 'Ilse').click();
    cell(host, 'Harbour').click();
    expect(a.said[a.said.length - 1]).toBeNull();
  });

  for (const by of ['a press', 'Enter', 'Space']) it(`a second ${by} on the selected square opens its page, and leaves it lit`, () => {
    const host = grid([{ id: 'Mira', line: 0, pos: 0 }, { id: 'Harbour', line: 0, pos: 1 }]);
    const opened: string[] = [];
    const a = acts(host, { open: id => { opened.push(id); } });
    const go = () => { if (by === 'a press') cell(host, 'Mira').click(); else key(cell(host, 'Mira'), by === 'Space' ? ' ' : by); };
    go();
    expect(opened).toEqual([]);
    go();
    expect([opened, a.drops, cell(host, 'Mira').classList.contains('is-selected')]).toEqual([['Mira'], [], true]);
  });
  it('whoever comes back to the picture finds nobody lit: the next press looks at somebody, and places nobody', () => {
    for (const way of ['a second press', 'the line under the picture']) {
      const host = grid([{ id: 'Mira', line: 0, pos: 0 }, { id: 'Harbour', line: 0, pos: 1 }]);
      acts(host);
      cell(host, 'Mira').click();
      if (way === 'a second press') cell(host, 'Mira').click(); else openedFromPicture();
      host.remove();
      const again = grid([{ id: 'Mira', line: 0, pos: 0 }, { id: 'Harbour', line: 0, pos: 1 }]);
      const a = acts(again);
      expect(again.querySelector('.is-selected'), way).toBeNull();
      cell(again, 'Harbour').click();
      expect([a.drops, cell(again, 'Harbour').classList.contains('is-selected')], way).toEqual([[], true]);
      cell(again, 'Harbour').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      again.remove();
    }
  });
  it('a quick pair on the lit one while a promise stands takes it back, and opens nothing', () => {
    const host = grid([{ id: 'Mira', line: 0, pos: 0 }, { id: 'Founding', line: 0, pos: 1 }]);
    const opened: string[] = [];
    acts(host, { open: id => { opened.push(id); } });
    cell(host, 'Mira').click();
    cell(host, 'Founding').click();
    for (const detail of [1, 2]) cell(host, 'Mira').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail }));
    expect([opened, cell(host, 'Mira').classList.contains('is-selected')]).toEqual([[], true]);
  });
  it('a key held down is one press', () => {
    const host = grid([{ id: 'Mira', line: 0, pos: 0 }]);
    const opened: string[] = [];
    acts(host, { open: id => { opened.push(id); } });
    key(cell(host, 'Mira'), 'Enter');
    cell(host, 'Mira').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true }));
    expect(opened).toEqual([]);
  });
  it('while a promise stands, a press on the selected square takes it back and keeps it lit; the next one opens', () => {
    const host = grid([{ id: 'Mira', line: 0, pos: 0 }, { id: 'Founding', line: 0, pos: 1 }]);
    const opened: string[] = [];
    const a = acts(host, { open: id => { opened.push(id); } });
    cell(host, 'Mira').click();
    cell(host, 'Founding').click();
    expect(cell(host, 'Founding').classList.contains('is-pending')).toBe(true);
    cell(host, 'Mira').click();
    expect([opened, a.drops, a.said[a.said.length - 1], cell(host, 'Mira').classList.contains('is-selected'), host.querySelector('.is-pending')]).toEqual([[], [], null, true, null]);
    cell(host, 'Mira').click();
    expect(opened).toEqual(['Mira']);
  });
  it('the selected square alone wears the arrow, and says that Enter opens it', () => {
    const host = grid([{ id: 'Mira', line: 0, pos: 0 }, { id: 'Founding', line: 0, pos: 1 }]);
    acts(host);
    const arrows = () => [...host.querySelectorAll('.atlas-home-grid-more')].map(m => [m.closest('[data-grid-id]')!.getAttribute('data-grid-id'), m.getAttribute('aria-hidden')]);
    const says = () => document.getElementById(cell(host, 'Mira').getAttribute('aria-describedby') ?? '')?.textContent;
    expect(arrows()).toEqual([]);
    cell(host, 'Mira').click();
    expect([arrows(), says(), cell(host, 'Mira').getAttribute('aria-label')]).toEqual([[['Mira', 'true']], 'Enter opens its page', 'Mira']);
    // A promise stands: Enter takes it back.
    cell(host, 'Founding').click();
    expect(says()).toBeUndefined();
    key(cell(host, 'Mira'), 'Escape');
    expect(arrows()).toEqual([]);
  });
  it('a press on Home beside the picture lets go, on a control it does not; a heading lets go whatever it does', () => {
    const home = document.body.appendChild(document.createElement('div'));
    home.className = 'atlas-world-home';
    home.innerHTML = '<h1><span role="button" tabindex="0">Grey Shoal</span></h1><p id="words">Some words</p><button>More</button><a href="#x"><span id="in">in a link</span></a>';
    const host = grid([{ id: 'Mira', line: 0, pos: 0 }]);
    home.appendChild(host);
    const a = acts(host);
    const lit = (sel: string): boolean => {
      if (!cell(host, 'Mira').classList.contains('is-selected')) cell(host, 'Mira').click();
      home.querySelector<HTMLElement>(sel)!.click();
      return cell(host, 'Mira').classList.contains('is-selected');
    };
    expect(['button', '#in', '#words', 'h1 span'].map(lit)).toEqual([true, true, false, false]);
    window.location.hash = '';
    cell(host, 'Mira').click();
    a.unwire();
    home.querySelector<HTMLElement>('#words')!.click();
    expect(cell(host, 'Mira').classList.contains('is-selected')).toBe(true);
  });
  it('Enter is a press', () => {
    const host = grid([{ id: 'Mira', line: 0, pos: 0 }, { id: 'Founding', line: 0, pos: 1 }]);
    const a = acts(host);
    key(cell(host, 'Mira'), 'Enter');
    key(cell(host, 'Founding'), 'Enter');
    expect(a.drops).toEqual([]);
    key(cell(host, 'Founding'), 'Enter');
    expect(a.drops).toEqual([['Mira', 'Founding']]);
  });
});

describe('Tab while a square is held', () => {
  // The Harbour arrived first (its square is first in the page), Mira after it; The Founding last.
  const squares: Sq[] = [{ id: 'Harbour', line: 0, pos: 0 }, { id: 'Mira', line: 0, pos: 1 }, { id: 'Founding', line: 0, pos: 2 }];

  it('walks the held square, then its targets in grid order, a target that arrived first included', () => {
    const host = grid(squares);
    acts(host);
    cell(host, 'Mira').focus();
    key(cell(host, 'Mira'), 'Enter');
    const e = key(cell(host, 'Mira'), 'Tab');
    expect(e.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(cell(host, 'Harbour'));
    key(cell(host, 'Harbour'), 'Tab');
    expect(document.activeElement).toBe(cell(host, 'Founding'));
    key(cell(host, 'Founding'), 'Tab', true);
    expect(document.activeElement).toBe(cell(host, 'Harbour'));
  });

  it('Tab past the last leaves the grid and ends the press; Shift+Tab before the held square too', () => {
    const host = grid(squares);
    acts(host);
    key(cell(host, 'Mira'), 'Enter');
    cell(host, 'Founding').focus();
    const e = key(cell(host, 'Founding'), 'Tab');
    expect(e.defaultPrevented).toBe(false);
    expect(host.querySelector('.is-selected')).toBeNull();
    expect(host.querySelector('.is-target')).toBeNull();
    key(cell(host, 'Mira'), 'Enter');
    const back = key(cell(host, 'Mira'), 'Tab', true);
    expect(back.defaultPrevented).toBe(false);
    expect(host.querySelector('.is-selected')).toBeNull();
    // One Tab stop again.
    expect(host.querySelectorAll('[data-grid-id][tabindex="0"]').length).toBe(1);
  });

  it('each lit target carries its promise as its description', () => {
    const host = grid(squares);
    acts(host);
    key(cell(host, 'Mira'), 'Enter');
    const desc = (id: string) => document.getElementById(cell(host, id).getAttribute('aria-describedby') ?? '')?.textContent;
    expect(desc('Harbour')).toBe('Mira will be in Harbour');
    expect(desc('Founding')).toBe('Founding will list Mira');
    expect(desc('Mira')).toBe('Enter opens its page');
    key(cell(host, 'Mira'), 'Escape');
    expect(cell(host, 'Harbour').hasAttribute('aria-describedby')).toBe(false);
  });

  /** A double press as a browser sends it: two clicks counted, then the double. */
  const twice = (el: HTMLElement): void => {
    for (const detail of [1, 2]) el.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }));
    el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }));
  };

  it('a double press opens the element, whoever was selected, unless its first press spoke of a link', () => {
    const host = grid([...squares, { id: 'Ilse', line: 1, pos: 0 }]);
    const opened: string[] = [];
    const { drops } = acts(host, { open: id => { opened.push(id); } });
    twice(cell(host, 'Mira'));
    twice(cell(host, 'Ilse'));
    expect(opened).toEqual(['Mira', 'Ilse']);
    key(cell(host, 'Mira'), 'Enter');
    twice(cell(host, 'Ilse'));
    expect(opened).toEqual(['Mira', 'Ilse', 'Ilse']);
    expect(drops).toEqual([]);
    key(cell(host, 'Mira'), 'Enter');
    twice(cell(host, 'Founding')); // said, then written, as two presses always did
    expect(opened.length).toBe(3);
    expect(drops).toEqual([['Mira', 'Founding']]);
  });

  it('a double press on a square that is selected already opens it once', () => {
    const host = grid(squares);
    const opened: string[] = [];
    acts(host, { open: id => { opened.push(id); } });
    key(cell(host, 'Mira'), 'Enter');
    twice(cell(host, 'Mira'));
    expect(opened).toEqual(['Mira']);
  });

  it('a double press whose first press placed opens nothing, though the grid was drawn anew between', () => {
    const opened: string[] = [];
    const open = (id: string) => { opened.push(id); };
    const before = grid(squares);
    const { drops } = acts(before, { open });
    key(cell(before, 'Mira'), 'Enter');
    cell(before, 'Harbour').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(drops).toEqual([['Mira', 'Harbour']]);
    before.remove();
    const after = grid(squares);
    acts(after, { open, targetsOf: () => [] }); // linked now, so no longer on offer
    cell(after, 'Harbour').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    cell(after, 'Harbour').dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }));
    expect(opened).toEqual([]);
    twice(cell(after, 'Founding'));
    expect(opened).toEqual(['Founding']);
  });

  it('whom the selected one is linked to is marked, and only the lines between them', () => {
    const host = grid([...squares, { id: 'Ilse', line: 1, pos: 0 }]);
    host.insertAdjacentHTML('afterbegin', '<svg><path data-ends="Ilse Mira"/><path data-ends="Ilse Founding"/><path data-ends="Harbour Mira"/></svg>');
    acts(host, { linkedTo: id => (id === 'Mira' ? ['Ilse'] : []) });
    expect(host.querySelector('.atlas-home-grid-offer')).toBeNull();
    key(cell(host, 'Mira'), 'Enter');
    expect([...host.querySelectorAll('.is-linked')].map(e => e.getAttribute('data-grid-id'))).toEqual(['Ilse']);
    // Harbour stands above Mira in a stack, and no link joins them: its line is not hers.
    expect([...host.querySelectorAll('.is-own')].map(e => e.getAttribute('data-ends'))).toEqual(['Ilse Mira']);
    key(cell(host, 'Mira'), 'Escape');
    expect(host.querySelector('.is-linked, .is-own')).toBeNull();
  });
});
