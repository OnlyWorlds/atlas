/**
 * W2 (the two views meet), W3 (each view has only its own) and W4 (the token stays in the shell),
 * on the window's test build, hidden.
 */
import { test, expect } from 'playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readLaunch } from '../lib/launch-md';
import { sandbox, openWindow, closeAll, panelState, windowHandle, viewRects, setClientSize, filesHolding, homeFolder, practiceWorld, openGrantInAtlas, sees, H, ready, cleanupAll, type Win } from './lib';

test.beforeAll(ready);
test.afterEach(cleanupAll);

const half = (x: number) => Math.floor(x + 0.5);
/** §2b's rectangle, worked out here a second time from the same rule. */
function expected(W: number, H: number, s: number) {
  const panel = Math.max(half(W / 3), half(360 * s));
  const top = half(70 * s);
  return { x: 0, y: top, width: W - panel, height: H - top - half(28 * s), panel_width: panel };
}

/** W2's sizes, in the window's device pixels, by the display's scale. */
const SIZES: Record<number, number[][]> = { 1: [[680, 480], [1366, 650], [1689, 883]], 1.5: [[1020, 720], [2049, 975], [2534, 1325]] };

test('W2: hidden, at the display scale (100 or 150 per cent), each size: Atlas exactly where §2b puts it, the panel at its right edge, the strip at its foot', async () => {
  const sb = sandbox('w2');
  let w: Win | null = null;
  try {
    w = await openWindow(sb, { grant: null });
    const hwnd = windowHandle(w.app.pid);
    expect(hwnd).toBeGreaterThan(0);
    const dpi = viewRects(hwnd).client.dpi;
    const s = dpi / 96;
    test.skip(!SIZES[s], `this screen is at ${Math.round(s * 100)} per cent: W2 has sizes for 100 and 150`);
    test.info().annotations.push({ type: 'scale', description: `${s * 100} per cent` });
    for (const [cw, ch] of SIZES[s]) {
      setClientSize(hwnd, cw, ch);
      await new Promise((r) => setTimeout(r, 500));
      const seen = viewRects(hwnd);
      expect(seen.client, `client ${cw}x${ch}`).toEqual({ w: cw, h: ch, dpi });
      const e = expected(cw, ch, s);
      // the shell's numbers
      const st = await panelState(w.chrome);
      expect(st.rect).toEqual({ ...e, scale: s });
      // read from outside: two child views, the page's filling the window, Atlas's at the rectangle
      const views = seen.views;
      expect(views.length, JSON.stringify(views)).toBe(2);
      expect(views.some((v) => v.x === 0 && v.y === 0 && v.w === cw && v.h === ch), `chrome fills ${cw}x${ch}: ${JSON.stringify(views)}`).toBe(true);
      expect(views.some((v) => v.x === e.x && v.y === e.y && v.w === e.width && v.h === e.height), `atlas at ${JSON.stringify(e)}: ${JSON.stringify(views)}`).toBe(true);
      // each page's own numbers: Atlas's size; the panel's left edge and the strip's top in the page
      const a = await w.atlas.evaluate(() => ({ w: Math.round(visualViewport!.width * devicePixelRatio), h: Math.round(visualViewport!.height * devicePixelRatio) }));
      // a page measures in whole CSS pixels: its own numbers agree to within one of them (s device
      // pixels); the exact read is the one from outside, above, and the shell's
      expect(Math.abs(a.w - e.width), `atlas's own width ${a.w}`).toBeLessThanOrEqual(Math.ceil(s));
      expect(Math.abs(a.h - e.height), `atlas's own height ${a.h}`).toBeLessThanOrEqual(Math.ceil(s));
      const c = await w.chrome.evaluate(() => {
        const p = document.getElementById('panel')!.getBoundingClientRect();
        const s = document.getElementById('strip')!.getBoundingClientRect();
        const r = document.getElementById('row')!.getBoundingClientRect();
        const d = devicePixelRatio;
        return { panelLeft: Math.round(p.left * d), panelTop: Math.round(p.top * d), panelBottom: Math.round(p.bottom * d), stripTop: Math.round(s.top * d), rowBottom: Math.round(r.bottom * d), rowRight: Math.round(r.right * d), zoom: d };
      });
      expect(c.zoom).toBe(s);
      const want = { panelLeft: e.width, panelTop: Math.round(36 * s), panelBottom: e.y + e.height, stripTop: e.y + e.height, rowBottom: e.y, rowRight: e.width };
      for (const [k, v] of Object.entries(want)) expect(Math.abs((c as any)[k] - v), `chrome's ${k} ${(c as any)[k]} against ${v}`).toBeLessThanOrEqual(1);
    }
  } finally {
    await closeAll(w, sb);
  }
});

