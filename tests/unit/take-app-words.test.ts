/**
 * The take door's words in the desktop app: the world goes into the person's
 * OnlyWorlds folder there, so no line says "this browser"; the web build keeps
 * its own lines.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { takeCardLine } from '../../src/setup/take-door';
import { TAKE_WORDS } from '../../src/ui/open-world-file';

afterEach(() => { vi.unstubAllEnvs(); });

describe('the take in the desktop app', () => {
  it('the card and the opened line name its folder, never this browser', () => {
    vi.stubEnv('VITE_ATLAS_SHELL', '1');
    const lines = [takeCardLine('X'), TAKE_WORDS.opened('X')];
    expect(lines).toEqual([
      'A link carries a world named "X". It opens as a new world of your own, in your OnlyWorlds folder.',
      'Opened "X" from the link. It lives in your OnlyWorlds folder, as a new world of your own.',
    ]);
    for (const l of lines) expect(l).not.toMatch(/browser/);
  });

  it('the web build says this browser', () => {
    vi.stubEnv('VITE_ATLAS_SHELL', '');
    expect(takeCardLine('X')).toBe('A link carries a world named "X". It opens as a new world of your own, in this browser.');
    expect(TAKE_WORDS.opened('X')).toBe('Opened "X" from the link. It lives in this browser, as a new world of your own.');
  });
});
