/**
 * The hidden start (the owner's ruling, round B; LAUNCH.md's `hidden start`):
 * with OW_DESKTOP_HIDDEN=1 the test build's window is created, renders, is
 * reachable by the debugging port, is never shown and never takes the
 * foreground. Read from outside: the process's top-level windows by Win32,
 * the foreground window before and after, and in the page what a hidden
 * window could stop (animation frames, timers, a painted frame).
 */
import { test, expect } from 'playwright/test';
import { launchApp, sleep, VISIBLE } from '../lib/app';
import { appWindowsOf, foregroundWindow, windowsOf } from '../lib/windows';

test('the hidden start: the window renders and answers, never shown, never in front', async () => {
  test.skip(VISIBLE, 'this case reads the hidden start; OW_SUITE_VISIBLE=1 starts the app visible');
  const before = foregroundWindow();
  const app = await launchApp();
  try {
    const all = windowsOf(app.pid);
    console.log('top-level windows of the app:\n' + all.map(w => `  ${w.hwnd} ${w.cls} visible=${w.visible} minimized=${w.minimized} rect=${w.rect} exstyle=0x${w.exStyle.toString(16)} "${w.title}"`).join('\n'));
    const mine = appWindowsOf(app.pid);
    expect(mine.length, 'the app window is found').toBeGreaterThan(0);
    for (const w of mine) expect(w.visible, `the app's window ${w.hwnd} shown`).toBe(false);
    // tao's event target and the single-instance plugin's window are message windows of every
    // build: layered and transparent (nothing painted), tool windows (no taskbar button), never activated
    const MESSAGE_ONLY = 0x08000000 | 0x00080000 | 0x00000080 | 0x00000020;
    for (const w of all.filter(w => !mine.includes(w) && w.visible)) {
      expect((w.exStyle & MESSAGE_ONLY) >>> 0, `window ${w.hwnd} (${w.cls}) is shown and could be seen`).toBe(MESSAGE_ONLY >>> 0);
    }
    // the page renders: Atlas's own first screen is drawn, frames and timers run
    await app.page.waitForSelector('#app *', { timeout: 30000 });
    const r = await app.page.evaluate(async () => {
      let frames = 0;
      const stop = performance.now() + 1000;
      await new Promise<void>(res => { const f = () => { frames++; if (performance.now() < stop) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); });
      let ticks = 0;
      const t0 = performance.now();
      await new Promise<void>(res => { const tick = () => { ticks++; if (ticks < 20) setTimeout(tick, 10); else res(); }; setTimeout(tick, 10); });
      const box = document.querySelector('#app')!.getBoundingClientRect();
      return { visibility: document.visibilityState, hidden: document.hidden, frames, timerMs: performance.now() - t0, width: box.width, height: box.height, text: (document.body.innerText || '').slice(0, 80) };
    });
    console.log('in the page:', JSON.stringify(r));
    const shot = await app.page.screenshot({ timeout: 15000 });
    console.log('a painted frame:', shot.length, 'bytes');
    expect(r.frames, 'animation frames run').toBeGreaterThan(20);
    expect(r.timerMs, 'twenty 10 ms timers within 2 s').toBeLessThan(2000);
    expect(r.width).toBeGreaterThan(100);
    expect(r.text.length).toBeGreaterThan(0);
    expect(shot.length).toBeGreaterThan(5000);
    await sleep(500);
    const after = foregroundWindow();
    expect(mine.map(w => w.hwnd)).not.toContain(after);
    expect(after, 'the foreground stayed where it was').toBe(before);
    for (const w of appWindowsOf(app.pid)) expect(w.visible, `the app's window ${w.hwnd} shown later`).toBe(false);
  } finally {
    const code = await app.close().catch(async (e) => { await app.kill(); throw e; });
    expect(code).toBe(0);
  }
});
