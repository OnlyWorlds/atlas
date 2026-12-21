/**
 * What a screen reader hears of a download (`src/ui/loading-overlay.ts`): the
 * title and the first line, each new kind of line once, never a count ticking
 * on, and nothing after the close.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SAY_FIRST_AFTER_MS, showLoadingOverlay } from '../../src/ui/loading-overlay';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); document.body.innerHTML = ''; });

describe('the overlay says itself', () => {
  it('says the title with the line, a wait and its length, the download again after it, and the opening', () => {
    const overlay = showLoadingOverlay('Downloading Sikelia');
    const region = document.querySelector<HTMLElement>('[data-role="loading-said"]')!;
    const heard: string[] = [];
    let last = '';
    const hear = () => { if (region.textContent !== last) heard.push(last = region.textContent!); };
    expect(region.getAttribute('role')).toBe('status');
    expect(region.textContent).toBe(''); // in the page, empty, before any word goes in
    overlay.update('Asking OnlyWorlds for it…'); hear();
    vi.advanceTimersByTime(SAY_FIRST_AFTER_MS); hear();
    for (const n of [1000, 2000, 12000]) { overlay.update(`Downloading ${n} of 21813 elements…`); hear(); }
    overlay.update('OnlyWorlds asked Atlas to wait 45 seconds.'); hear();
    overlay.update('Downloading 12000 of 21813 elements…'); hear();
    overlay.update('Downloading 21813 of 21813 elements…'); hear();
    overlay.update('Opening Sikelia…'); hear();
    expect(heard).toEqual([
      'Downloading Sikelia. Asking OnlyWorlds for it…',
      'Downloading 1000 of 21813 elements…',
      'OnlyWorlds asked Atlas to wait 45 seconds.',
      'Downloading 12000 of 21813 elements…',
      'Opening Sikelia…',
    ]);
    // What is seen moves with every count.
    expect(document.querySelector('[data-role="loading-status"]')!.textContent).toBe('Opening Sikelia…');
  });

  it('a type named in turn is one line, and an overlay closed at once says nothing', () => {
    const overlay = showLoadingOverlay('Opening Emberwatch');
    vi.advanceTimersByTime(SAY_FIRST_AFTER_MS);
    const region = document.querySelector<HTMLElement>('[data-role="loading-said"]')!;
    expect(region.textContent).toBe('Opening Emberwatch');
    overlay.update('Finding elements · character…');
    overlay.update('Finding elements · location…');
    expect(region.textContent).toBe('Finding elements · character…');
    const brief = showLoadingOverlay('Opening Moppetopia');
    const its = document.querySelectorAll<HTMLElement>('[data-role="loading-said"]')[1];
    brief.close();
    vi.advanceTimersByTime(SAY_FIRST_AFTER_MS);
    expect(its.textContent).toBe('');
  });
});
