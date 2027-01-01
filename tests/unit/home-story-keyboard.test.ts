/** With the caret in a story's text on a phone, the page scrolls until the text stands under the room bar, and then leaves the page to the writer (`src/middle/home-story-keyboard.ts`, 1.169.0). */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { keepUnderBar } from '../../src/middle/home-story-keyboard';

/** Home begins 50 px down and shows 700 px of a page; the text stands 400 px into it. */
const BAR = 50;
let home: HTMLElement;
let text: HTMLTextAreaElement;
let other: HTMLInputElement;
let page = 1400;
let vv: EventTarget & { height: number; offsetTop: number };
const coarse = (yes: boolean) => vi.stubGlobal('matchMedia', () => ({ matches: yes }));
const frame = () => new Promise(r => requestAnimationFrame(r));
const keyboard = (height: number) => { vv.height = height; vv.dispatchEvent(new Event('resize')); };
/** How far under the bar the text stands. */
const under = () => 400 - home.scrollTop;

beforeEach(() => {
  page = 1400;
  document.body.innerHTML = '<div class="atlas-world-home"><form data-role="strand-card" data-card-slot="opener"><textarea></textarea></form><input></div>';
  home = document.querySelector('.atlas-world-home')!;
  text = document.querySelector('textarea')!;
  other = document.querySelector('input')!;
  const most = () => page + (parseFloat(home.style.paddingBottom) || 0) - 700;
  let at = 0;
  Object.defineProperties(home, {
    clientHeight: { get: () => 700 }, scrollHeight: { get: () => most() + 700 },
    scrollTop: { get: () => at, set: (v: number) => { at = Math.max(0, Math.min(v, most())); } },
  });
  home.getBoundingClientRect = () => ({ top: BAR }) as DOMRect;
  text.getBoundingClientRect = () => ({ top: BAR + under() }) as DOMRect;
  vv = Object.assign(new EventTarget(), { height: 750, offsetTop: 0 });
  vi.stubGlobal('visualViewport', vv);
  coarse(true);
  keepUnderBar(text);
});
afterEach(() => { other.focus(); vi.unstubAllGlobals(); document.body.innerHTML = ''; });

it('at the focus, and once more when the keyboard has come', async () => {
  text.focus();
  expect(home.scrollTop).toBe(0);
  await frame();
  expect(under()).toBe(8);
  home.scrollTop = 100; // the browser's own reveal
  keyboard(420);
  expect(under()).toBe(8);
  // The keyboard gone is no keyboard come.
  home.scrollTop = 100;
  keyboard(750);
  expect(home.scrollTop).toBe(100);
});

it('the question over the text stays in sight', async () => {
  const label = document.createElement('label');
  text.id = 'story';
  label.htmlFor = 'story';
  text.before(label);
  label.getBoundingClientRect = () => ({ top: BAR + under() - 32 }) as DOMRect;
  text.focus();
  await frame();
  expect(under()).toBe(40);
});

it('where the phone has moved its window over the page, under the top of what is seen', async () => {
  text.focus();
  await frame();
  vv.offsetTop = 120;
  keyboard(420);
  expect(BAR + under()).toBe(128);
});

for (const [what, by] of [['typed', () => text.dispatchEvent(new Event('input'))], ['scrolled', () => home.dispatchEvent(new Event('touchmove'))], ['left the field', () => other.focus()]] as const) {
  it(`never after somebody ${what}`, async () => {
    text.focus();
    await frame();
    by();
    home.scrollTop = 30;
    keyboard(420);
    expect(home.scrollTop).toBe(30);
  });
}

it('not at a desk, and not without a focus', async () => {
  keyboard(420);
  await frame();
  expect(home.scrollTop).toBe(0);
  coarse(false);
  text.focus();
  await frame();
  keyboard(300);
  expect(home.scrollTop).toBe(0);
});

it('a focus that comes back with the window finds the page as it was left', async () => {
  text.focus();
  await frame();
  home.scrollTop = 30;
  // Another app, and back: the field stays the page's focused one throughout.
  text.dispatchEvent(new FocusEvent('blur'));
  text.dispatchEvent(new FocusEvent('focus'));
  await frame();
  expect(home.scrollTop).toBe(30);
});

it('a short page is lent the room it lacks, until the focus leaves the card', async () => {
  page = 800;
  text.focus();
  await frame();
  expect(under()).toBe(8);
  expect(parseFloat(home.style.paddingBottom)).toBe(292);
  other.focus();
  expect(home.style.paddingBottom).toBe('');
});
