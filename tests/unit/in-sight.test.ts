/** What opens under a hand stands whole in sight, and a landed line keeps its room (1.172.0). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorldRegistryEntry } from '../../src/core/types';
import { keepDialogInSight, keepInSight, scrollToShow } from '../../src/ui/in-sight';

let landing: { state: string; progress: { done: number; total: number }; landed: Promise<void>; onProgress(f: (p: { done: number; total: number }) => void): () => void } | undefined;
vi.mock('../../src/store/land-behind', async real => ({ ...(await real<object>()), liveLanding: () => landing }));
let phone = false;
vi.mock('../../src/layout/narrow-layout', async real => ({ ...(await real<object>()), isNarrow: () => phone }));
const { buildLandingLine } = await import('../../src/middle/home-landing');

const box = (el: HTMLElement, at: () => { top: number; bottom: number }) => { el.getBoundingClientRect = () => ({ ...at(), left: 0, right: 300, width: 300, height: at().bottom - at().top, x: 0, y: at().top, toJSON() {} }) as DOMRect; };
class Seen extends EventTarget { offsetTop = 0; offsetLeft = 0; width = 390; height = 800; to(h: number): void { this.height = h; this.dispatchEvent(new Event('resize')); } }
afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; landing = undefined; });

describe('scrollToShow', () => {
  it('moves by as little as it takes, by nothing where all of it is seen, and to its top where it is taller', () => {
    const view = { top: 100, bottom: 700 };
    expect(scrollToShow(view, { top: 300, bottom: 500 })).toBe(0);
    expect(scrollToShow(view, { top: 600, bottom: 760 })).toBe(72);
    expect(scrollToShow(view, { top: 40, bottom: 200 })).toBe(-72);
    expect(scrollToShow(view, { top: 200, bottom: 1400 })).toBe(88);
  });
});

describe('keepInSight', () => {
  const stage = () => {
    const seen = new Seen();
    vi.stubGlobal('visualViewport', seen);
    const home = document.body.appendChild(document.createElement('div'));
    const list = home.appendChild(document.createElement('div'));
    box(home, () => ({ top: 50, bottom: 800 }));
    box(list, () => ({ top: 700 - home.scrollTop, bottom: 900 - home.scrollTop }));
    return { seen, home, list };
  };
  it('at once, again as the keyboard comes, and no more once the page is scrolled by hand or the box is gone', () => {
    const { seen, home, list } = stage();
    keepInSight(list, home);
    expect(home.scrollTop).toBe(112);
    seen.to(500);
    expect(home.scrollTop).toBe(412);
    home.dispatchEvent(new Event('touchmove'));
    home.scrollTop = 0;
    seen.to(480);
    expect(home.scrollTop).toBe(0);
    keepInSight(list, home);
    list.remove();
    home.scrollTop = 0;
    seen.to(460);
    expect(home.scrollTop).toBe(0);
  });
  it('a dialog fills what is seen, and the field typed in stays in sight', () => {
    const { seen } = stage();
    const overlay = document.body.appendChild(document.createElement('div'));
    const panel = overlay.appendChild(document.createElement('div'));
    const field = panel.appendChild(document.createElement('input'));
    box(panel, () => ({ top: 8, bottom: seen.height - 8 }));
    box(field, () => ({ top: 500 - panel.scrollTop, bottom: 540 - panel.scrollTop }));
    keepDialogInSight(overlay, panel);
    field.focus();
    seen.to(460);
    expect([overlay.style.top, overlay.style.height, panel.scrollTop]).toEqual(['0px', '460px', 100]);
    overlay.remove();
    seen.to(300);
    expect(overlay.style.height).toBe('460px');
  });
});

describe('the line of a landing world', () => {
  const entry = { id: 'w', where: 'browser', folder: { folder_name: 'f' } } as unknown as WorldRegistryEntry;
  it('keeps its room once it is over, through a redraw, as tall as it ever was; another world has none', async () => {
    let say: (p: { done: number; total: number }) => void = () => {};
    let land: () => void = () => {};
    landing = { state: 'landing', progress: { done: 1, total: 520 }, landed: new Promise<void>(r => { land = r; }), onProgress: f => { say = f; return () => {}; } };
    const room = { worldId: null, height: 0 };
    const line = document.body.appendChild(buildLandingLine(entry, room)!);
    let tall = 20;
    Object.defineProperty(line, 'offsetHeight', { get: () => tall });
    await Promise.resolve();
    expect(line.textContent).toContain('1 of 520 files');
    tall = 40;
    say({ done: 24, total: 520 });
    tall = 20;
    say({ done: 25, total: 520 });
    expect(line.style.minHeight).toBe('40px');
    landing.state = 'landed';
    land();
    await new Promise(r => setTimeout(r, 0));
    expect([line.isConnected, line.textContent, line.style.height, line.getAttribute('aria-hidden'), line.hasAttribute('role')]).toEqual([true, '', '40px', 'true', false]);
    const redrawn = buildLandingLine(entry, room)!;
    expect([redrawn.textContent, redrawn.style.height]).toEqual(['', '40px']);
    expect(buildLandingLine({ ...entry, id: 'other' } as WorldRegistryEntry, room)).toBeNull();
    // Home opened again: nothing stands there.
    expect(buildLandingLine(entry)).toBeNull();
  });
  it('on a phone the page closes over it once it is over', async () => {
    phone = true;
    try {
      let land: () => void = () => {};
      landing = { state: 'landing', progress: { done: 1, total: 520 }, landed: new Promise<void>(r => { land = r; }), onProgress: () => () => {} };
      const room = { worldId: null, height: 0 };
      const line = document.body.appendChild(buildLandingLine(entry, room)!);
      Object.defineProperty(line, 'offsetHeight', { get: () => 40 });
      await Promise.resolve();
      expect([line.hidden, room.height]).toEqual([false, 40]);
      land();
      await new Promise(r => setTimeout(r, 0));
      expect([line.isConnected, room.height]).toEqual([false, 0]);
    } finally { phone = false; }
  });
  it('a world of a few files says nothing and leaves no gap', async () => {
    let say: (p: { done: number; total: number }) => void = () => {}, land: () => void = () => {};
    landing = { state: 'landing', progress: { done: 0, total: 0 }, landed: new Promise<void>(r => { land = r; }), onProgress: f => { say = f; return () => {}; } };
    const room = { worldId: null, height: 0 };
    const line = document.body.appendChild(buildLandingLine(entry, room)!);
    Object.defineProperty(line, 'offsetHeight', { get: () => (line.hidden ? 0 : 20) });
    await Promise.resolve();
    expect(line.hidden).toBe(true);
    say({ done: 3, total: 40 });
    expect(line.hidden).toBe(true);
    land();
    await new Promise(r => setTimeout(r, 0));
    expect([line.isConnected, room.height]).toEqual([false, 0]);
  });
});
