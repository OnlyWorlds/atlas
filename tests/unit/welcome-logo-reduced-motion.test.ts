/**
 * The landing's logo under reduced motion (`prefers-reduced-motion: reduce`, the person's own
 * setting): it never plays, and it rests on the logo's still (its poster), on the web and in the
 * desktop app alike: the video's first frame is black. The setting is followed while the landing is
 * open: set, the logo stops on its still; cleared, it plays again. Without the setting nothing
 * changes.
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

let unmountLast: (() => void) | null = null;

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
  unmountLast = mountWelcomePanel(host);
  const video = host.querySelector<HTMLVideoElement>('video.atlas-landing-sigil');
  expect(video, 'the landing draws its logo video').not.toBeNull();
  return video!;
}

describe('the logo under reduced motion', () => {
  it('the web, reduced motion set: no autoplay, paused at 0, never started, on the still', async () => {
    reduce = true;
    const video = await landing(false);
    expect(video.autoplay).toBe(false);
    expect(paused).toHaveBeenCalled();
    expect(played).not.toHaveBeenCalled();
    expect(video.currentTime).toBe(0);
    expect(video.getAttribute('poster')).toBe('/ow-logo-still.webp');
    expect(loaded, 'a video that never played needs no reload').not.toHaveBeenCalled();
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

  it('the web, set while it plays: paused, on the still, reloaded so the still shows', async () => {
    const video = await landing(false);
    Object.defineProperty(video, 'currentTime', { configurable: true, writable: true, value: 3 });
    setReduce(true);
    expect(paused).toHaveBeenCalledTimes(1);
    expect(video.autoplay).toBe(false);
    expect(video.getAttribute('poster')).toBe('/ow-logo-still.webp');
    expect(loaded).toHaveBeenCalledTimes(1);
    expect(played).not.toHaveBeenCalled();
  });

  it('refused a start, it rests on its still after three seconds; one that plays is left alone', async () => {
    vi.useFakeTimers();
    try {
      const video = await landing(false); // jsdom's video never plays: `paused` stays true
      vi.advanceTimersByTime(2900);
      expect(video.getAttribute('poster')).toBeNull();
      vi.advanceTimersByTime(200);
      expect(video.getAttribute('poster')).toBe('/ow-logo-still.webp');
      expect(video.autoplay).toBe(false);
      const plays = await landing(false);
      Object.defineProperty(plays, 'paused', { configurable: true, value: false });
      vi.advanceTimersByTime(5000);
      expect(plays.getAttribute('poster')).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it('stopped after a round, it rests on its still, once; a tab in the background waits till it is seen', async () => {
    vi.useFakeTimers();
    try {
      const video = await landing(false);
      let stands = false, hidden = false;
      Object.defineProperty(video, 'paused', { configurable: true, get: () => stands });
      Object.defineProperty(video, 'currentTime', { configurable: true, writable: true, value: 4 });
      vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
      vi.advanceTimersByTime(5000);
      hidden = stands = true;
      video.dispatchEvent(new Event('pause'));
      vi.advanceTimersByTime(5000);
      expect(video.getAttribute('poster')).toBeNull();
      hidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
      vi.advanceTimersByTime(800);
      expect(video.getAttribute('poster')).toBe('/ow-logo-still.webp');
      expect(loaded).toHaveBeenCalledTimes(1);
      video.dispatchEvent(new Event('pause')); // the reload's own
      vi.advanceTimersByTime(800);
      expect(loaded).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });

  it('a landing that is gone stops listening at the next change', async () => {
    await landing(false);
    expect(listeners.length).toBeGreaterThan(0);
    document.body.innerHTML = '';
    setReduce(true);
    expect(listeners.length).toBe(0);
    expect(paused).not.toHaveBeenCalled();
  });

  it('leaving the landing removes its listener at once, and a landing mounted again holds one', async () => {
    await landing(false);
    expect(listeners.length).toBe(1);
    unmountLast!();
    expect(listeners.length, 'the unmount removes it with no change of the setting').toBe(0);
    document.body.innerHTML = '';
    await landing(false);
    expect(listeners.length).toBe(1);
  });

  it('a video that has played but stands at 0 (a loop back at its start) is reloaded, so the still shows, not the black frame', async () => {
    const video = await landing(false);
    Object.defineProperty(video, 'played', { configurable: true, value: { length: 1 } });
    setReduce(true);
    expect(video.currentTime).toBe(0);
    expect(loaded).toHaveBeenCalledTimes(1);
    expect(video.getAttribute('poster')).toBe('/ow-logo-still.webp');
  });
});