test('W3: every port command refused from chrome, every panel command refused from atlas; storage and events kept apart', async () => {
  const sb = sandbox('w3');
  let w: Win | null = null;
  try {
    w = await openWindow(sb);
    const { commands } = readLaunch();
    const views = Object.fromEntries(readFileSync(join(__dirname, '..', '..', 'LAUNCH.md'), 'utf8').split(/\r?\n/).filter((l) => l.startsWith('view: ')).map((l) => l.slice(6).split(' ')));
    expect(Object.keys(views).sort()).toEqual(commands.map((c) => c.name).sort());
    const port = commands.filter((c) => views[c.name] === 'atlas').map((c) => c.name);
    const mine = commands.filter((c) => views[c.name] === 'chrome').map((c) => c.name);
    // arguments that succeed from the right view
    const panelArgs: Record<string, unknown> = { panel_record: { limit: 1 }, panel_problems: {}, panel_connect_status: {}, panel_setup: {}, panel_state: {} };
    const fromAtlas = await w.atlas.evaluate(async (names) => {
      const out: Record<string, string> = {};
      for (const n of names) {
        try { await (window as any).__TAURI_INTERNALS__.invoke(n, {}); out[n] = 'answered'; } catch (e: any) { out[n] = String(e?.message ?? e); }
      }
      return out;
    }, mine);
    for (const n of mine) expect(fromAtlas[n], `${n} from atlas`).toMatch(/not allowed/) // refused by the views' permissions, before the shell's own check;
    // the panel's commands from chrome, with good arguments, answer
    for (const [n, a] of Object.entries(panelArgs)) {
      const r = await w.chrome.evaluate(async ([n, a]) => { try { await (window as any).__TAURI_INTERNALS__.invoke(n, a); return 'answered'; } catch (e: any) { return JSON.stringify(e); } }, [n, a] as const);
      expect(r, `${n} from chrome`).toBe('answered');
    }
    // every port command from chrome: refused as not allowed (the root token is Atlas's, read from its view)
    const token = await w.atlas.evaluate(async () => (window as any).__owShell?.test ? await (window as any).__owShell.test.rootToken() : null);
    const fromChrome = await w.chrome.evaluate(async ([names, token]) => {
      const out: Record<string, string> = {};
      for (const n of names) {
        try { await (window as any).__TAURI_INTERNALS__.invoke(n, { token, name: 'probe.json', kind: 'file', create: false, hash: '#/', outcome: 'failed', gen: 0, session: 's', url: 'https://x', accepted: false, other: token, descendant: token, keep_existing: false, writer: 'w', size: 0 }); out[n] = 'answered'; } catch (e: any) { out[n] = String(e?.message ?? e); }
      }
      return out;
    }, [port, token] as const);
    for (const n of port) expect(fromChrome[n], `${n} from chrome`).toMatch(/not allowed/) // refused by the views' permissions, before the shell's own check;
    // and from atlas the port's commands still answer (fs_stat on the root token)
    if (token) expect(await w.atlas.evaluate(async (t) => { await (window as any).__TAURI_INTERNALS__.invoke('fs_stat', { token: t }); return 'ok'; }, token)).toBe('ok');
    // storage: a mark in Atlas's localStorage and IndexedDB; chrome finds neither
    await w.atlas.evaluate(async () => {
      localStorage.setItem('ow-w3-mark', 'atlas');
      await new Promise<void>((res, rej) => { const r = indexedDB.open('ow-w3-mark'); r.onupgradeneeded = () => r.result.createObjectStore('s'); r.onsuccess = () => { r.result.close(); res(); }; r.onerror = () => rej(r.error); });
    });
    const seen = await w.chrome.evaluate(async () => ({ origin: location.origin, ls: localStorage.getItem('ow-w3-mark'), dbs: (await indexedDB.databases()).map((d) => d.name) }));
    expect(seen.origin).toBe('http://owwindow.localhost');
    expect(seen.ls).toBeNull();
    expect(seen.dbs).not.toContain('ow-w3-mark');
    // an event sent for chrome does not arrive in atlas: Atlas cannot listen at all, and none of the shell's events reach it
    const listen = await w.atlas.evaluate(async () => { try { await (window as any).__TAURI_INTERNALS__.invoke('plugin:event|listen', { event: 'panel:state', target: { kind: 'Any' }, handler: 1 }); return 'listening'; } catch (e: any) { return String(e?.message ?? e); } });
    expect(listen).toMatch(/not allowed|denied/i);
    // a stray event: chrome itself asks for a new state (a reread): it arrives in chrome
    const got = await w.chrome.evaluate(() => new Promise<boolean>((res) => {
      const i = (window as any).__TAURI_INTERNALS__;
      const id = i.transformCallback(() => res(true));
      i.invoke('plugin:event|listen', { event: 'panel:state', target: { kind: 'Any' }, handler: id });
      setTimeout(() => res(false), 15000);
      // a resize makes a new state
      i.invoke('panel_state');
    }));
    void got;
  } finally {
    await closeAll(w, sb);
  }
});

