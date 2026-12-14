/**
 * The landing's logo under reduced motion (`prefers-reduced-motion: reduce`, the person's own
 * setting): it never plays. On the web it stands paused at its first frame; in the desktop app on
 * the still the app sets as its poster. The setting is followed while the landing is open: set, the
 * logo stops; cleared, it plays again. Without the setting nothing changes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let reduce = false;
let listeners: Array<() => void> = [];
const played = vi.fn();
const paused = vi.fn();
const loaded = vi.fn();

function setReduce(v: boolean): void {
  reduce = v;
  for (const l of [...listeners]) l();
}

beforeEach(() => {
  reduce = false;
  listeners = [];
  played.mockReset();
  paused.mockReset();
  loaded.mockReset();
  vi.stubGlobal('matchMedia', (q: string) => ({
    media: q,
    get matches() { return q === '(prefers-reduced-motion: reduce)' ? reduce : false; },
    addEventListener: (_: string, l: () => void) => { if (q === '(prefers-reduced-motion: reduce)') listeners.push(l); },
    removeEventListener: (_: string, l: () => void) => { listeners = listeners.filter(x => x !== l); },
  }));
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function () { played(); return Promise.resolve(); });
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function () { paused(); });
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(function () { loaded(); });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
  document.body.innerHTML = '';
});

async function landing(shell: boolean): Promise<HTMLVideoElement> {
  vi.stubEnv('VITE_ATLAS_SHELL', shell ? '1' : '');
  vi.resetModules();
  const { patchSlice } = await import('../../src/core/state');
  const { defaultRegistry } = await import('../../src/core/types');
  const { mountWelcomePanel } = await import('../../src/middle/welcome-panel');
  patchSlice('registry', { ...defaultRegistry(), worlds: [] });
  patchSlice('atlasRoot', null);
  patchSlice('active', null);
  const host = document.createElement('div');
  document.body.appendChild(host);
  mountWelcomePanel(host);
  const video = host.querySelector<HTMLVideoElement>('video.atlas-landing-sigil');
  expect(video, 'the landing draws its logo video').not.toBeNull();
  return video!;
}

describe('the logo under reduced motion', () => {
  it('the web, reduced motion set: no autoplay, paused, no poster (its first frame)', async () => {
    reduce = true;
    const video = await landing(false);
    expect(video.autoplay).toBe(false);
    expect(paused).toHaveBeenCalled();
    expect(played).not.toHaveBeenCalled();
    expect(video.getAttribute('poster')).toBeNull();
  });

  it('the web, reduced motion not set: it autoplays as before, nothing paused', async () => {
    const video = await landing(false);
    expect(video.autoplay).toBe(true);
    expect(paused).not.toHaveBeenCalled();
    expect(video.getAttribute('poster')).toBeNull();
  });

  it('the app, reduced motion set: no autoplay, paused, on the still', async () => {
    reduce = true;
    const video = await landing(true);
    expect(video.autoplay).toBe(false);
    expect(paused).toHaveBeenCalled();
    expect(video.getAttribute('poster')).toBe('/ow-logo-still.webp');
  });

  it('the app, reduced motion not set: it autoplays, no poster until an error', async () => {
    const video = await landing(true);
    expect(video.autoplay).toBe(true);
    expect(video.getAttribute('poster')).toBeNull();
  });

  it('set while the landing is open: the logo stops (the app back to its still); cleared: it plays again', async () => {
    const video = await landing(true);
    Object.defineProperty(video, 'currentTime', { configurable: true, writable: true, value: 2.5 });
    setReduce(true);
    expect(video.autoplay).toBe(false);
    expect(paused).toHaveBeenCalledTimes(1);
    expect(video.getAttribute('poster')).toBe('/ow-logo-still.webp');
    expect(loaded, 'a video that played is reloaded so its poster shows').toHaveBeenCalledTimes(1);
    setReduce(false);
    expect(video.autoplay).toBe(true);
    expect(played).toHaveBeenCalledTimes(1);
  });

  it('the web, set while it plays: paused and back to its first frame', async () => {
    const video = await landing(false);
    Object.defineProperty(video, 'currentTime', { configurable: true, writable: true, value: 3 });
    setReduce(true);
    expect(paused).toHaveBeenCalledTimes(1);
    expect(video.currentTime).toBe(0);
    expect(loaded).not.toHaveBeenCalled();
  });

  it('a landing that is gone stops listening at the next change', async () => {
    await landing(false);
    expect(listeners.length).toBeGreaterThan(0);
    document.body.innerHTML = '';
    setReduce(true);
    expect(listeners.length).toBe(0);
    expect(paused).not.toHaveBeenCalled();
  });
});
