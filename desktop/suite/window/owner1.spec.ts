/**
 * The owner's visible run 1 (OWNER-RUN-1.md), what a hidden window can show of it.
 *
 * M1: after the window was minimized and restored, every press through the door was refused
 * `not_running` while the panel still read Running and still took the service's events. The hidden
 * window cannot be minimized without being shown, so the test build's switch `OW_DESKTOP_TEST_DRAWN`
 * stands in: a file holding `0` or `1`, each change taken by the road a minimize or a restore takes
 * (`place` → `set_drawn`). Every press road is then answered: Read it again, an answer, Disconnect,
 * Stop and Start; after more than one flip, and with a flip (two) while a press waits. The waiting
 * press is a Stop held by the service's own pause point (`OW_SERVICE_PAUSE=state-temp-written`)
 * until the test lets it go; every other save is let go at once.
 */
import { test, expect } from 'playwright/test';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sandbox, openWindow, closeAll, panelState, waitLook, sees, homeFolder, openGrantInAtlas, windowHandle, viewRects, ps, H, ready, cleanupAll, type Win, type Sandbox } from './lib';

test.beforeAll(ready);
test.afterEach(cleanupAll);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The page's met codes: an error code of a press that is released with nothing said (§2g). */
const met = async (w: Win): Promise<string[]> => w.chrome.evaluate(() => [...((window as any).__owMetCodes as Set<string>)]);

async function noRefusal(w: Win, where: string) {
  expect((await met(w)).filter((c) => c.endsWith(':not_running')), `presses refused not_running (${where})`).toEqual([]);
}

/** The service's saves held at their pause point only while `held`; else each let go at once. */
function pauses(sb: Sandbox) {
  const go = join(sb.data, 'go-state-temp-written');
  const s = { held: false, timer: undefined as NodeJS.Timeout | undefined };
  s.timer = setInterval(() => {
    if (!s.held && !existsSync(go)) {
      try { writeFileSync(go, ''); } catch { /* the service took it as it was written */ }
    }
  }, 30);
  return {
    hold() { s.held = true; rmSync(go, { force: true }); },
    release() { s.held = false; writeFileSync(go, ''); },
    end() { clearInterval(s.timer); },
  };
}

async function withDrawn(name: string, f: (w: Win, sb: Sandbox, flip: (v: 0 | 1) => Promise<void>, p: ReturnType<typeof pauses>) => Promise<void>) {
  const sb = sandbox(name, { OW_SERVICE_PAUSE: 'state-temp-written' });
  const p = pauses(sb);
  const switchFile = join(sb.dir, 'drawn');
  mkdirSync(sb.dir, { recursive: true });
  writeFileSync(switchFile, '1');
  const grant = homeFolder(sb);
  let w: Win | null = null;
  try {
    // the gate of leg 8's three switches, each a file that is absent until a case writes it
    w = await openWindow(sb, { grant, env: { OW_DESKTOP_TEST_DRAWN: switchFile, OW_DESKTOP_TEST_HOLD_HELLO: join(sb.dir, 'hold-hello'), OW_DESKTOP_TEST_REFUSE_CONNECT: join(sb.dir, 'refuse-connect'), OW_DESKTOP_TEST_HOLD_CONNECT: join(sb.dir, 'hold-connect') } });
    await openGrantInAtlas(w.atlas, grant);
    await expect.poll(async () => (await panelState(w!.chrome)).open?.world?.state, { timeout: 90000 }).toBe('ready');
    // a flip is taken within the switch's 40 ms look; 300 ms is ample, and no wait for the new
    // subscription is made: a press in the hand-over is a road of its own
    const flip = async (v: 0 | 1) => { writeFileSync(switchFile, String(v)); await sleep(300); };
    await f(w, sb, flip, p);
  } finally {
    p.end();
    await closeAll(w, sb);
  }
}

