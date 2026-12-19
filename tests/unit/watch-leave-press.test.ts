/**
 * `watchLeave`: a press inside the watched box is never a leave. In Safari (WebKit on
 * macOS) a mouse press on a button takes the focus off the focused
 * item and gives it to nothing, so the box's focusout lands on the page while
 * the press is under way. The Strand's ⋯ menus closed on that, before any
 * item's click ran (measured in WebKit on macOS).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { watchLeave } from '../../src/middle/home-grid-kinds';

const tick = (ms = 0) => new Promise(r => setTimeout(r, ms));

let box: HTMLDivElement;
let first: HTMLButtonElement;
let second: HTMLButtonElement;
let outside: HTMLButtonElement;

beforeEach(() => {
  box = document.createElement('div');
  first = document.createElement('button');
  second = document.createElement('button');
  box.append(first, second);
  outside = document.createElement('button');
  document.body.append(box, outside);
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  first.focus();
});
afterEach(() => {
  box.remove();
  outside.remove();
  vi.restoreAllMocks();
});

/** Safari's press on `second`: pointerdown, then the focus leaves `first` for nothing. */
function safariPressDown(on: HTMLElement): void {
  on.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  first.blur();
}

describe('watchLeave', () => {
  it('a press inside that takes the focus to the page does not leave, and the pressed control gets the focus', async () => {
    const leave = vi.fn();
    const unwatch = watchLeave(box, t => box.contains(t), leave);
    safariPressDown(second);
    await tick(5);
    expect(document.activeElement).toBe(document.body);
    expect(leave).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('pointerup'));
    await tick(5);
    expect(leave).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(second);
    unwatch();
  });

  it('a press inside on something that takes no focus leaves once it has landed', async () => {
    const leave = vi.fn();
    const words = document.createElement('p');
    box.append(words);
    const unwatch = watchLeave(box, t => box.contains(t), leave);
    words.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    first.blur();
    await tick(5);
    expect(leave).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('pointerup'));
    await tick(5);
    expect(leave).toHaveBeenCalledWith('blur', document.body);
    unwatch();
  });

  it('a press inside that loses no focus changes nothing once it lands', async () => {
    const leave = vi.fn();
    const unwatch = watchLeave(box, t => box.contains(t), leave);
    second.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    window.dispatchEvent(new Event('pointerup'));
    await tick(5);
    expect(leave).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(first);
    unwatch();
  });

  it("Chromium's press: the focus moves to the pressed control inside, and nothing leaves", async () => {
    const leave = vi.fn();
    const unwatch = watchLeave(box, t => box.contains(t), leave);
    second.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    second.focus();
    await tick(5);
    window.dispatchEvent(new Event('pointerup'));
    await tick(5);
    expect(leave).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(second);
    unwatch();
  });

  it("a click that removes the box judges nothing when the press lands", async () => {
    const leave = vi.fn();
    const unwatch = watchLeave(box, t => box.contains(t), leave);
    safariPressDown(second);
    box.remove();
    window.dispatchEvent(new Event('pointerup'));
    await tick(5);
    expect(leave).not.toHaveBeenCalled();
    unwatch();
  });

  it('a press on a disabled button inside leaves once it lands, as a press on nothing', async () => {
    const leave = vi.fn();
    second.disabled = true;
    const unwatch = watchLeave(box, t => box.contains(t), leave);
    safariPressDown(second);
    window.dispatchEvent(new Event('pointerup'));
    await tick(5);
    expect(leave).toHaveBeenCalledWith('blur', document.body);
    unwatch();
  });

  it('a watch ended during the press judges nothing when it lands', async () => {
    const leave = vi.fn();
    const unwatch = watchLeave(box, t => box.contains(t), leave);
    safariPressDown(second);
    unwatch();
    window.dispatchEvent(new Event('pointerup'));
    await tick(5);
    expect(leave).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(document.body);
  });

  it('the focus leaving with no press is still a leave', async () => {
    const leave = vi.fn();
    const unwatch = watchLeave(box, t => box.contains(t), leave);
    first.blur();
    await tick(5);
    expect(leave).toHaveBeenCalledWith('blur', document.body);
    unwatch();
  });

  it('after a press inside has landed, the focus leaving is a leave again', async () => {
    const leave = vi.fn();
    const unwatch = watchLeave(box, t => box.contains(t), leave);
    second.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    window.dispatchEvent(new Event('pointerup'));
    await tick(5);
    second.focus();
    second.blur();
    await tick(5);
    expect(leave).toHaveBeenCalledWith('blur', document.body);
    unwatch();
  });

  it('a press outside leaves at once', () => {
    const leave = vi.fn();
    const unwatch = watchLeave(box, t => box.contains(t), leave);
    outside.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(leave).toHaveBeenCalledWith('press', outside);
    unwatch();
  });
});
