/** A list under a hand (`src/ui/held-rows.ts`, 1.155.0): what holds its redraw, what does not, and that it is drawn once after. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { holdRows, type HeldRows } from '../../src/ui/held-rows';

let list: HTMLElement;
let row: HTMLElement;
let rows: HeldRows;
let drew: number;
/** The list's own redraw, as a save asks for it. */
const redraw = (): void => { if (!rows.held()) drew++; };
const fire = (type: string, on: EventTarget, init: MouseEventInit = {}): Event => {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, ...init });
  on.dispatchEvent(e);
  return e;
};
/** Up with no click: the guard lets go a moment after. */
const lift = (): void => { fire('pointerup', row); vi.advanceTimersByTime(301); };

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '<div id="list"><div id="row"></div></div><p id="else"></p>';
  list = document.getElementById('list')!;
  row = document.getElementById('row')!;
  drew = 0;
  rows = holdRows(list, redraw);
});
afterEach(() => {
  fire('pointerup', document.body);
  vi.advanceTimersByTime(400);
  rows.stop();
  vi.useRealTimers();
  document.body.innerHTML = '';
});

it('a press on a row holds every redraw, and one is drawn after it', () => {
  fire('pointerdown', row);
  redraw();
  redraw();
  expect(drew).toBe(0);
  lift();
  expect(drew).toBe(1);
  redraw();
  expect(drew).toBe(2);
});

it('a press elsewhere, the other button and the keyboard hold nothing', () => {
  fire('pointerdown', document.getElementById('else')!);
  redraw();
  fire('pointerdown', row, { button: 2 });
  redraw();
  lift();
  // Space on a row after a press on it: it answers at once, while the key is down.
  row.innerHTML = '<button></button>';
  fire('pointerdown', row);
  lift();
  row.firstChild!.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
  redraw();
  expect(drew).toBe(3);
});

it('a row being dragged holds it to the end of the drag, and one that may not be dragged does not', () => {
  fire('pointerdown', row);
  redraw();
  fire('dragstart', row);
  vi.advanceTimersByTime(10_000);
  redraw();
  expect(drew).toBe(0);
  fire('dragend', row);
  expect(drew).toBe(0);
  vi.advanceTimersByTime(0);
  expect(drew).toBe(1);

  row.addEventListener('dragstart', e => e.preventDefault());
  fire('pointerdown', row);
  redraw();
  fire('dragstart', row);
  vi.advanceTimersByTime(0);
  expect(drew).toBe(2);
});

it('a drag whose end was never heard is over by the next press; a list taken down is drawn no more', () => {
  fire('dragstart', row);
  redraw();
  fire('pointerdown', document.getElementById('else')!);
  expect(drew).toBe(1);
  lift();
  fire('pointerdown', row);
  redraw();
  rows.stop();
  lift();
  expect(drew).toBe(1);
});