/** Read it again: the world's snapshot_at moves. */
async function reread(w: Win, sb: Sandbox) {
  const before = H.verb(sb, ['worlds']).json.worlds.find((x: any) => x.folder && x.name === 'Practice').snapshot_at;
  await sleep(1100);
  // the press is the panel's problem line's; with no problem standing, the page's own call (the same road)
  const r = await w.chrome.evaluate(async (id) => { try { await (window as any).__TAURI_INTERNALS__.invoke('panel_reread', { world: id }); return 'ok'; } catch (e: any) { return e?.code ?? String(e); } }, (await panelState(w.chrome)).open.world.id);
  expect(r, 'panel_reread').toBe('ok');
  await expect.poll(() => H.verb(sb, ['worlds']).json.worlds.find((x: any) => x.folder && x.name === 'Practice')?.snapshot_at, { timeout: 30000, message: 'snapshot_at moves' }).not.toBe(before);
}

/** A question answered Allow by its press, then that attachment's Disconnect by its press. */
async function answerAndDisconnect(w: Win, sb: Sandbox) {
  const b = new H.Bridge(sb);
  try {
    await b.init('claude-code', '2.1.4');
    const ask = b.tool('get_me', {});
    await sees(w.chrome, ['Claude Code wants to read Practice.']);
    await w.chrome.waitForTimeout(350); // a question's presses take no press for 300 ms
    await w.chrome.locator('[data-a="allow"]').first().click();
    const r = await Promise.race([ask, sleep(30000).then(() => 'no answer in 30 s')]);
    expect(JSON.stringify(r)).not.toMatch(/no answer in 30 s|OnlyWorlds is asking/);
    const cc = H.verb(sb, ['attachments']).json.attachments.find((a: any) => a.name === 'claude-code' && !a.disconnected);
    await w.chrome.locator(`[data-a="orow"][data-v="${cc.id}"]`).click();
    await w.chrome.locator(`[data-a="disconnect"][data-v="${cc.id}"]`).click();
    await expect.poll(() => H.verb(sb, ['attachments']).json.attachments.some((a: any) => a.id === cc.id), { timeout: 20000, message: 'Disconnect lands' }).toBe(false);
  } finally {
    await b.close().catch(() => {});
  }
}

async function stopAndStart(w: Win, sb: Sandbox) {
  await w.chrome.locator('[data-a="stop"]').click();
  await w.chrome.locator('[data-a="stopyes"]').click();
  await waitLook(w, 'stopped');
  expect(H.verb(sb, ['status']).json.state).toBe('stopped');
  await w.chrome.locator('[data-a="start"]').click();
  await waitLook(w, 'on');
  expect(H.verb(sb, ['status']).json.state).toBe('on');
}

test('M1: drawn flipped (minimized and restored), more than once: every press road is answered', async () => {
  await withDrawn('m1a', async (w, sb, flip) => {
    // a first road before any flip: the app works
    await reread(w, sb);
    await noRefusal(w, 'before any flip');
    const sub0 = (await panelState(w.chrome)).sub;
    // minimized: the roads that need no question are answered while it is not drawn
    await flip(0);
    await reread(w, sb);
    await noRefusal(w, 'minimized');
    // restored: every road
    await flip(1);
    await reread(w, sb);
    await answerAndDisconnect(w, sb);
    await stopAndStart(w, sb);
    await noRefusal(w, 'after one minimize and restore');
    // and again, twice more, quickly: each flip makes the subscription again (§2c)
    for (let i = 0; i < 2; i++) { await flip(0); await flip(1); }
    await reread(w, sb);
    await answerAndDisconnect(w, sb);
    await stopAndStart(w, sb);
    await noRefusal(w, 'after three minimizes and restores');
    expect((await panelState(w.chrome)).sub, 'a subscription made again for each flip').toBeGreaterThanOrEqual(sub0 + 6);
    expect((await panelState(w.chrome)).service.look).toBe('on');
    // the test build writes each change of drawn, so a visible run can tell what flipped it
    const log = readFileSync(join(w.app.dataDir, 'drawn.log'), 'utf8').trim().split(/\r?\n/);
    expect(log.map((l) => / drawn=(true|false) /.exec(l)?.[1])).toEqual(['false', 'true', 'false', 'true', 'false', 'true']);
  });
});

