/**
 * The tools in tabs, on the window's test build, hidden, over its debugging port: Little Lens beside
 * Atlas on the folder world Atlas has open. What each case breaks is in its name; its control, in it.
 *
 * What needs a build with a part taken out is planted by a second build and read here all the same
 * (OW_SUITE_TEST_EXE): the case that reads it says so.
 */
import { test, expect, type Browser, type Page } from 'playwright/test';
import { createSocket } from 'node:dgram';
import { createServer } from 'node:http';
import { chromium } from 'playwright/test';
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { closeWindowOf, PORT_MAX_MS, sleep } from '../lib/app';
import { DESKTOP, readLaunch } from '../lib/launch-md';
import { logLines } from '../lib/log-lines';
import { freshAtlas, gotoWriting } from '../lib/world';
import { cleanupAll, homeFolder, leaveTools, openWindow, panelState, ready, sandbox, setClientSize, toFront, toolsBrowser, viewRects, watchTurns, windowHandle, type Win } from './lib';

test.beforeAll(ready);
test.afterEach(cleanupAll);

const LENS = 'http://owtool-little-lens.localhost';
const PRACTICE = join(DESKTOP, 'service', 'test', 'fixtures', 'practice-world');
/** The types Little Lens never draws: map space. A Zone is drawn. */
const MAP_TYPES = ['map', 'pin', 'marker'];
const id = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;

type El = Record<string, unknown> & { id: string; name: string };
/** A small world of our own: people who know each other, a place, a lens, and a book to write in. */
const ELEMENTS: Array<[string, El]> = [
  ['character', { id: id(1), name: 'Ada Vane', description: Array.from({ length: 60 }, (_, i) => `Line ${i} of the log.`).join('\n\n'), location: id(10), friends: [id(2), id(3)] }],
  ['character', { id: id(2), name: 'Bram Holt', description: 'Keeps the lighthouse. [Read more](https://example.com/bram?x=1), or [this computer](http://localhost:9/x).', friends: [id(1)] }],
  ['character', { id: id(3), name: 'Cleo Marsh', description: 'Sails at night.', location: id(10) }],
  ['location', { id: id(10), name: 'Saltmere', description: 'A harbour town.' }],
  ['construct', { id: id(20), name: 'Around Ada', supertype: 'Lens', characters: [id(1)], x_lens: { depth: 1 } }],
  ['narrative', { id: id(30), name: 'The Log', supertype: 'Book', story: 'How it began.', characters: [id(1)] }],
];
function writeWorld(folder: string, worldId: string, name: string, elements = ELEMENTS, world: Record<string, unknown> = {}): string {
  for (const [type, el] of elements) {
    mkdirSync(join(folder, 'elements', type), { recursive: true });
    writeFileSync(join(folder, 'elements', type, `${el.name.toLowerCase().replace(/ /g, '-')}--${el.id.slice(-8)}.json`), JSON.stringify({ type, ...el }, null, 2) + '\n');
  }
  writeFileSync(join(folder, 'world.json'), JSON.stringify({ id: worldId, name, ...world }, null, 2) + '\n');
  return folder;
}

/** The window, its home folder holding these worlds, each opened in Atlas by its folder's name. */
interface At { w: Win; home: string; open(folder: string): Promise<string>; press(tab: string): Promise<void>; lens(ms?: number): Promise<Page> }
async function start(name: string, worlds: Record<string, (folder: string) => void>, extra: Record<string, string> = {}): Promise<At> {
  const sb = sandbox(name);
  const grant = homeFolder(sb);
  // where Atlas keeps its worlds inside the folder it is given
  const home = join(grant, 'onlyworlds-atlas');
  for (const [folder, make] of Object.entries(worlds)) make(join(home, folder));
  const w = await openWindow(sb, { grant, waitService: false, env: extra });
  await freshAtlas(w.atlas);
  await w.atlas.evaluate(() => (window as any).__atlasTestApi.setupHomeFolder());
  const entries = () => w.atlas.evaluate(() => (window as any).__atlasTestApi.getState().registry.worlds.map((x: any) => ({ id: x.id, name: x.name, folder: x.folder?.folder_name })) as Array<{ id: string; name: string; folder: string }>);
  await expect.poll(async () => (await entries()).map((e) => e.folder).sort(), { timeout: 30000 }).toEqual(Object.keys(worlds).sort());
  return {
    w, home,
    async open(folder) {
      const e = (await entries()).find((x) => x.folder === folder)!;
      // by Atlas's own row for it, on the page or over the debugging port where a tool hides Atlas
      await w.atlas.evaluate(async (i) => {
        const row = () => document.querySelector<HTMLElement>(`div[data-world-id="${i}"] [data-role="open-world"]`);
        if (!row()) document.querySelector<HTMLElement>('[data-action="mode-worlds"]')?.click();
        for (let n = 0; n < 100 && !row(); n++) await new Promise((r) => setTimeout(r, 50));
        row()!.click();
      }, e.id);
      // asked from outside, not by the page's frames (`waitWorld`): a view a tool hides makes none
      await expect.poll(() => w.atlas.evaluate(() => { const a = (window as any).__atlasTestApi; return a?.getActiveStore() ? a.getState().active?.worldId : null; }), { timeout: 60000 }).toBe(e.id);
      await expect.poll(async () => { const o = (await panelState(w.chrome)).open; return o?.entry === e.id && o.kind === 'folder' && Boolean(o.folder); }, { timeout: 30000, message: 'the shell knows the open folder' }).toBe(true);
      return e.id;
    },
    async press(tab) { await w.chrome.locator(`#row [role="tab"][data-v="${tab}"]`).click(); },
    lens: (ms) => lensPage(w, ms),
  };
}

