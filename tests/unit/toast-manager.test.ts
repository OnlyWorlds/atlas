/**
 * Problem toasts (lane X): buttons, details, sticky, eviction.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ToastManager, feedbackUrl, FEEDBACK_BASE } from '../../src/ui/toast-manager';

let toasts: ToastManager;
let container: HTMLElement;

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '<div id="toast-container"></div>';
  container = document.getElementById('toast-container')!;
  toasts = new ToastManager();
  toasts.init();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  // Every file shares one DOM (singleFork): a #toast-container left here let the
  // files after this one render real toasts that waypoints.test.ts then found.
  document.body.innerHTML = '';
});

const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
const live = () => Array.from(container.querySelectorAll<HTMLElement>('.ow-toast')).filter(t => t.style.opacity !== '0');

describe('toast manager', () => {
  it('the same words said again leave the line alone: a screen reader reads an alert whose text is written anew', () => {
    toasts.show('It stands.', 'error', 0, { dedupeKey: 'k' });
    const text = live()[0].querySelector('.ow-toast-message')!.firstChild;
    expect(toasts.update('k', 'It stands.')).toBe(true);
    expect(live()[0].querySelector('.ow-toast-message')!.firstChild).toBe(text);
    expect(toasts.update('k', 'It answers.')).toBe(true);
    expect(live()[0].querySelector('.ow-toast-message')!.textContent).toBe('It answers.');
  });

  it('keeps plain toasts as they were: text only, escaped, auto-dismissed', () => {
    toasts.error('<img src=x onerror=alert(1)>');
    const el = live()[0];
    expect(el.getAttribute('role')).toBe('alert');
    expect(el.querySelector('img')).toBeNull();
    expect(el.querySelector('.ow-toast-message')!.textContent).toBe('<img src=x onerror=alert(1)>');
    expect(el.querySelector('button')).toBeNull();
    vi.advanceTimersByTime(8000);
    expect(live()).toHaveLength(0);
  });

  it('renders actions as buttons that run and then dismiss', () => {
    const run = vi.fn();
    toasts.show('Could not save.', 'error', 8000, { actions: [{ label: 'Retry now', run }] });
    const btn = Array.from(container.querySelectorAll('button')).find(b => b.textContent === 'Retry now')!;
    expect(btn).toBeTruthy();
    btn.click();
    expect(run).toHaveBeenCalledTimes(1);
    expect(live()).toHaveLength(0);
  });

  it('a toast with buttons is sticky and has a Dismiss button', () => {
    toasts.show('Could not save.', 'error', 1000, { actions: [{ label: 'Retry now', run: () => {} }] });
    vi.advanceTimersByTime(60_000);
    expect(live()).toHaveLength(1);
    const close = container.querySelector<HTMLButtonElement>('button[aria-label="Dismiss"]')!;
    expect(close).toBeTruthy();
    close.click();
    expect(live()).toHaveLength(0);
  });

  it('shows details in a native disclosure with Copy details and Send feedback', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    toasts.show('Something failed.', 'error', 8000, { details: 'Atlas 1.14.0\nKind: bug' });
    const box = container.querySelector('details')!;
    expect(box.querySelector('summary')!.textContent).toBe('Details');
    expect(box.querySelector('pre')!.textContent).toBe('Atlas 1.14.0\nKind: bug');
    const copy = Array.from(box.querySelectorAll('button')).find(b => b.textContent === 'Copy details')!;
    copy.click();
    expect(writeText).toHaveBeenCalledWith('Atlas 1.14.0\nKind: bug');
    await flush();
    expect(copy.textContent).toBe('Copied');
    const send = box.querySelector<HTMLAnchorElement>('a')!;
    expect(send.textContent).toBe('Send feedback');
    expect(send.target).toBe('_blank');
    expect(send.rel).toBe('noopener');
    expect(send.href.startsWith(FEEDBACK_BASE)).toBe(true);
    expect(decodeURIComponent(send.href.slice(FEEDBACK_BASE.length))).toBe('Atlas 1.14.0\nKind: bug');
    // Details make the toast sticky too.
    vi.advanceTimersByTime(60_000);
    expect(live()).toHaveLength(1);
  });

  it('selects the details text when the clipboard refuses', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } });
    toasts.show('Something failed.', 'error', 8000, { details: 'the block' });
    const copy = Array.from(container.querySelectorAll('button')).find(b => b.textContent === 'Copy details')!;
    copy.click();
    await flush();
    expect(window.getSelection()!.toString()).toBe('the block');
  });

  it('keeps the feedback link under 1800 characters', () => {
    const url = feedbackUrl('ü'.repeat(5000));
    expect(url.length).toBeLessThan(1800);
    expect(url.startsWith(FEEDBACK_BASE)).toBe(true);
  });

  it('the same problem for the same key replaces the one on screen; another key keeps its own', () => {
    const run1 = vi.fn(); const run2 = vi.fn(); const other = vi.fn();
    toasts.show('Saving failed.', 'error', 8000, { actions: [{ label: 'Retry now', run: other }], dedupeKey: 'scene:b' });
    toasts.show('Saving failed.', 'error', 8000, { actions: [{ label: 'Retry now', run: run1 }], dedupeKey: 'scene:a' });
    toasts.show('Saving failed.', 'error', 8000, { actions: [{ label: 'Retry now', run: run2 }], dedupeKey: 'scene:a' });
    const shown = live().filter(t => t.textContent!.includes('Saving failed.'));
    expect(shown).toHaveLength(2);
    for (const t of shown) t.querySelector<HTMLButtonElement>('.ow-toast-action')!.click();
    expect(other).toHaveBeenCalled();
    expect(run2).toHaveBeenCalled();
    expect(run1).not.toHaveBeenCalled();
  });

  it('the same problem with no buttons and no details stays on screen as it is, never shown again', () => {
    toasts.show('This file is read-only.', 'error', 8000, { dedupeKey: 'scene:a' });
    const first = live()[0];
    toasts.show('This file is read-only.', 'error', 8000, { dedupeKey: 'scene:a' });
    expect(live()).toEqual([first]);
    // with a button, the newer one still wins
    toasts.show('This file is read-only.', 'error', 8000, { actions: [{ label: 'Retry now', run: () => {} }], dedupeKey: 'scene:a' });
    expect(live()).toHaveLength(1);
    expect(live()[0]).not.toBe(first);
  });

  it('a toast kept because the same one was asked again starts its own time again', () => {
    toasts.show('This file is read-only.', 'error', 8000, { dedupeKey: 'scene:a' });
    const first = live()[0];
    vi.advanceTimersByTime(7000);
    toasts.show('This file is read-only.', 'error', 8000, { dedupeKey: 'scene:a' });
    vi.advanceTimersByTime(7000); // 14 s
    expect(live()).toEqual([first]);
    vi.advanceTimersByTime(1100); // 15.1 s, no further ask
    expect(live()).toHaveLength(0);
  });

  it('evicts plain toasts before sticky ones at the cap', () => {
    toasts.show('Sticky one.', 'error', 8000, { actions: [{ label: 'Retry now', run: () => {} }] });
    toasts.info('plain a');
    toasts.info('plain b');
    toasts.info('plain c');
    const texts = live().map(t => t.querySelector('.ow-toast-message')!.textContent);
    expect(texts).toContain('Sticky one.');
    expect(texts).not.toContain('plain a');
    expect(texts).toHaveLength(3);
  });

  it('problem() shows the sentence with its fixes, and nothing for a quiet problem', () => {
    toasts.problem({ sentence: '', quiet: true });
    expect(live()).toHaveLength(0);
    const run = vi.fn();
    toasts.problem({ sentence: 'Your disk is full.' }, { fixes: [{ label: 'Retry now', run }] });
    expect(live()[0].querySelector('.ow-toast-message')!.textContent).toBe('Your disk is full.');
    expect(live()[0].getAttribute('role')).toBe('alert');
  });

  // A phone pass: a tap fired the emulated mouseenter and
  // nothing left, so one tap pinned a toast for good.
  const pointer = (el: HTMLElement, type: string, pointerType: string) => {
    const e = new Event(type, { bubbles: type === 'pointerup' });
    Object.defineProperty(e, 'pointerType', { value: pointerType });
    el.dispatchEvent(e);
  };

  it('a mouse over a toast holds it, and it goes 2 s after the mouse leaves', () => {
    toasts.info('Hold me.');
    pointer(live()[0], 'pointerenter', 'mouse');
    vi.advanceTimersByTime(30_000);
    expect(live()).toHaveLength(1);
    pointer(live()[0], 'pointerleave', 'mouse');
    vi.advanceTimersByTime(2000);
    expect(live()).toHaveLength(0);
  });

  it('a finger never holds a toast, and a tap dismisses it', () => {
    toasts.info('Tap me.');
    pointer(live()[0], 'pointerenter', 'touch');
    vi.advanceTimersByTime(4000);
    expect(live()).toHaveLength(0);
    toasts.info('Tap me again.');
    pointer(live()[0], 'pointerup', 'touch');
    expect(live()).toHaveLength(0);
  });

  it('a toast that goes leaves the stack at once, so the one above never drops later under a press', () => {
    // The opening line, then the question 12 ms later, the order a world file already here makes;
    // then the opening line goes (here by a tap; in the app, when the open has its outcome).
    toasts.info('Opening the world file…', 4000);
    vi.advanceTimersByTime(12);
    toasts.show('This world is already in Atlas.', 'info', 12_000, { actions: [{ label: 'Open a copy beside it', run: () => {} }] });
    const all = () => Array.from(container.querySelectorAll<HTMLElement>('.ow-toast'));
    expect(all()).toHaveLength(2);
    pointer(all().find(t => t.textContent!.includes('Opening'))!, 'pointerup', 'touch');
    // No invisible place kept for a removal 300 ms later: the stack has its final shape now.
    expect(all()).toHaveLength(1);
    expect(all()[0].textContent).toContain('This world is already in Atlas.');
    // And the same for a toast whose time runs out.
    toasts.info('A plain line.', 1000);
    vi.advanceTimersByTime(1000);
    expect(all()).toHaveLength(1);
  });
});