test('M1: a flip while a press waits: the press is answered, and every road after it', async () => {
  await withDrawn('m1b', async (w, sb, flip, p) => {
    // Stop held by the service at its save: the press waits for its answer
    p.hold();
    await w.chrome.locator('[data-a="stop"]').click();
    await w.chrome.locator('[data-a="stopyes"]').click();
    await sleep(500);
    expect((await panelState(w.chrome)).service.look, 'Stop is waiting').toBe('on');
    // minimized and restored while it waits
    await flip(0);
    await flip(1);
    p.release();
    await waitLook(w, 'stopped');
    expect(H.verb(sb, ['status']).json.state).toBe('stopped');
    await noRefusal(w, 'the waiting Stop');
    // Start, then every road
    await w.chrome.locator('[data-a="start"]').click();
    await waitLook(w, 'on');
    await reread(w, sb);
    await answerAndDisconnect(w, sb);
    await noRefusal(w, 'after the flip while a press waited');
    // a press sent in the hand-over itself: Read it again pressed at the very moment of a flip
    const id = (await panelState(w.chrome)).open.world.id;
    writeFileSync(join(sb.dir, 'drawn'), '0');
    const during = await w.chrome.evaluate(async (wid) => { try { await (window as any).__TAURI_INTERNALS__.invoke('panel_reread', { world: wid }); return 'ok'; } catch (e: any) { return e?.code ?? String(e); } }, id);
    await sleep(300);
    expect(during, 'Read it again pressed as the window was minimized').toBe('ok');
    await flip(1);
    await stopAndStart(w, sb);
    await noRefusal(w, 'at the end');
  });
});

/** Read it again by the page's own call, timed: its answer's code (`ok`) and how long it took. */
async function rereadTimed(w: Win): Promise<{ r: string; took: number }> {
  const id = (await panelState(w.chrome)).open.world.id;
  const t0 = Date.now();
  const r = await w.chrome.evaluate(async (wid) => { try { await (window as any).__TAURI_INTERNALS__.invoke('panel_reread', { world: wid }); return 'ok'; } catch (e: any) { return e?.code ?? String(e); } }, id);
  return { r, took: Date.now() - t0 };
}

/**
 * S-1 (the gate of leg 8): a press that waited out a hand-over reaches the new connection after
 * that connection's hello. The gap between the new connection's `sender` being published and its
 * hello being queued was microseconds wide; the test build's `OW_DESKTOP_TEST_HOLD_HELLO` holds every
 * new connection 3 s just before its hello is queued, and the press is pressed in that hold. Queued
 * first, the press's line would be the service's first line, and the service closes a connection
 * whose first line is not its hello: the press answered "The service went away".
 */
test('S-1 (gate of leg 8): a press pressed into a hand-over\'s gap is sent after the new connection\'s hello', async () => {
  await withDrawn('g8s1', async (w, sb, flip) => {
    const hold = join(sb.dir, 'hold-hello');
    writeFileSync(hold, '3000');
    // minimized: the hand-over's new connection is made, then held before its hello
    await flip(0);
    const { r, took } = await rereadTimed(w);
    rmSync(hold, { force: true });
    expect(r, 'Read it again pressed in the hand-over').toBe('ok');
    expect(took, 'the press waited for the new connection (it was pressed in the gap, not on the old one)').toBeGreaterThan(1500);
    await noRefusal(w, 'the press in the gap');
    expect((await panelState(w.chrome)).service.look).toBe('on');
    // and every road after it, restored
    await flip(1);
    await reread(w, sb);
    await stopAndStart(w, sb);
    await noRefusal(w, 'after the press in the gap');
  });
});

/**
 * N1 (the gate of leg 8): an answer is tagged with the run that gave it. A press that waits out a
 * hand-over, a connection ended and a connection made again to a new run is answered by the new
 * run, so its `started` is the new run's, not the one the door held when it was pressed (the page
 * drops an answer whose `started` is not its door's). The hand-over's connect is held 5 s before
 * it opens the pipe (`OW_DESKTOP_TEST_HOLD_CONNECT`); meanwhile the service is quit and a new one
 * started, so the connection is made to the new run with the press still waiting.
 */