/**
 * The tool's page. Making a web view takes what the computer gives it: 0.3 s as a rule, and 13 s and more on
 * one under another program's load, where the app's own start takes as long. So the wait is the launch's own,
 * a slow one is said, and one that never comes ends with what the row and the shell say of it.
 */
async function lensPage(w: Win, ms = PORT_MAX_MS): Promise<Page> {
  const from = Date.now();
  while (Date.now() - from < ms) {
    // their own browser; the other two views' as well, for a build that puts the tools there
    for (const p of [...((await toolsBrowser())?.contexts() ?? []), ...w.app.browser.contexts()].flatMap((c) => c.pages())) if (p.url().startsWith(LENS) && !p.isClosed()) {
      if (Date.now() - from > 5000) console.log(`the tool's page came ${Date.now() - from} ms after the press: a slow one, not a lost one`);
      return p;
    }
    await sleep(50);
  }
  const { tab, opening } = await panelState(w.chrome);
  throw new Error(`no Little Lens page over the debugging port: ${JSON.stringify({ tab, opening, met: await w.chrome.evaluate(() => [...(window as any).__owMetCodes]), row: await w.chrome.locator('#row').innerText() })}`);
}
/**
 * Which of the two views on the rectangle are shown, the tool's (on top) and Atlas's, read from outside:
 * a page reached over the debugging port calls itself visible whatever its view is.
 */
async function shown(at: At): Promise<string> {
  const { rect } = await panelState(at.w.chrome);
  const on = viewRects(windowHandle(at.w.app.pid)).views.filter((v) => v.x === rect.x && v.y === rect.y && v.w === rect.width && v.h === rect.height);
  if (on.length !== 2) return `${on.length} views on the rectangle`;
  return on.map((v, i) => (v.shown ? ['tool', 'atlas'][i] : '')).filter(Boolean).join(' and ');
}
const isShown = (at: At, which: 'tool' | 'atlas') => expect.poll(() => shown(at), { timeout: PORT_MAX_MS }).toBe(which);
const tabOf = async (at: At) => (await panelState(at.w.chrome)).tab as string;
/** The world's name in Little Lens's head, and the name of the element whose page is open. */
const worldName = (p: Page) => p.locator('.wname');
const elementName = (p: Page) => p.locator('h1.ename > span').last();
const words = async (p: Page) => (await p.locator('body').innerText()).replace(/\s+/g, ' ');
/** The files of a world Little Lens could draw: one per element, map space aside. */
const elementFiles = (folder: string) => readdirSync(join(folder, 'elements')).filter((t) => !MAP_TYPES.includes(t)).flatMap((t) => readdirSync(join(folder, 'elements', t)).filter((f) => f.endsWith('.json')));

/** What the world's page counts: its elements, those it says it left out, and its reading aids. */
async function counted(p: Page): Promise<{ all: number; left: number; aids: number; pills: string[]; files: string | null }> {
  return p.evaluate(() => {
    const text = document.body.innerText;
    const left = /Left out: ([^.]*)\./.exec(text)?.[1] ?? '';
    return {
      all: Number(/^all (\d+)$/.exec((document.querySelector('.pill') as HTMLElement).innerText.trim())![1]),
      left: [...left.matchAll(/\d+/g)].reduce((n, m) => n + Number(m[0]), 0),
      aids: document.querySelectorAll('.aids a').length,
      pills: [...document.querySelectorAll<HTMLElement>('.pill')].map((x) => x.innerText.replace(/\s+/g, ' ').trim()),
      files: /\d+ files? could not be read/.exec(text)?.[0] ?? null,
    };
  });
}

/** The same folder in the web tool, by its own "Open a world folder", in a browser of its own. */
async function inTheWebTool<T>(folder: string, read: (p: Page) => Promise<T>): Promise<T> {
  const root = join(DESKTOP, 'out', 'tools', 'little-lens');
  const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };
  const server = createServer((req, res) => {
    const f = join(root, new URL(req.url!, 'http://x').pathname.replace(/\/$/, '/index.html'));
    if (!existsSync(f)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'Content-Type': types[extname(f)] ?? 'application/octet-stream' }).end(readFileSync(f));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const p = await browser.newPage();
    await p.goto(`http://127.0.0.1:${(server.address() as { port: number }).port}/`);
    await p.locator('input[webkitdirectory]').setInputFiles(folder);
    await p.locator('.pill').first().waitFor();
    return await read(p);
  } finally { await browser.close(); server.close(); }
}

test('T1: a folder world opens in Little Lens from its tab, no address tried but its own, and every element is counted', async () => {
  const at = await start('t1', { practice: (f) => cpSync(PRACTICE, f, { recursive: true }) });
  await at.open('practice');
  await at.press('little-lens');
  const lens = await at.lens();
  const tried: string[] = [];
  const cdp = await lens.context().newCDPSession(lens);
  cdp.on('Network.requestWillBeSent', (m) => tried.push(m.request.url));
  await cdp.send('Network.enable');
  await expect(worldName(lens)).toHaveText('Practice', { timeout: 20000 });
  // read again from its first request on, with every request watched and the network off
  await cdp.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await lens.reload();
  await expect(worldName(lens)).toHaveText('Practice', { timeout: 20000 });
  await lens.waitForTimeout(1500);
  expect(tried.length).toBeGreaterThan(3);
  expect([...new Set(tried)].filter((u) => !u.startsWith(LENS + '/') && !u.startsWith('http://ipc.localhost/')), 'addresses tried').toEqual([]);
  const c = await counted(lens);
  const files = elementFiles(join(at.home, 'practice'));
  expect(c.files).toBeNull();
  expect({ ...c, sum: c.all + c.left + c.aids }).toMatchObject({ sum: files.length });
  const web = await inTheWebTool(join(at.home, 'practice'), counted);
  expect(c).toEqual(web);
  console.log(`T1: ${files.length} element files = ${c.all} drawn + ${c.left} left out + ${c.aids} reading aids; the web tool the same`);
});

