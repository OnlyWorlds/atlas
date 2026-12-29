/**
 * The first screen's logo under reduced motion (`prefers-reduced-motion: reduce`, emulated): it
 * never plays and rests on the logo's still, its poster, never on the video's first frame, which is
 * solid black. Read in the page (no autoplay, paused at 0, the still as the poster and served), then
 * from a picture of the logo as drawn: the logo's own pixels stand out from the page behind it (a
 * black frame on the black page would not). The pictures are attached to the report.
 */

import { test, expect, type Page } from '@playwright/test';

async function freshBoot(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.evaluate(async () => { await (window as any).__atlasTestApi.resetAll(); });
  await page.goto('/');
  await page.waitForSelector('video.atlas-landing-sigil');
}

async function logoDrawn(page: Page, logo: Buffer): Promise<{ width: number; height: number; bg: number[]; standing: number; share: number }> {
  // the logo as drawn: its pixels against the page's own colour (a corner of the crop, outside the
  // round mark), decoded by the browser from the picture's bytes
  return page.evaluate(async (bytes: number[]) => {
    const bmp = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/png' }));
    const c = document.createElement('canvas');
    c.width = bmp.width;
    c.height = bmp.height;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(bmp, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    const bg = [d[0], d[1], d[2]];
    let standing = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (Math.max(Math.abs(d[i] - bg[0]), Math.abs(d[i + 1] - bg[1]), Math.abs(d[i + 2] - bg[2])) > 60) standing++;
    }
    return { width: c.width, height: c.height, bg, standing, share: standing / (c.width * c.height) };
  }, [...logo]);
}

test('reduced motion: the logo stands on its still, not on a black first frame', async ({ page }, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await freshBoot(page);
  // long enough for a playing video to have moved on
  await page.waitForTimeout(2500);
  const read = await page.evaluate(async () => {
    const v = document.querySelector<HTMLVideoElement>('video.atlas-landing-sigil')!;
    const poster = v.getAttribute('poster');
    const served = poster ? await fetch(poster).then(r => ({ ok: r.ok, type: r.headers.get('content-type') })) : null;
    return { reduce: matchMedia('(prefers-reduced-motion: reduce)').matches, autoplay: v.autoplay, paused: v.paused, currentTime: v.currentTime, poster, served };
  });
  expect(read.reduce).toBe(true);
  expect(read.autoplay).toBe(false);
  expect(read.paused).toBe(true);
  expect(read.currentTime).toBe(0);
  expect(read.poster).toBe('/ow-logo-still.webp');
  expect(read.served?.ok, 'the web build serves the still').toBe(true);
  expect(read.served?.type ?? '').toContain('image/webp');

  const landing = await page.screenshot();
  await testInfo.attach('web-landing-reduced-motion.png', { body: landing, contentType: 'image/png' });
  const logo = await page.locator('video.atlas-landing-sigil').screenshot();
  await testInfo.attach('web-landing-reduced-motion-logo.png', { body: logo, contentType: 'image/png' });
  const drawn = await logoDrawn(page, logo);
  console.log(`reduced motion, the logo as drawn: ${JSON.stringify(drawn)}`);
  expect(drawn.share, 'the logo stands out from the page (not a black frame)').toBeGreaterThan(0.05);
});

test('stopped by the browser and not by the person: the logo rests on its still @firefox', async ({ page }) => {
  await freshBoot(page);
  await page.waitForFunction(() => document.querySelector<HTMLVideoElement>('video.atlas-landing-sigil')!.currentTime > 0.3, null, { timeout: 5000 }).catch(() => {}); // an engine without the film's codec never starts it: the same still
  await page.evaluate(() => { const v = document.querySelector<HTMLVideoElement>('video.atlas-landing-sigil')!; v.pause(); v.currentTime = 0; });
  await expect(page.locator('video.atlas-landing-sigil')).toHaveAttribute('poster', '/ow-logo-still.webp');
  // looked at, not read off the attribute: with the poster set, Safari's engine still drew the black frame
  await expect.poll(async () => (await logoDrawn(page, await page.locator('video.atlas-landing-sigil').screenshot())).share).toBeGreaterThan(0.05);
});