test('N1 (gate of leg 8): a press answered by a new run after a hand-over is tagged with that run\'s started', async () => {
  await withDrawn('g8n1', async (w, sb, flip) => {
    const old = (await panelState(w.chrome)).door.started;
    const hold = join(sb.dir, 'hold-connect');
    writeFileSync(hold, '5000');
    await flip(0);
    const id = (await panelState(w.chrome)).open.world.id;
    const pressed = w.chrome.evaluate(async (wid) => { try { return await (window as any).__TAURI_INTERNALS__.invoke('panel_record', { world: wid, limit: 1 }); } catch (e: any) { return { error: e?.code ?? String(e) }; } }, id);
    H.verb(sb, ['quit']);
    // the old run gone before the new one is started (quit answers before its run ends)
    for (const end = Date.now() + 3000; Date.now() < end && H.verb(sb, ['status']).json.state !== 'not_running';) await sleep(50);
    expect(H.verb(sb, ['start']).json.started, 'a new run started').not.toBe(old);
    rmSync(hold, { force: true });
    const r: any = await pressed;
    expect(r.error, 'the record read waited across the new run').toBeUndefined();
    await waitLook(w, 'on');
    const now = (await panelState(w.chrome)).door.started;
    expect(now, 'a new run').not.toBe(old);
    expect(r.started, 'the answer tagged with the run that gave it').toBe(now);
    await flip(1);
    await reread(w, sb);
    await noRefusal(w, 'after the press across a new run');
  });
});

/**
 * S-3 (the gate of leg 8): the new connection of a hand-over refused. It is made again as a drop's
 * is, before the road of a door gone for good; a press waiting on the connection handed over is
 * not dropped by it, and the panel never reads "not running". The test build's
 * `OW_DESKTOP_TEST_REFUSE_CONNECT` (a file holding a count) fails the next connect as a pipe that
 * cannot be opened; it holds 1 at the flip, so the hand-over's own connect is the one refused.
 */
test('S-3 (gate of leg 8): the first connect after a flip refused: made again; the press waiting on the old connection answered', async () => {
  await withDrawn('g8s3', async (w, sb, flip, p) => {
    const refuse = join(sb.dir, 'refuse-connect');
    // a Stop held by the service at its save: it waits on the connection about to be handed over
    p.hold();
    await w.chrome.locator('[data-a="stop"]').click();
    await w.chrome.locator('[data-a="stopyes"]').click();
    await sleep(500);
    expect((await panelState(w.chrome)).service.look, 'Stop is waiting').toBe('on');
    writeFileSync(refuse, '1');
    // minimized: the looks the shell gives through the hand-over and the 2 s a door gone would last
    writeFileSync(join(sb.dir, 'drawn'), '0');
    const looks = new Set<string>();
    for (const end = Date.now() + 3000; Date.now() < end;) {
      looks.add((await panelState(w.chrome)).service.look);
      await sleep(40);
    }
    expect(readFileSync(refuse, 'utf8').trim(), 'the hand-over\'s connect was refused').toBe('0');
    expect([...looks], 'the looks through the refused connect').toEqual(['on']);
    // the waiting Stop is answered once the service lets it go
    p.release();
    await waitLook(w, 'stopped');
    expect(H.verb(sb, ['status']).json.state).toBe('stopped');
    await noRefusal(w, 'the Stop waiting through a refused connect');
    // restored: Start and Read it again
    await flip(1);
    await w.chrome.locator('[data-a="start"]').click();
    await waitLook(w, 'on');
    await reread(w, sb);
    await noRefusal(w, 'after the refused connect');
    // refused twice (the hand-over's connect and the one made again): the road of a door gone. The
    // Stop waiting on the connection handed over is not dropped by it: it is answered when let go
    p.hold();
    await w.chrome.locator('[data-a="stop"]').click();
    await w.chrome.locator('[data-a="stopyes"]').click();
    await sleep(500);
    expect((await panelState(w.chrome)).service.look, 'Stop is waiting again').toBe('on');
    writeFileSync(refuse, '2');
    writeFileSync(join(sb.dir, 'drawn'), '0');
    await expect.poll(async () => (await panelState(w.chrome)).service.look, { timeout: 5000, message: 'the door-gone road taken' }).toBe('not_running');
    expect(readFileSync(refuse, 'utf8').trim(), 'both connects refused').toBe('0');
    p.release();
    await waitLook(w, 'stopped');
    expect(H.verb(sb, ['status']).json.state).toBe('stopped');
    await noRefusal(w, 'the Stop waiting on the drained connection through the door-gone road');
  });
});