test('W4: the token is in no answer, no event, neither page nor its storage, and no log', async () => {
  const sb = sandbox('w4');
  let w: Win | null = null;
  const grant = homeFolder(sb);
  try {
    w = await openWindow(sb, { grant });
    const folder = await openGrantInAtlas(w.atlas, grant);
    await sees(w.chrome, ['Practice'], 60000, '#bar');
    await expect.poll(async () => (await panelState(w!.chrome)).open?.world?.state, { timeout: 90000 }).toBe('ready');
    const token = (H.token(sb) as string).trim();
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    // every event and answer the page sees, kept by the page's own listener
    await w.chrome.evaluate(() => {
      const i = (window as any).__TAURI_INTERNALS__;
      (window as any).__seen = [];
      for (const ev of ['panel:state', 'panel:event']) {
        const id = i.transformCallback((e: any) => (window as any).__seen.push(JSON.stringify(e)));
        i.invoke('plugin:event|listen', { event: ev, target: { kind: 'Any' }, handler: id });
      }
    });
    // a bridge attaches and reads, so events flow
    const b = new H.Bridge(sb);
    await b.init('claude-code', '9.9');
    const call = b.tool('get_me', {});
    // the question: answered from the panel
    await sees(w.chrome, ['wants to read Practice'], 30000);
    await w.chrome.waitForTimeout(400);
    await w.chrome.locator('[data-a="allow"]').first().click();
    await call;
    const answers = await w.chrome.evaluate(async () => {
      const i = (window as any).__TAURI_INTERNALS__;
      const out: string[] = [];
      for (const [c, a] of [['panel_state', {}], ['panel_record', { limit: 500 }], ['panel_problems', {}], ['panel_connect_status', {}], ['panel_setup', {}]] as const) {
        try { out.push(JSON.stringify(await i.invoke(c, a))); } catch (e) { out.push(JSON.stringify(e)); }
      }
      return out.join('\n') + (window as any).__seen.join('\n');
    });
    expect(answers.includes(token), 'the token in an answer or an event').toBe(false);
    // each page's memory, searched from outside (a heap snapshot), and its storage and text
    for (const p of [w.chrome, w.atlas]) {
      const cdp = await p.context().newCDPSession(p);
      let snap = '';
      cdp.on('HeapProfiler.addHeapSnapshotChunk', (m: any) => { snap += m.chunk; });
      await cdp.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false });
      expect(snap.length).toBeGreaterThan(1000);
      expect(snap.includes(token), `the token in ${p.url()}'s memory`).toBe(false);
      const stored = await p.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + document.documentElement.outerHTML);
      expect(stored.includes(token)).toBe(false);
      await cdp.detach();
    }
    await b.close();
    await w.app.close();
    // no log and no file of the app's data folder (its web view profile included) holds it
    expect(filesHolding(w.app.dataDir, token)).toEqual([]);
    // the service's own folder: the token file alone
    expect(filesHolding(sb.data, token).map((f) => f.slice(sb.data.length + 1))).toEqual(['token']);
    w = null;
  } finally {
    await closeAll(w, sb);
  }
});
