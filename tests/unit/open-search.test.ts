/**
 * What is typed after Ctrl+K and before the search box stands goes into the box (`src/ui/open-search.ts`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const opened = vi.fn();

vi.mock('../../src/ui/command-palette', () => ({ openCommandPalette: (typed: string) => opened(typed) }));

const key = (k: string, init: KeyboardEventInit = {}): KeyboardEvent => {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init });
  (document.activeElement ?? document.body).dispatchEvent(e);
  return e;
};
const type = (word: string) => { for (const k of word) key(k); };
const shortcut = vi.fn();

describe('openSearch', () => {
  let openSearch: () => void;
  beforeEach(async () => {
    opened.mockClear(); shortcut.mockClear();
    ({ openSearch } = await import('../../src/ui/open-search'));
    document.addEventListener('keydown', shortcut);
  });
  afterEach(() => {
    document.removeEventListener('keydown', shortcut);
    document.body.innerHTML = '';
  });
  const stands = () => vi.waitFor(() => expect(opened).toHaveBeenCalled());
  const settled = () => new Promise(r => setTimeout(r, 20));

  it('the letters stand in the box, and no shortcut and no field saw them', async () => {
    document.body.innerHTML = '<textarea></textarea>';
    document.querySelector('textarea')!.focus();
    openSearch();
    const e = key('E');
    type('dmonf');
    key('Backspace');
    key('d');
    key('Enter');
    expect(e.defaultPrevented).toBe(true);
    await stands();
    expect(opened).toHaveBeenCalledExactlyOnceWith('Edmond');
    expect(shortcut).not.toHaveBeenCalled();
    await settled();
    key('n');
    expect(shortcut).toHaveBeenCalledOnce();
  });

  it('a second press opens no second box, and Ctrl with a key stays the browser\'s', async () => {
    openSearch();
    openSearch();
    expect(key('r', { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(key('F5').defaultPrevented).toBe(false);
    expect(key('Shift').defaultPrevented).toBe(false);
    await stands();
    await settled();
    expect(opened).toHaveBeenCalledExactlyOnceWith('');
  });

  it('AltGr writes its letter; an emoji is one letter, and one Backspace', async () => {
    openSearch();
    const at = new KeyboardEvent('keydown', { key: '@', ctrlKey: true, altKey: true, modifierAltGraph: true, bubbles: true, cancelable: true });
    document.body.dispatchEvent(at);
    key('🌊'); key('🌊'); key('Backspace');
    await stands();
    expect(opened).toHaveBeenCalledExactlyOnceWith('@🌊');
  });

  it('Escape calls it off: no box comes, and the next press opens one again', async () => {
    openSearch();
    key('a');
    key('Escape');
    key('b');
    expect(shortcut).toHaveBeenCalledOnce();
    await settled();
    expect(opened).not.toHaveBeenCalled();
    openSearch();
    await stands();
    expect(opened).toHaveBeenCalledExactlyOnceWith('');
  });
});