/**
 * M2 (§2k, W9): F6 and Shift+F6 from Atlas move focus to the panel. Real focus needs a visible
 * window, so this covers what a hidden one can: the key pressed in Atlas's page reaches the shell's
 * move of focus, and the panel's first press (no press focused there before) is the one focused.
 */
test('M2: F6 and Shift+F6 from Atlas: the shell moves focus to the panel, to its first press', async () => {
  const sb = sandbox('m2');
  let w: Win | null = null;
  try {
    w = await openWindow(sb, {});
    const first = () => w!.chrome.evaluate(() => {
      const b = [...document.querySelectorAll<HTMLElement>('button, [tabindex="0"]')].filter((x) => !x.hasAttribute('disabled'))[0];
      return b ? (b.getAttribute('data-a') ?? '') + '|' + (b.textContent ?? '') : null;
    });
    const active = () => w!.chrome.evaluate(() => { const a = document.activeElement as HTMLElement | null; return a && a !== document.body ? (a.getAttribute('data-a') ?? '') + '|' + (a.textContent ?? '') : 'BODY'; });
    expect(await first()).not.toBeNull();
    expect(await active()).toBe('BODY');
    for (const key of ['F6', 'Shift+F6']) {
      // focus back in Atlas first (as F6 from the panel does), then the key in Atlas's page
      await w.chrome.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await w.atlas.locator('body').click({ position: { x: 5, y: 5 } }).catch(() => {});
      await w.atlas.keyboard.press(key);
      await expect.poll(active, { timeout: 5000, message: `${key} from Atlas: the panel's first press focused` }).toBe(await first());
    }
    // and back: F6 from the panel puts focus in Atlas where it last was
    const mark = await w.atlas.evaluate(() => {
      const el = [...document.querySelectorAll<HTMLElement>('button, a[href], input, [tabindex]:not([tabindex="-1"])')].find((x) => x.offsetParent !== null);
      if (!el) return null;
      el.setAttribute('data-ow-m2', '1');
      el.focus();
      return document.activeElement === el ? el.tagName : null;
    });
    expect(mark, 'a press in Atlas to come back to').not.toBeNull();
    await w.chrome.keyboard.press('F6');
    await w.atlas.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await w.chrome.keyboard.press('F6');
    await expect.poll(() => w!.atlas.evaluate(() => document.activeElement?.getAttribute('data-ow-m2') ?? document.activeElement?.tagName), { timeout: 5000, message: 'F6 from the panel: Atlas where it last was' }).toBe('1');
  } finally {
    await closeAll(w, sb);
  }
});

/** The window's rectangle as the system holds it (GetWindowRect), and its DPI, read from outside. */
function outerRect(hwnd: number): { l: number; t: number; r: number; b: number; dpi: number } {
  const out = ps(`$r = New-Object OwWin+RECT; [void][OwWin]::GetWindowRect([IntPtr]${hwnd}, [ref]$r); "$($r.L) $($r.T) $($r.R) $($r.B) $([OwWin]::GetDpiForWindow([IntPtr]${hwnd}))"`).trim().split(/\s+/).map(Number);
  return { l: out[0], t: out[1], r: out[2], b: out[3], dpi: out[4] };
}

/** The work area of the monitor a window is on (rcWork), read from outside. */
function workArea(hwnd: number): { l: number; t: number; r: number; b: number } {
  const out = ps(`Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class OwMon { [StructLayout(LayoutKind.Sequential)] public struct MI { public int cb; public int ml, mt, mr, mb; public int wl, wt, wr, wb; public int f; } [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr h, uint f); [DllImport("user32.dll")] public static extern bool GetMonitorInfo(IntPtr m, ref MI i); public static string Work(IntPtr h) { var i = new MI(); i.cb = Marshal.SizeOf(i); GetMonitorInfo(MonitorFromWindow(h, 2), ref i); return i.wl + " " + i.wt + " " + i.wr + " " + i.wb; } }'; [OwMon]::Work([IntPtr]${hwnd})`).trim().split(/\s+/).map(Number);
  return { l: out[0], t: out[1], r: out[2], b: out[3] };
}

