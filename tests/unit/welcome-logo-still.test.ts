/**
 * The landing's logo video in the desktop app: where its web view cannot play it (WebKitGTK on
 * Linux refuses the app's own scheme), the video's error sets a poster, a still of the logo, so the
 * first screen shows the mark instead of an empty square. Where the video plays there is no error
 * and no poster; the web build never sets one.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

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

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  document.body.innerHTML = '';
});

describe('the logo still on the first screen', () => {
  it('the app: the video errors, the poster is the still', async () => {
    const video = await landing(true);
    expect(video.getAttribute('poster')).toBeNull();
    video.dispatchEvent(new Event('error'));
    expect(video.getAttribute('poster')).toBe('/ow-logo-still.webp');
  });

  it('the app: a video that plays (no error) gets no poster', async () => {
    const video = await landing(true);
    video.dispatchEvent(new Event('playing'));
    expect(video.getAttribute('poster')).toBeNull();
  });

  it('the web build never sets one, even on an error', async () => {
    const video = await landing(false);
    video.dispatchEvent(new Event('error'));
    expect(video.getAttribute('poster')).toBeNull();
  });
});