/** The writing room open on the Log with the save wait set to a minute, and a line typed. */
async function typeInAtlas(at: At, text: string): Promise<void> {
  await at.w.atlas.evaluate(() => { (window as any).__atlasTestApi.getState().registry.sync_debounce_ms = 60_000; });
  await gotoWriting(at.w.atlas, id(30));
  await at.w.atlas.keyboard.press('Control+End');
  await at.w.atlas.keyboard.type(text);
}
const logFile = (at: At, folder = 'salt') => join(at.home, folder, 'elements', 'narrative', readdirSync(join(at.home, folder, 'elements', 'narrative')).find((f) => f.includes('the-log'))!);

test('T2: a line typed in Atlas with a minute\'s save wait, the tab pressed at once: it is there, on the same element, filter and lens', async () => {
  const at = await start('t2', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') });
  await at.open('salt');
  await at.press('little-lens');
  const lens = await at.lens();
  await expect(worldName(lens)).toHaveText('Saltmere Isles');
  // a lens and a filter on the world's page, then the Log's own page
  await lens.getByLabel('Lens', { exact: true }).selectOption({ label: 'Around Ada' });
  await lens.getByLabel('Search name and description').fill('a');
  await lens.evaluate((i) => { location.hash = `#/file/e/${i}`; }, id(30));
  await expect(elementName(lens)).toHaveText('The Log');
  const where = await lens.evaluate(() => location.hash);
  await at.press('atlas');
  await typeInAtlas(at, ' FIRST-LINE');
  expect(readFileSync(logFile(at), 'utf8'), 'not on the disk yet').not.toContain('FIRST-LINE');
  await at.press('little-lens');
  await expect.poll(() => words(lens), { timeout: 5000 }).toContain('FIRST-LINE');
  expect(await lens.evaluate(() => location.hash)).toBe(where);
  await lens.goBack();
  await expect(lens.getByLabel('Search name and description')).toHaveValue('a');
  expect(await lens.getByLabel('Lens', { exact: true }).evaluate((s: HTMLSelectElement) => s.selectedOptions[0].label)).toBe('Around Ada');
  await lens.goForward();
  // the control: the flush taken out, the same press shows the old words
  await at.press('atlas');
  await at.w.atlas.evaluate(() => (window as any).__owShell.setLeaveFlush(async () => true));
  await typeInAtlas(at, ' SECOND-LINE');
  await at.press('little-lens');
  await isShown(at, 'tool');
  await lens.waitForTimeout(2500);
  expect(await words(lens)).toContain('FIRST-LINE');
  expect(await words(lens), 'the control: with no flush the line is not there').not.toContain('SECOND-LINE');
});

test('a save that ends after its second is followed by a second look', async () => {
  const at = await start('late', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') });
  await at.open('salt');
  await at.press('little-lens');
  const lens = await at.lens();
  await expect(worldName(lens)).toHaveText('Saltmere Isles');
  await at.press('atlas');
  // Atlas's own store, asked to write 2.5 s after the press
  await at.w.atlas.evaluate(() => (window as any).__owShell.setLeaveFlush(async () => {
    await new Promise((r) => setTimeout(r, 2500));
    await (window as any).__atlasTestApi.getActiveStore().createElement('character', { name: 'Late Comer' });
    return true;
  }));
  const from = Date.now();
  await at.press('little-lens');
  await expect.poll(async () => (await counted(lens)).pills.join(), { timeout: 10000, intervals: [50] }).toContain('4');
  expect(Date.now() - from).toBeGreaterThan(2400);
  expect((await counted(lens)).all).toBe(ELEMENTS.length + 1);
});

/**
 * A function run in the page as a script of its own, no person's press behind it: Playwright's `evaluate`
 * counts as a press for the five seconds after it, so those are waited out first.
 */
async function unpressed<A, T>(p: Page, f: (a: A) => Promise<T>, a: A): Promise<T> {
  const cdp = await p.context().newCDPSession(p);
  const run = async (expression: string) => {
    const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: false });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  await expect.poll(() => run('navigator.userActivation.isActive'), { timeout: 15000, message: 'no press counts any more' }).toBe(false);
  return run(`(${f.toString()})(${JSON.stringify(a)})`);
}

test('T3: from a tool\'s page every command but its three is refused, and nothing it sends leaves', async () => {
  const at = await start('t3', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') });
  await at.open('salt');
  await at.press('little-lens');
  const lens = await at.lens();
  await expect(worldName(lens)).toHaveText('Saltmere Isles');
  const opened = join(at.w.app.dataDir, 'opened.log');
  expect(logLines(opened)).toEqual([]);
  const mine = ['tool_world', 'tool_stamp', 'tool_focus_out'];
  const every = readLaunch().commands.map((c) => c.name);
  expect(every).toEqual(expect.arrayContaining([...mine, 'panel_tab', 'fs_stat']));
  const token = await at.w.atlas.evaluate(() => (window as any).__owShell.test.rootToken());
  const args = { token, name: 'world.json', kind: 'file', create: false, id: 'atlas', url: 'https://example.com', hash: '#/', outcome: 'saved', gen: 1, session: 's', accepted: false, other: token, descendant: token, writer: 'w', size: 0, keepExisting: false, recursive: false, client: 'codex', path: 'C:\\', question: 'q', answer: 'allow', attachment: 'a', world: 'w' };
  const asked = (p: Page, names: string[]) => p.evaluate(async ([names, args]) => {
    const out: Record<string, string> = {};
    for (const n of names) {
      try { await (window as any).__TAURI_INTERNALS__.invoke(n, args); out[n] = 'answered'; } catch (e: any) { out[n] = String(e?.message ?? e); }
    }
    return out;
  }, [names, args] as const);
  const others = [...every.filter((n) => !mine.includes(n)), 'plugin:event|listen', 'plugin:event|emit', 'plugin:updater|check', 'plugin:webview|create_webview', 'plugin:window|close'];
  for (const [n, said] of Object.entries(await asked(lens, others))) expect(said, `${n} from the tool`).toMatch(/not allowed|not found/i);
  // the controls: its three answer there and nowhere else, and fs_stat answers in Atlas's view
  expect(await asked(lens, mine)).toEqual(Object.fromEntries(mine.map((n) => [n, 'answered'])));
  for (const p of [at.w.atlas, at.w.chrome]) for (const [n, said] of Object.entries(await asked(p, mine))) expect(said, `${n} from ${p.url()}`).toMatch(/not allowed/);
  expect(await asked(at.w.atlas, ['fs_stat'])).toEqual({ fs_stat: 'answered' });

  // every road out, none of them pressed by a person, to a web address that writes down what reaches
  // it: each request, each connection made (one that asks for nothing included) and each datagram
  const listen = async () => {
    const heard = { reached: [] as string[], connected: 0 };
    const server = createServer((req, res) => { heard.reached.push(req.url!); res.writeHead(200, { 'Access-Control-Allow-Origin': '*' }).end('x'); });
    server.on('connection', () => { heard.connected++; });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    return { heard, server, site: `http://127.0.0.1:${(server.address() as { port: number }).port}` };
  };
  const { heard, server: web, site } = await listen();
  // two roads make a bare connection the shell has no hand on, and send nothing over it: they have a listener of their own
  const bare = await listen();
  let datagrams = 0;
  const udp = createSocket('udp4');
  udp.on('message', () => { datagrams++; });
  await new Promise<void>((r) => udp.bind(0, '127.0.0.1', () => r()));
  const stun = `stun:127.0.0.1:${udp.address().port}`;
  const roads = await unpressed(lens, async ({ site, stun, bare }: Record<string, string>) => {
    const out: Record<string, unknown> = {};
    const refused: string[] = [];
    document.addEventListener('securitypolicyviolation', (e) => refused.push(`${e.effectiveDirective} ${e.blockedURI}`));
    out.fetch = await fetch(site + '/?FETCH').then(() => 'sent', () => 'refused');
    out.beacon = navigator.sendBeacon(site + '/?BEACON', 'x');
    try { const s = new WebSocket(site.replace('http', 'ws') + '/?SOCKET'); s.onerror = () => {}; } catch { /* refused at once */ }
    for (const [tag, at] of [['iframe', 'src'], ['script', 'src'], ['link', 'href']] as const) {
      const x = document.createElement(tag);
      if (tag === 'link') x.setAttribute('rel', 'stylesheet');
      x.setAttribute(at, `${tag === 'iframe' ? bare : site}/?${tag.toUpperCase()}`);
      document.body.appendChild(x);
      setTimeout(() => x.remove(), 1000);
    }
    await new Promise<void>((r) => { const i = new Image(); i.onload = i.onerror = () => r(); i.src = site + '/IMAGE.png'; });
    out.open = window.open(site + '/?OPEN') === null ? 'refused' : 'opened';
    const f = document.body.appendChild(document.createElement('form'));
    f.action = site + '/FORM'; f.method = 'get'; f.innerHTML = '<input name="FORM" value="1">';
    f.submit();
    const g = document.body.appendChild(document.createElement('form'));
    g.action = site + '/FORM-NEW'; g.target = '_blank'; g.submit();
    const a = document.body.appendChild(document.createElement('a'));
    a.href = site + '/?CLICK'; a.target = '_blank'; a.rel = 'noopener'; a.click();
    const d = document.body.appendChild(document.createElement('a'));
    d.href = URL.createObjectURL(new Blob(['x'])); d.download = 'x.txt'; d.click();
    // WebRTC, on the page and in a frame it makes
    const blank = document.body.appendChild(document.createElement('iframe'));
    for (const w of [window, blank.contentWindow as any]) {
      const P = (w as any).RTCPeerConnection;
      if (!P) continue;
      const c = new P({ iceServers: [{ urls: stun }] });
      c.createDataChannel('x');
      await c.setLocalDescription(await c.createOffer());
    }
    (blank.contentWindow as Window).location.href = bare + '/?FRAME';
    const early = document.head.appendChild(document.createElement('link'));
    early.rel = 'preconnect'; early.href = bare;
    location.assign(site + '/?ASSIGN');
    await new Promise((r) => setTimeout(r, 1500));
    for (const x of [f, g, a, d, blank, early]) x.remove();
    out.refused = refused;
    return out;
  }, { site, stun, bare: bare.site });
  const arrived = { reached: [...heard.reached], connected: heard.connected, datagrams };
  console.log(`T3: arrived ${JSON.stringify(arrived)}; by a frame's address and a preconnect ${JSON.stringify(bare.heard)}; refused by the policy: ${JSON.stringify(roads.refused)}`);
  // the control: the same address hears Atlas's page, which may show a picture from the web
  await at.w.atlas.evaluate(async ({ site, stun }) => {
    await new Promise<void>((r) => { const i = new Image(); i.onload = i.onerror = () => r(); i.src = site + '/CONTROL.png'; });
    const c = new RTCPeerConnection({ iceServers: [{ urls: stun }] });
    c.createDataChannel('x');
    await c.setLocalDescription(await c.createOffer());
  }, { site, stun });
  await expect.poll(() => [heard.reached.at(-1), heard.connected > arrived.connected, datagrams > arrived.datagrams]).toEqual(['/CONTROL.png', true, true]);
  web.close();
  bare.server.close();
  udp.close();
  expect(roads).toMatchObject({ fetch: 'refused', open: 'refused' });
  expect(lens.url().startsWith(LENS + '/')).toBe(true);
  expect(arrived, 'nothing of the tool\'s arrived: no request, no connection, no datagram').toEqual({ reached: [], connected: 0, datagrams: 0 });
  expect(bare.heard.reached, 'no request by those two either').toEqual([]);
  expect(logLines(opened), 'nothing opened').toEqual([]);
  expect([at.w.app.browser, (await toolsBrowser())!].flatMap((b) => b.contexts()).flatMap((c) => c.pages()).filter((p) => p.url().startsWith(site)), 'no window made').toEqual([]);
  expect(existsSync(join(at.w.app.dataDir, 'download.log')) ? readFileSync(join(at.w.app.dataDir, 'download.log'), 'utf8') : '').toBe('');

  // storage: a mark in Atlas's is found there and not in the tool's
  await at.w.atlas.evaluate(() => localStorage.setItem('ow-mark', 'atlas'));
  expect(await at.w.atlas.evaluate(() => localStorage.getItem('ow-mark'))).toBe('atlas');
  expect(await lens.evaluate(() => localStorage.getItem('ow-mark'))).toBeNull();
  // and none of WebView2's own file roads, nor Atlas's adapter
  expect(await lens.evaluate(() => [typeof (window as any).showDirectoryPicker, typeof (window as any).__owShell, typeof (window as any).owHost])).toEqual(['undefined', 'undefined', 'object']);
});

test('a link the person presses in a tool opens in their browser, and one to this computer never does', async () => {
  const at = await start('links', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') });
  await at.open('salt');
  await at.press('little-lens');
  const lens = await at.lens();
  await expect(worldName(lens)).toHaveText('Saltmere Isles');
  await lens.evaluate((i) => { location.hash = `#/file/e/${i}`; }, id(2));
  const opened = () => logLines(join(at.w.app.dataDir, 'opened.log'));
  await lens.getByRole('link', { name: 'this computer' }).click();
  await lens.waitForTimeout(500);
  expect(opened()).toEqual([]);
  await lens.getByRole('link', { name: 'Read more' }).click();
  await expect.poll(opened).toEqual(['https://example.com/bram?x=1']);
  expect(lens.url().startsWith(LENS + '/')).toBe(true);
});

test('T4: a key, a .env and the folders that are not the world\'s are in no answer, searched as bytes', async () => {
  const at = await start('t4', { salt: (f) => {
    writeWorld(f, 'w-salt', 'Saltmere Isles', ELEMENTS, { api: { key: 'PLANTED-key', pin: 'PLANTED-pin' } });
    for (const p of ['.env', '.atlas/own.json', 'records/r.json', 'media/m.json', 'spatial/x/s.json']) {
      mkdirSync(join(f, p, '..'), { recursive: true });
      writeFileSync(join(f, p), '{"id":"PLANTED"}');
    }
  } });
  await at.open('salt');
  // once Atlas has the world open: one it finds at the opening it takes in, as an element under its own name
  writeFileSync(join(at.home, 'salt', 'elements', 'character', '.dot.json'), '{"id":"PLANTED"}');
  await at.press('little-lens');
  const lens = await at.lens();
  await expect(worldName(lens)).toHaveText('Saltmere Isles');
  const r = await lens.evaluate(async () => {
    const raw = new TextDecoder('latin1').decode(await (window as any).__TAURI_INTERNALS__.invoke('tool_world'));
    const a = await (window as any).owHost.world();
    return { raw, state: a.state, name: a.name, paths: a.files.map((f: any) => f.path), typed: a.files.every((f: any) => f.bytes instanceof Uint8Array) };
  });
  expect(r.raw.includes('Keeps the lighthouse'), 'the control: a string that must be found').toBe(true);
  expect(r.raw.includes('PLANTED')).toBe(false);
  expect(r.raw.includes(at.home.replace(/\\/g, '\\\\')) || r.raw.includes('ow1.') || r.raw.includes('owv1.')).toBe(false);
  expect(r).toMatchObject({ state: 'open', name: 'Saltmere Isles', typed: true });
  expect(r.paths).toHaveLength(ELEMENTS.length + 1);
});

/**
 * A press, timed on the machine's one clock: the tab marked, and the view drawn under it. The tool's view
 * lies over Atlas's, so a turn is the moment it is shown or hidden, read from outside: over the debugging
 * port a hidden page goes on making frames, so a frame counts as seen only from that moment on.
 */
async function timed(at: At, tab: string, view: Page): Promise<{ marked: number; drawn: number }> {
  const { rect } = await panelState(at.w.chrome);
  const { turns } = await watchTurns(windowHandle(at.w.app.pid), rect, 1500);
  const frames = view.evaluate(() => new Promise<number[]>((res) => {
    const all: number[] = [];
    const end = Date.now() + 1500;
    const go = () => { all.push(Date.now()); if (Date.now() < end) requestAnimationFrame(go); else res(all); };
    requestAnimationFrame(go);
    setTimeout(() => res(all), 2500);
  }));
  const marked = at.w.chrome.evaluate((t) => new Promise<{ from: number; at: number }>((res) => {
    const el = document.querySelector<HTMLElement>(`#row [data-v="${t}"]`)!;
    let from = 0;
    el.addEventListener('click', () => { from = Date.now(); }, { capture: true, once: true });
    const o = new MutationObserver(() => { if (el.getAttribute('aria-selected') === 'true') { o.disconnect(); requestAnimationFrame(() => res({ from, at: Date.now() })); } });
    o.observe(el, { attributes: true });
  }), tab);
  await at.press(tab);
  const m = await marked;
  const turn = (await turns).filter((t) => t.shown === (tab !== 'atlas'));
  expect(turn, 'the tool\'s view turned once').toHaveLength(1);
  // the second frame begun once it is there: the first is then on the screen
  const seen = (await frames).filter((f) => f >= turn[0].at)[1];
  return { marked: m.at - m.from, drawn: seen - m.from };
}

test('T5: a tab is marked and its view drawn within 100 ms, and Atlas comes back as it was', async () => {
  const at = await start('t5', { practice: (f) => cpSync(PRACTICE, f, { recursive: true }) });
  await at.open('practice');
  const { atlas, chrome } = at.w;
  // the first press: the app's own line in the rectangle until the tool has drawn
  const line = chrome.evaluate(() => new Promise<string>((res) => new MutationObserver((_, o) => { const t = document.getElementById('world')!.textContent; if (t) { o.disconnect(); res(t); } }).observe(document.getElementById('world')!, { childList: true })));
  const from = Date.now();
  await at.press('little-lens');
  expect(await line).toBe('Opening Little Lens');
  const lens = await at.lens();
  await expect.poll(async () => (await panelState(chrome)).opening, { intervals: [10] }).toBe(false);
  const first = Date.now() - from;
  await expect(worldName(lens)).toHaveText('Practice');
  const whole = Date.now() - from;
  await expect(chrome.locator('#world')).toBeEmpty();
  await isShown(at, 'tool');

  // Atlas on an open editor, scrolled, words in it not saved yet
  await at.press('atlas');
  const long = await atlas.evaluate(async () => (await (window as any).__atlasTestApi.getActiveStore().createElement('narrative', { name: 'A long one', supertype: 'Book', story: Array.from({ length: 80 }, (_, i) => `Paragraph ${i}.`).join('\n\n') })).id as string);
  await atlas.evaluate(async () => { const api = (window as any).__atlasTestApi; api.patchData(await api.getActiveStore().listElements()); });
  await gotoWriting(atlas, long);
  await atlas.keyboard.press('Control+End');
  await atlas.keyboard.type(' words not saved');
  const stands = () => atlas.evaluate(() => {
    const ed = document.querySelector<HTMLElement>('.atlas-writing-workspace-prose .ProseMirror')!;
    let box: HTMLElement | null = ed;
    while (box && box.scrollHeight <= box.clientHeight + 4) box = box.parentElement;
    const s = getSelection()!;
    return { hash: location.hash, end: ed.innerText.trimEnd().slice(-16), top: box ? Math.round(box.scrollTop) : -1, caret: [s.anchorNode?.textContent?.slice(-16), s.anchorOffset], size: [innerWidth, innerHeight] };
  });
  await atlas.waitForTimeout(300);
  const before = await stands();
  expect(before.top, 'scrolled').toBeGreaterThan(0);

  const times: Record<string, Array<{ marked: number; drawn: number }>> = { 'little-lens': [], atlas: [] };
  for (let i = 0; i < 6; i++) {
    times['little-lens'].push(await timed(at, 'little-lens', lens));
    await isShown(at, 'tool');
    times.atlas.push(await timed(at, 'atlas', atlas));
    await isShown(at, 'atlas');
    expect(await stands()).toEqual(before);
  }
  await atlas.keyboard.type('!');
  expect((await stands()).end).toBe('words not saved!');
  console.log(`T5: the first press: the tool's first frame ${first} ms, its world drawn ${whole} ms; after it ${JSON.stringify(times)}`);
  for (const [tab, list] of Object.entries(times)) for (const t of list) expect(Math.max(t.marked, t.drawn), `${tab} ${JSON.stringify(list)}`).toBeLessThan(100);
});

test('T6: a large world opens (OW_TOOLS_LARGE names its folder), its time and its worker written down', async () => {
  const large = process.env.OW_TOOLS_LARGE ?? '';
  test.skip(!large || !existsSync(large), 'OW_TOOLS_LARGE names no world folder');
  test.setTimeout(900_000);
  const at = await start('t6', { large: (f) => cpSync(large, f, { recursive: true, filter: (p) => !/[\\/]\.git$/.test(p) }) });
  const asked = Date.now();
  await at.open('large');
  // Atlas's own reading of so many files holds the whole window for a while: pressed once every page answers again
  for (let quick = 0; quick < 5;) {
    const t = Date.now();
    await Promise.all([at.w.chrome.evaluate(() => 1), at.w.atlas.evaluate(() => 1), panelState(at.w.chrome)]);
    quick = Date.now() - t < 200 ? quick + 1 : 0;
    await sleep(300);
  }
  const atlas = Date.now() - asked;
  const from = Date.now();
  await at.press('little-lens');
  const lens = await at.lens();
  const frame = Date.now() - from;
  await lens.locator('.pill').first().waitFor({ timeout: 300_000 });
  const page = Date.now() - from;
  const workers = lens.workers().map((x) => x.url());
  await expect(lens.locator('.stage canvas, .wbody canvas, .wbody svg').first()).toBeVisible({ timeout: 300_000 });
  const c = await counted(lens);
  // again, with nothing changed and with one file changed
  const stamp = await lens.evaluate(async () => { const t = performance.now(); await (window as any).__TAURI_INTERNALS__.invoke('tool_stamp'); return Math.round(performance.now() - t); });
  const answer = await lens.evaluate(async () => { const t = performance.now(); const a = await (window as any).owHost.world(); return { ms: Math.round(performance.now() - t), files: a.files.length, mb: Math.round(a.files.reduce((n: number, f: any) => n + f.bytes.length, 0) / 1e5) / 10 }; });
  const settled = Date.now();
  const line = `T6: ${elementFiles(join(at.home, 'large')).length} element files that are not map space, in Atlas after ${atlas} ms: the view ${frame} ms after the press, the world's page ${page} ms, ${c.all} drawn; the stamp ${stamp} ms, one whole answer ${JSON.stringify(answer)}; workers at the page: ${JSON.stringify(workers)}`;
  console.log(line);
  if (process.env.OW_TOOLS_TIMES) appendFileSync(process.env.OW_TOOLS_TIMES, `${new Date(settled).toISOString()} ${line}\n`);
  expect(c.all).toBeGreaterThan(0);
});

test('T9: closing with a tool on and words waiting in Atlas: they are on the disk, no question, gone within 5 s', async () => {
  const at = await start('t9', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') });
  await at.open('salt');
  // the tool on, Atlas hidden, then words waiting in it (typed over the debugging port)
  await typeInAtlas(at, ' BEFORE');
  await at.press('little-lens');
  await isShown(at, 'tool');
  await at.w.atlas.keyboard.type(' LAST-WORDS');
  await expect.poll(() => words(at.w.atlas)).toContain('LAST-WORDS');
  const file = logFile(at);
  expect(readFileSync(file, 'utf8')).not.toContain('LAST-WORDS');
  const { proc, dataDir, exited } = at.w.app;
  await leaveTools();
  await at.w.app.detach();
  // the asking is a program of its own, started and waited for: 1 s as a rule, 20 s and more on a busy computer
  const from = Date.now();
  closeWindowOf(proc.pid!);
  const asked = Date.now();
  const code = await Promise.race([exited, sleep(15000).then(() => 'still running')]);
  const took = Date.now() - asked;
  console.log(`T9: gone ${took} ms after the close was asked, which took ${asked - from} ms itself`);
  expect(logLines(join(dataDir, 'dialogs.log')), 'no question').toEqual([]);
  expect(code).toBe(0);
  expect(took).toBeLessThan(5000);
  expect(readFileSync(file, 'utf8')).toContain('LAST-WORDS');
});

test('T9: with a save that fails, the question is asked, and its no keeps the app', async () => {
  const at = await start('t9-fails', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') });
  await at.open('salt');
  await at.press('little-lens');
  await isShown(at, 'tool');
  await at.w.atlas.evaluate(() => (window as any).__owShell.setLeaveFlush(async () => false));
  closeWindowOf(at.w.app.pid);
  await expect.poll(() => logLines(join(at.w.app.dataDir, 'dialogs.log')).join(), { timeout: 10000 }).toContain('Your last changes did not save');
  await sleep(500);
  expect(at.w.app.proc.exitCode).toBeNull();
});

test('T10: F6 leaves a tool for the row, and comes back to where focus was', async () => {
  const at = await start('t10', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') });
  await at.open('salt');
  const { chrome } = at.w;
  // opened by the keyboard: focus stays on its tab
  await chrome.locator('#row [data-v="atlas"]').focus();
  await chrome.keyboard.press('ArrowRight');
  await chrome.keyboard.press('Enter');
  const lens = await at.lens();
  await expect(worldName(lens)).toHaveText('Saltmere Isles');
  await expect.poll(async () => (await panelState(chrome)).opening).toBe(false);
  const inRow = () => chrome.evaluate(() => document.activeElement?.getAttribute('data-v') ?? null);
  expect(await inRow()).toBe('little-lens');
  await lens.getByLabel('Search name and description').focus();
  const inLens = () => lens.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName);
  const blur = (p: Page) => p.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  for (let i = 0; i < 2; i++) {
    await blur(chrome);
    await lens.keyboard.press('F6');
    await expect.poll(inRow, { message: 'F6 in the tool: the tab it was opened by' }).toBe('little-lens');
    await blur(lens);
    await chrome.keyboard.press('F6');
    await expect.poll(inLens, { message: 'F6 in the row: back to the search' }).toBe('Search name and description');
  }
  // and with Atlas on, it goes to Atlas
  await at.press('atlas');
  await blur(lens);
  await chrome.keyboard.press('F6');
  await at.w.atlas.waitForTimeout(500);
  expect(await inLens()).toBe('BODY');
});

test('T11: another world is the one shown at the next press; a renamed one is the same; two of one name are two', async () => {
  const other: Array<[string, El]> = [['character', { id: id(1), name: 'Someone Else', description: 'Not Ada.' }], ['narrative', { id: id(30), name: 'The Log', supertype: 'Book' }]];
  const at = await start('t11', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles'), pepper: (f) => writeWorld(f, 'w-pepper', 'Pepper'), twin: (f) => writeWorld(f, 'w-twin', 'Saltmere Isles', other) });
  await at.open('salt');
  await at.press('little-lens');
  const lens = await at.lens();
  await expect(worldName(lens)).toHaveText('Saltmere Isles');
  const on = (n: number) => lens.evaluate((i) => { location.hash = `#/file/e/${i}`; }, id(n));
  await on(1);
  await expect(elementName(lens)).toHaveText('Ada Vane');
  // renamed: the same world, so the person stays where they were
  await at.press('atlas');
  const world = join(at.home, 'salt', 'world.json');
  writeFileSync(world, readFileSync(world, 'utf8').replace('Saltmere Isles', 'Saltmere Reborn'));
  await at.press('little-lens');
  await expect.poll(() => words(lens)).toContain('Saltmere Reborn');
  await expect(elementName(lens)).toHaveText('Ada Vane');
  // another one, at its first page
  await at.press('atlas');
  await at.open('pepper');
  await at.press('little-lens');
  await expect(worldName(lens)).toHaveText('Pepper');
  expect(await lens.evaluate(() => location.hash)).toBe('#/file');
  // back to the first, renamed back, then its twin by name with the same element ids: at its first page
  await at.press('atlas');
  writeFileSync(world, readFileSync(world, 'utf8').replace('Saltmere Reborn', 'Saltmere Isles'));
  await at.open('salt');
  await at.press('little-lens');
  await expect(worldName(lens)).toHaveText('Saltmere Isles');
  await on(1);
  await expect(elementName(lens)).toHaveText('Ada Vane');
  await at.press('atlas');
  await at.open('twin');
  await at.press('little-lens');
  await expect(lens.locator('.pill').first(), 'the twin at its first page').toHaveText(new RegExp(`^all\\s*${other.length}$`));
  await expect(worldName(lens)).toHaveText('Saltmere Isles');
  expect(await lens.evaluate(() => location.hash)).toBe('#/file');
  // and with the tool on, a world opened in Atlas is followed
  await at.open('pepper');
  await expect(worldName(lens)).toHaveText('Pepper');
});

test('while a tool is on it looks again only at a change: the same stamp reads nothing, the window\'s front asks', async () => {
  const at = await start('looks', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') });
  await at.open('salt');
  // turned as the keyboard turns it: a pointer's press gives the view the focus, and to the window's
  // library a view that has it is at the front already, so its coming there would be no news
  const turn = (tab: string) => at.w.chrome.evaluate((t) => document.querySelector<HTMLElement>(`#row [data-v="${t}"]`)!.click(), tab);
  await turn('little-lens');
  const lens = await at.lens();
  await expect(worldName(lens)).toHaveText('Saltmere Isles');
  const reads = async () => (await panelState(at.w.chrome)).reads as number;
  const looked = async () => { await lens.evaluate(() => (window as any).__owToolLook()); await lens.waitForTimeout(400); };
  expect(await reads()).toBe(0);
  for (let i = 0; i < 2; i++) { await turn('atlas'); await turn('little-lens'); await lens.waitForTimeout(500); }
  await looked();
  expect(await reads(), 'nothing changed, nothing read').toBe(0);
  // a file changed by another program, then the window comes to the front (its own message, posted from outside)
  rmSync(join(at.home, 'salt', 'elements', 'character', readdirSync(join(at.home, 'salt', 'elements', 'character')).find((f) => f.startsWith('cleo'))!));
  toFront(windowHandle(at.w.app.pid));
  await expect.poll(reads).toBe(1);
  await expect.poll(async () => (await counted(lens)).all).toBe(ELEMENTS.length - 1);
  await expect(at.w.chrome.locator('#row .reads')).toHaveCount(1);
});

test('the states: the folder gone, its world.json no JSON, no world open; each said, and each comes back', async () => {
  const at = await start('states', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') });
  await at.open('salt');
  await at.press('little-lens');
  const lens = await at.lens();
  await expect(worldName(lens)).toHaveText('Saltmere Isles');
  const again = async () => { await lens.evaluate(() => (window as any).__owToolLook()); };
  const world = join(at.home, 'salt', 'world.json');
  const was = readFileSync(world);
  writeFileSync(world, '{ "api": { "key": "PLANTED"');
  await again();
  await expect.poll(() => words(lens)).toContain("This folder's world.json can't be read, so the world can't be opened.");
  renameSync(world, world + '.away');
  await again();
  await expect.poll(() => words(lens)).toContain("This folder can't be reached. It may have been moved, or its drive is unplugged.");
  writeFileSync(world, was);
  await again();
  await expect(worldName(lens)).toHaveText('Saltmere Isles');
  // Atlas on its own first page: no folder world is open, the tab dim, and the tool says so
  await at.w.atlas.evaluate(() => { location.hash = '#/settings'; });
  await expect.poll(() => words(lens)).toContain('No folder is open. Open one in Atlas, then come back.');
  await expect(at.w.chrome.locator('#row [data-v="little-lens"]')).toHaveAttribute('aria-disabled', 'true');
  await at.press('atlas');
  expect(await tabOf(at)).toBe('atlas');
  // a press on a dim tab is refused by the shell too
  expect(await at.w.chrome.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('panel_tab', { id: 'little-lens' }).then(() => 'turned', (e: any) => e.code))).toBe('no_folder');
  expect(await at.w.chrome.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('panel_tab', { id: 'mapper' }).then(() => 'turned', (e: any) => e.code))).toBe('unknown_tool');
});

test('the tool\'s view is laid on Atlas\'s rectangle at every size, on or off, and pressing fast ends on the last press', async () => {
  const at = await start('rect', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') });
  await at.open('salt');
  const hwnd = windowHandle(at.w.app.pid);
  // Atlas pressed before the tool has drawn, and again and again: the last press holds
  // (all in one turn of the page: the shell numbers each as it comes)
  const quick = (ids: string[]) => at.w.chrome.evaluate(async (ids) => {
    const all: Array<Promise<unknown>> = [];
    for (const id of ids) { all.push((window as any).__TAURI_INTERNALS__.invoke('panel_tab', { id })); }
    return Promise.race([Promise.all(all).then(() => 'each answered'), new Promise((r) => setTimeout(() => r('one never answered'), 20000))]);
  }, ids);
  expect(await quick(['little-lens', 'atlas', 'little-lens', 'atlas'])).toBe('each answered');
  expect(await tabOf(at)).toBe('atlas');
  await at.press('little-lens');
  const lens = await at.lens();
  await expect(worldName(lens)).toHaveText('Saltmere Isles');
  const same = async () => {
    await sleep(500);
    const { rect } = await panelState(at.w.chrome);
    const views = viewRects(hwnd).views.filter((v) => v.x === rect.x && v.y === rect.y && v.w === rect.width && v.h === rect.height);
    expect(views, 'two views on the rectangle').toHaveLength(2);
  };
  await same();
  setClientSize(hwnd, 1500, 900);
  await same();
  await at.press('atlas');
  setClientSize(hwnd, 1700, 1000);
  await same();
  expect(await quick(['little-lens', 'atlas', 'little-lens', 'atlas', 'little-lens'])).toBe('each answered');
  await expect.poll(() => tabOf(at)).toBe('little-lens');
  await sleep(1500);
  expect([await shown(at), await tabOf(at)]).toEqual(['tool', 'little-lens']);
});