const inside = (o: { l: number; t: number; r: number; b: number }, a: { l: number; t: number; r: number; b: number }) => o.l >= a.l && o.t >= a.t && o.r <= a.r && o.b <= a.b;

/**
 * S3: the first window fits the work area of the monitor it opens on (rcWork), not the screen; the
 * status strip, at the foot of the client area, is inside it. A hidden window has the size and the
 * place it would be shown at. The work area under the taskbar of a real screen is the owner's run's;
 * here the test build's switch `OW_DESKTOP_TEST_WORK_AREA` (x,y,width,height in device pixels) gives
 * one smaller than the window's first size, and the window must fit it.
 */
test('S3: the first window fits the work area of its monitor, the strip inside it', async () => {
  const sb = sandbox('s3');
  let w: Win | null = null;
  try {
    w = await openWindow(sb, { waitService: false });
    const h1 = windowHandle(w.app.proc.pid!);
    const real = outerRect(h1);
    const work = workArea(h1);
    expect(inside(real, work), `the first window ${JSON.stringify(real)} inside the work area ${JSON.stringify(work)}`).toBe(true);
    await closeAll(w);
    w = null;
    // a work area smaller than the first size: 85% of its width and 80% of its height, at an offset
    const s = real.dpi / 96;
    const area = { x: work.l + 40, y: work.t + 30, w: Math.max(Math.round((real.r - real.l) * 0.85), Math.ceil(700 * s)), h: Math.max(Math.round((real.b - real.t) * 0.8), Math.ceil(530 * s)) };
    const sb2 = sandbox('s3b');
    w = await openWindow(sb2, { waitService: false, env: { OW_DESKTOP_TEST_WORK_AREA: `${area.x},${area.y},${area.w},${area.h}` } });
    const h2 = windowHandle(w.app.proc.pid!);
    const o = outerRect(h2);
    const a = { l: area.x, t: area.y, r: area.x + area.w, b: area.y + area.h };
    expect(inside(o, a), `the first window ${JSON.stringify(o)} inside the work area given ${JSON.stringify(a)}`).toBe(true);
    // the strip: the client area's foot is inside it too (the client area lies within the window's rectangle)
    const v = viewRects(h2);
    expect(v.client.h).toBeGreaterThan(0);
  } finally {
    if (w) await closeAll(w);
    void sb;
  }
});

/**
 * N4 (the gate of leg 8): the test build's work area stands in for the monitor's only when the
 * monitor was read. With the read failing (`OW_DESKTOP_TEST_NO_MONITOR=1`) there is nothing to fit
 * to: the window opens at its first size, wherever the system puts it, though a small work area is
 * given. Before, the given area was taken in place of a monitor never read, so S3's second part
 * passed with a broken monitor read.
 */
test('N4 (gate of leg 8): no monitor read: the window is not fitted, the work area given notwithstanding', async () => {
  const sb = sandbox('n4');
  let w: Win | null = null;
  try {
    const s = 1.5; // at most the scale of this screen; the area is smaller than the first size at any scale up to it
    const area = { x: 60, y: 60, w: Math.ceil(700 * s), h: Math.ceil(530 * s) };
    w = await openWindow(sb, { waitService: false, env: { OW_DESKTOP_TEST_NO_MONITOR: '1', OW_DESKTOP_TEST_WORK_AREA: `${area.x},${area.y},${area.w},${area.h}` } });
    const o = outerRect(windowHandle(w.app.proc.pid!));
    const k = o.dpi / 96;
    // the first inner size, 1,280 by 860, with its frame: not cut to the area
    expect(o.r - o.l, `the window's width ${JSON.stringify(o)}`).toBeGreaterThanOrEqual(Math.floor(1280 * k));
    expect(o.b - o.t, `the window's height ${JSON.stringify(o)}`).toBeGreaterThanOrEqual(Math.floor(860 * k));
    expect(inside(o, { l: area.x, t: area.y, r: area.x + area.w, b: area.y + area.h })).toBe(false);
  } finally {
    if (w) await closeAll(w);
  }
});
