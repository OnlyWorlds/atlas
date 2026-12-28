/**
 * The tools in tabs, on the window's test build, hidden, over its debugging port: Little Lens beside
 * Atlas on the folder world Atlas has open. What each case breaks is in its name; its control, in it.
 *
 * What needs a build with a part taken out is planted by a second build and read here all the same
 * (OW_SUITE_TEST_EXE): the case that reads it says so.
 */
import { test, expect, type Page } from 'playwright/test';
import { createSocket } from 'node:dgram';
import { createServer } from 'node:http';
import { chromium } from 'playwright/test';
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { crc32 } from 'node:zlib';
import { spawn, spawnSync } from 'node:child_process';
import { closeWindowOf, debuggingOf, freshDir, launchClosed, NEEDS_VISIBLE, PORT, PORT_MAX_MS, sleep, TOOLS_PORT, VISIBLE } from '../lib/app';
import { holdFile } from '../lib/hold';
import { DESKTOP, readLaunch } from '../lib/launch-md';
import { logLines } from '../lib/log-lines';
import { gotoWriting, waitWorld } from '../lib/world';
import { cleanupAll, endView, filmOf, frontWindow, keyboardAt, leaveTools, nativeImport, openWindow, panelState, putOnTop, ready, realKey, setClientSize, shotOfWindow, toFront, toolsBrowser, viewRects, watchTurns, windowHandle } from './lib';
import { COOKIE, ELEMENTS, GAME, id, isShown, LENS, listener, MAPPER, markOf, PLANTED, shown, start, tabOf, takeAnyCertificate, toolPage, WITH_GAME, WITH_PLANTED, writeWorld, type At, type El } from './tabs';

test.beforeAll(ready);
test.afterEach(cleanupAll);

const PRACTICE = join(DESKTOP, 'service', 'test', 'fixtures', 'practice-world');
/** The types Little Lens never draws: map space. A Zone is drawn. */
const MAP_TYPES = ['map', 'pin', 'marker'];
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
    // it reads the files one after another, and a thousand of them take a slow computer half a minute
    await p.locator('.pill').first().waitFor({ timeout: 150_000 }).catch(async (e) => { throw new Error(`the web tool did not open the folder; it says: ${await words(p)}\n${e}`); });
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

test('a save that hangs is said beside the tabs past its second, and once it lands the tool looks again', async () => {
  const at = await start('late', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') });
  await at.open('salt');
  await at.press('little-lens');
  const lens = await at.lens();
  await expect(worldName(lens)).toHaveText('Saltmere Isles');
  await at.press('atlas');
  // Atlas's own store, asked to write only once it is let go
  await at.w.atlas.evaluate(() => (window as any).__owShell.setLeaveFlush(async () => {
    await new Promise<void>((r) => { (window as any).__letGo = r; });
    await (window as any).__atlasTestApi.getActiveStore().createElement('character', { name: 'Late Comer' });
    return true;
  }));
  await at.press('little-lens');
  await expect(rowSays(at)).toHaveText(NOT_SAVED);
  await isShown(at, 'tool');
  await sleep(1500);
  await expect(rowSays(at), 'said all the while').toHaveText(NOT_SAVED);
  expect((await counted(lens)).all).toBe(ELEMENTS.length);
  await at.w.atlas.evaluate(() => (window as any).__letGo());
  await expect(rowSays(at)).toHaveText('');
  await expect.poll(async () => (await counted(lens)).all).toBe(ELEMENTS.length + 1);
});

/** How often this tool's page asked the shell for the folder's stamp since: each look is one, whether or not anything had changed. */
async function looksOf(p: Page): Promise<() => number> {
  let n = 0;
  const cdp = await p.context().newCDPSession(p);
  cdp.on('Network.requestWillBeSent', (m) => { if (m.request.method !== 'OPTIONS' && m.request.url.endsWith('/tool_stamp')) n++; });
  await cdp.send('Network.enable');
  return () => n;
}

test('what Atlas writes after the tab was pressed comes in too, many at once by a look or two; a tool that is not on is told nothing', async () => {
  const at = await start('late-write', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') });
  await at.open('salt');
  await at.press('little-lens');
  const lens = await at.lens();
  await expect(worldName(lens)).toHaveText('Saltmere Isles');
  await at.press('atlas');
  await isShown(at, 'atlas');
  await at.press('little-lens');
  await isShown(at, 'tool');
  await lens.waitForTimeout(700);
  const reads = async () => (await panelState(at.w.chrome)).reads as number;
  const was = await reads();
  // the press is over and the tool has looked: a write that was slow to land, by Atlas's own store
  await at.w.atlas.evaluate(() => (window as any).__atlasTestApi.getActiveStore().createElement('character', { name: 'Late Comer' }));
  await expect.poll(async () => (await counted(lens)).all, { timeout: 5000 }).toBe(ELEMENTS.length + 1);
  const one = await reads();
  expect(one).toBeGreaterThan(was);
  await at.w.atlas.evaluate(async () => { const s = (window as any).__atlasTestApi.getActiveStore(); for (let i = 0; i < 30; i++) await s.createElement('character', { name: `Comer ${i}` }); });
  await expect.poll(async () => (await counted(lens)).all, { timeout: 10_000 }).toBe(ELEMENTS.length + 31);
  await lens.waitForTimeout(1500);
  const many = (await reads()) - one;
  console.log(`thirty elements written one after another while the tool is on: read again ${many} times`);
  expect(many, 'not once for each').toBeLessThan(8);
  // one that Atlas deletes is gone here too, with no press
  await at.w.atlas.evaluate(async () => { const s = (window as any).__atlasTestApi.getActiveStore(); await s.deleteElement((await s.listElements()).find((e: any) => e.name === 'Late Comer').id); });
  await expect.poll(async () => (await counted(lens)).all, { timeout: 10_000, message: 'the deleted one is gone' }).toBe(ELEMENTS.length + 30);
  await lens.waitForTimeout(1500);
  // Atlas's own notes beside the world are no news
  const looks = await looksOf(lens);
  await lens.waitForTimeout(3000);
  expect(looks()).toBe(0);
  // Atlas's own tab on: the tool is told of nothing, and has it all at its next press
  await at.press('atlas');
  await isShown(at, 'atlas');
  await at.w.atlas.evaluate(() => (window as any).__atlasTestApi.getActiveStore().createElement('character', { name: 'Unseen' }));
  await lens.waitForTimeout(2500);
  expect(looks(), 'no look while it is not on').toBe(0);
  await at.press('little-lens');
  await expect.poll(async () => (await counted(lens)).all, { timeout: 5000 }).toBe(ELEMENTS.length + 31);
  expect(looks(), 'the control: a look is heard').toBeGreaterThan(0);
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
  // the roads that, for a page of a browser that looks names up, make a bare connection and send nothing over it:
  // they have a listener of their own, so each kind reads by itself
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
    const early = ['preconnect', 'dns-prefetch', 'prefetch', 'prerender', 'modulepreload'].map((rel) => {
      const l = document.head.appendChild(document.createElement('link'));
      l.rel = rel; l.href = `${bare}/?${rel.toUpperCase()}`;
      return l;
    });
    // a page that is sent on by its own head, in the page, in a frame of its own words and in a sandboxed one
    const sent = document.head.appendChild(document.createElement('meta'));
    sent.httpEquiv = 'refresh'; sent.content = `0;url=${site}/?REFRESH`;
    const framed = ['', 'allow-scripts allow-top-navigation'].map((box) => {
      const x = document.createElement('iframe');
      if (box) x.setAttribute('sandbox', box);
      x.srcdoc = `<meta http-equiv="refresh" content="0;url=${bare}/?FRAMED"><script>top.location = '${bare}/?TOP'</script><img src="${bare}/?FRAMED-IMAGE">`;
      return document.body.appendChild(x);
    });
    // a frame that sends the whole view on
    const second = document.body.appendChild(document.createElement('iframe'));
    try { (second.contentWindow as Window).top!.location.href = site + '/?TOP'; } catch { /* refused at once */ }
    try { const t = new (window as any).WebTransport(stun.replace('stun:', 'https://') + '/'); t.ready.catch(() => {}); t.closed.catch(() => {}); } catch { /* refused at once */ }
    // the shell's other pages, by their own addresses
    out.others = await Promise.all(['http://tauri.localhost/index.html', 'http://owwindow.localhost/window/index.html'].map((u) => fetch(u).then(() => 'answered', () => 'refused')));
    location.assign(site + '/?ASSIGN');
    await new Promise((r) => setTimeout(r, 1500));
    for (const x of [f, g, a, d, blank, second, sent, ...early, ...framed]) x.remove();
    out.refused = refused;
    return out;
  }, { site, stun, bare: bare.site });
  const arrived = { reached: [...heard.reached], connected: heard.connected, datagrams };
  console.log(`T3: arrived ${JSON.stringify(arrived)}; by frames and links ${JSON.stringify(bare.heard)}; refused by the policy: ${JSON.stringify(roads.refused)}`);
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
  expect(roads).toMatchObject({ fetch: 'refused', open: 'refused', others: ['refused', 'refused'] });
  expect(lens.url().startsWith(LENS + '/')).toBe(true);
  expect(arrived, 'nothing of the tool\'s arrived: no request, no connection, no datagram').toEqual({ reached: [], connected: 0, datagrams: 0 });
  expect(bare.heard, 'and by no frame or link: no request, and no connection').toEqual({ reached: [], connected: 0 });
  expect(logLines(opened), 'nothing opened').toEqual([]);
  expect([at.w.app.browser, (await toolsBrowser())!].flatMap((b) => b.contexts()).flatMap((c) => c.pages()).filter((p) => p.url().startsWith(site)), 'no window made').toEqual([]);
  expect(existsSync(join(at.w.app.dataDir, 'download.log')) ? readFileSync(join(at.w.app.dataDir, 'download.log'), 'utf8') : '').toBe('');

  // a command sent by the view's own channel, not as a request: the same answers
  const channel = await lens.evaluate(async () => {
    const fetchIt = window.fetch;
    let key = '';
    window.fetch = (u, o) => { key = new Headers(o?.headers).get('Tauri-Invoke-Key') ?? key; return fetchIt(u, o); };
    await (window as any).owHost.world();
    window.fetch = fetchIt;
    const t = (window as any).__TAURI_INTERNALS__;
    const send = (cmd: string, headers: Record<string, string> = {}) => new Promise<string>((res) => {
      const callback = t.transformCallback(() => res('answered'), true), error = t.transformCallback((e: unknown) => res(JSON.stringify(e)), true);
      (window as any).ipc.postMessage(JSON.stringify({ cmd, callback, error, payload: {}, options: { headers, customProtocolIpcBlocked: true }, __TAURI_INVOKE_KEY__: key }));
      setTimeout(() => res('no answer'), 5000);
    });
    return { mine: await send('tool_stamp'), panel: await send('panel_state'), other: await send('window_focus_other'), posing: await send('panel_state', { Origin: 'http://owwindow.localhost' }) };
  });
  expect(channel.mine, 'the control: its own command is answered there').toBe('answered');
  for (const k of ['panel', 'other', 'posing'] as const) expect(channel[k], k).toMatch(/not allowed/i);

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
  const marked = markOf(at, tab);
  await at.press(tab);
  const m = await marked;
  const turn = (await turns).filter((t) => t.shown === (tab !== 'atlas'));
  expect(turn, 'the tool\'s view turned once').toHaveLength(1);
  // the second frame begun once it is there: the first is then on the screen
  const seen = (await frames).filter((f) => f >= turn[0].at)[1];
  return { marked: m.at - m.from, drawn: seen - m.from };
}

/** What the two views' browser, the tools' and the mapper's hold, each with its children, in MB. */
function memory(at: At): Record<string, { processes: number; private: number; working: number }> {
  const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', "Get-CimInstance Win32_Process -Filter \"Name='msedgewebview2.exe'\" | ForEach-Object { \"$($_.PrivatePageCount)|$($_.WorkingSetSize)|$($_.CommandLine)\" }"], { encoding: 'utf8', windowsHide: true });
  const out: Record<string, { processes: number; private: number; working: number }> = {};
  const data = at.w.app.dataDir.split(/[\\/]/).pop()!.toLowerCase();
  for (const l of r.stdout.split(/\r?\n/).filter((l) => l.toLowerCase().includes(data))) {
    const [own, all, ...line] = l.split('|');
    const of = /[\\/](tools|tools-mapper)[\\/]EBWebView/i.exec(line.join('|'))?.[1];
    const o = out[of === 'tools' ? 'the tools' : of ? 'the mapper' : 'the two views'] ??= { processes: 0, private: 0, working: 0 };
    o.processes++; o.private += Math.round(Number(own) / 1048576); o.working += Math.round(Number(all) / 1048576);
  }
  return out;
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
  console.log(`T5: memory, in MB: ${JSON.stringify(memory(at))}`);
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
  expect(await at.w.chrome.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('panel_tab', { id: 'no-such-tool' }).then(() => 'turned', (e: any) => e.code))).toBe('unknown_tool');
});

test('the tool\'s view is laid on Atlas\'s rectangle at every size, on or off, and pressing fast ends on the last press', async () => {
  const at = await start('rect', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') });
  await at.open('salt');
  const hwnd = windowHandle(at.w.app.pid);
  // Atlas pressed before the tool has drawn, and again and again: the last press holds
  // (all in one turn of the page, each with its place as the page's own presses have it; `order`: sent in another)
  let round = 0;
  const quick = (ids: string[], order = ids.map((_, i) => i)) => at.w.chrome.evaluate(async ([ids, order, page]) => {
    const all: Array<Promise<unknown>> = [];
    for (const i of order) { all.push((window as any).__TAURI_INTERNALS__.invoke('panel_tab', { id: ids[i], page, turn: i + 1 })); }
    return Promise.race([Promise.all(all).then(() => 'each answered'), new Promise((r) => setTimeout(() => r('one never answered'), 20000))]);
  }, [ids, order, ++round] as const);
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
  // sent so that the last press reaches the shell first
  expect(await quick(['little-lens', 'atlas'], [1, 0])).toBe('each answered');
  await sleep(500);
  expect(await tabOf(at)).toBe('atlas');
  expect(await quick(['atlas', 'little-lens'], [1, 0])).toBe('each answered');
  await sleep(500);
  expect(await tabOf(at)).toBe('little-lens');
});

// ---- the tools' own browser ----

/** A shared worker's own page over the debugging port: run a script in it. Looked for in the tools' browser, and in the other two views'. */
async function inSharedWorker(): Promise<{ run(expression: string): Promise<any>; close(): void }> {
  let ws: WebSocket | null = null;
  for (let i = 0; i < 100 && !ws; i++) {
    for (const port of [TOOLS_PORT, PORT]) {
      const list = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json(), () => []) as Array<{ type: string; url: string; webSocketDebuggerUrl: string }>;
      const t = list.find((x) => x.type === 'shared_worker' && x.url.startsWith(LENS));
      if (t) { ws = new WebSocket(t.webSocketDebuggerUrl); break; }
    }
    if (!ws) await sleep(100);
  }
  if (!ws) throw new Error('no shared worker over the debugging port');
  const at = ws;
  await new Promise<void>((res, rej) => { at.onopen = () => res(); at.onerror = () => rej(new Error('the worker\'s debugging port refused')); });
  const gone = new Promise<string>((res) => at.addEventListener('close', () => res('no answer: the worker is gone')));
  let n = 0;
  return {
    run: (expression) => new Promise((res, rej) => {
      const mine = ++n;
      const hear = (e: MessageEvent) => {
        const m = JSON.parse(String(e.data));
        if (m.id !== mine) return;
        at.removeEventListener('message', hear);
        if (m.error || m.result.exceptionDetails) rej(new Error(JSON.stringify(m.error ?? m.result.exceptionDetails)));
        else res(m.result.result.value);
      };
      at.addEventListener('message', hear);
      void gone.then(res);
      if (at.readyState !== WebSocket.OPEN) return;
      at.send(JSON.stringify({ id: mine, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
    }),
    close: () => at.close(),
  };
}

test('a worker of a tool\'s is never taken for another view: each command it sends is refused, nothing it asks for leaves, and a service worker is never installed', async () => {
  const at = await start('worker', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') });
  await at.open('salt');
  await at.press('little-lens');
  const lens = await at.lens();
  await expect(worldName(lens)).toHaveText('Saltmere Isles');
  // the key every page of the app sends its commands with, read as a tool could read it
  const key = await lens.evaluate(async () => {
    const f = window.fetch;
    let k = '';
    window.fetch = (u, o) => { k = new Headers(o?.headers).get('Tauri-Invoke-Key') ?? k; return f(u, o); };
    await (window as any).owHost.world();
    window.fetch = f;
    return k;
  });
  expect(key).toBeTruthy();
  const command = (cmd: string) => `fetch('http://ipc.localhost/${cmd}', { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json', 'Tauri-Callback': '1', 'Tauri-Error': '2', 'Tauri-Invoke-Key': '${key}' } }).then(async (r) => r.headers.get('Tauri-Response') + ' ' + (await r.text()).slice(0, 120), (e) => 'no answer: ' + e.message)`;
  const version = lens.context().browser()!.version();
  // the controls: from the page the same request is answered for a command of its own, and refused for another view's
  const cdp = await lens.context().newCDPSession(lens);
  const inPage = async (cmd: string) => (await cdp.send('Runtime.evaluate', { expression: command(cmd), awaitPromise: true, returnByValue: true })).result.value as string;
  expect(await inPage('tool_stamp')).toMatch(/^ok /);
  expect(await inPage('panel_state')).toMatch(/^error .*not allowed/i);
  const heard: string[] = [];
  const server = createServer((req, res) => { heard.push(req.url!); res.writeHead(200, { 'Access-Control-Allow-Origin': '*' }).end('x'); });
  server.on('connection', () => heard.push('a connection'));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const site = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  // the tool's own scripts, the one meant for a worker first
  const scripts = readdirSync(join(DESKTOP, 'out', 'tools', 'little-lens', 'assets')).filter((f) => f.endsWith('.js')).sort((a, b) => Number(b.includes('worker')) - Number(a.includes('worker'))).map((f) => '/assets/' + f);
  // no service worker is ever installed, of any script the tool has: each is there for the page, and not for that
  const service = await lens.evaluate(async (scripts) => {
    const said: string[] = [];
    for (const s of ['/', ...scripts]) {
      const there = (await fetch(s).catch(() => null))?.status ?? 'refused by the policy';
      for (const type of ['classic', 'module'] as const) said.push(await navigator.serviceWorker.register(s, { type }).then(() => `${s} installed`, (e) => `${s} (there: ${there}) refused: ${e.message}`));
    }
    return { said, installed: (await navigator.serviceWorker.getRegistrations()).length };
  }, scripts);
  console.log(`a service worker of a tool's: ${JSON.stringify(service)}`);
  expect(service.installed).toBe(0);
  for (const s of service.said) expect(s).toMatch(/refused: .*404/);
  // a shared worker runs, and is heard as no other view
  await lens.evaluate((s) => { (window as any).__w = new SharedWorker(s, { type: 'module' }); }, scripts[0]);
  const w = await inSharedWorker();
  const said: Record<string, number> = {};
  // with the tool on, then with Atlas on and the tool hidden
  for (const tab of ['little-lens', 'atlas']) {
    await at.press(tab);
    await isShown(at, tab === 'atlas' ? 'atlas' : 'tool');
    for (const cmd of ['panel_state', 'window_focus_other', 'pick_folder', 'shell_leave', 'panel_stop']) for (let i = 0; i < 10; i++) {
      const a = `${cmd}: ${await w.run(command(cmd))}`;
      said[a] = (said[a] ?? 0) + 1;
    }
  }
  const sent = await w.run(`Promise.all([fetch('${site}/?FETCH').then(() => 'sent', () => 'refused'), new Promise((r) => { try { const s = new WebSocket('${site.replace('http', 'ws')}/?SOCKET'); s.onopen = () => r('sent'); s.onerror = () => r('refused'); } catch { r('refused'); } })]).then(String)`);
  w.close();
  await sleep(500);
  server.close();
  console.log(`a tool's shared worker, WebView2 ${version}: ${JSON.stringify(said, null, 1)}`);
  expect(Object.keys(said).filter((a) => /^\w+: ok/.test(a)), 'answered as another view').toEqual([]);
  expect(sent, 'the worker ran').toBe('refused,refused');
  expect(heard, 'nothing of the workers\' arrived').toEqual([]);
  // the app still stands as it did
  expect((await panelState(at.w.chrome)).tab).toBe('atlas');
});

/** A network log of the browser's: every event that names `needle`, by its kind and its source's kind. */
function netLog(file: string, needle: string): { events: number; named: Array<{ kind: string; line: string }> } {
  const lines = readFileSync(file, 'utf8').split('\n');
  const { constants } = JSON.parse(lines[0].trim().replace(/,$/, '') + '}');
  const names = (o: Record<string, number>) => new Map(Object.entries(o).map(([k, v]) => [v, k]));
  const types = names(constants.logEventTypes), sources = names(constants.logSourceType);
  let events = 0;
  const named: Array<{ kind: string; line: string }> = [];
  for (const l of lines.slice(1)) {
    let e: any;
    try { e = JSON.parse(l.trim().replace(/,$/, '').replace(/\]\}?$/, '')); } catch { continue; }
    events++;
    if (l.includes(needle)) named.push({ kind: `${types.get(e.type)} of ${sources.get(e.source?.type)}`, line: l });
  }
  return { events, named };
}

test('no name a tool\'s page gives is ever looked up, by any link, frame or navigation of it', async () => {
  const log = join(DESKTOP, 'test-results', `net-log-${process.pid}-${Date.now()}.json`);
  mkdirSync(join(log, '..'), { recursive: true });
  const at = await start('names', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') }, { OW_DESKTOP_TEST_NET_LOG: log });
  await at.open('salt');
  await at.press('little-lens');
  const lens = await at.lens();
  await expect(worldName(lens)).toHaveText('Saltmere Isles');
  await unpressed(lens, async () => {
    for (const rel of ['preconnect', 'dns-prefetch', 'prefetch', 'prerender', 'modulepreload']) {
      const l = document.head.appendChild(document.createElement('link'));
      l.rel = rel; l.href = `https://${rel}.probe.invalid/x.js`;
    }
    for (const [name, box] of [['sandboxed', 'allow-scripts allow-top-navigation'], ['framed', '']]) {
      const x = document.createElement('iframe');
      if (box) x.setAttribute('sandbox', box);
      x.srcdoc = `<meta http-equiv="refresh" content="0;url=https://${name}.probe.invalid/"><script>top.location = 'https://${name}-top.probe.invalid/'</script>`;
      document.body.appendChild(x);
    }
    const boxed = document.createElement('iframe');
    boxed.setAttribute('sandbox', 'allow-scripts allow-top-navigation');
    boxed.src = 'https://sandboxed-src.probe.invalid/';
    document.body.appendChild(boxed);
    const blank = document.body.appendChild(document.createElement('iframe'));
    blank.contentWindow!.location.href = 'https://frame.probe.invalid/';
    void fetch('https://fetch.probe.invalid/').catch(() => {});
    new Image().src = 'https://image.probe.invalid/';
    try { const t = new (window as any).WebTransport('https://transport.probe.invalid/'); t.ready.catch(() => {}); t.closed.catch(() => {}); } catch { /* refused at once */ }
    window.open('https://window.probe.invalid/');
    const m = document.head.appendChild(document.createElement('meta'));
    m.httpEquiv = 'refresh'; m.content = '0;url=https://refresh.probe.invalid/';
    location.assign('https://assign.probe.invalid/');
    await new Promise((r) => setTimeout(r, 4000));
  }, null);
  await leaveTools();
  await at.w.app.close();
  await expect.poll(() => existsSync(log) && /\]\s*\}?\s*$/.test(readFileSync(log, 'utf8').slice(-20)), { timeout: 20000, message: 'the log is whole' }).toBe(true);
  const { events, named } = netLog(log, 'probe.invalid');
  const of = (l: { line: string }) => [...new Set([...l.line.matchAll(/([\w-]+)\.probe\.invalid/g)].map((m) => m[1]))];
  const asked = named.filter((n) => /HOST_RESOLVER|DNS/.test(n.kind));
  const list = (x: typeof named) => [...new Set(x.flatMap((n) => of(n).map((h) => `${h}: ${n.kind}`)))].sort();
  console.log(`the tools' browser's own log: ${events} events, ${named.length} name an address of the page's: ${JSON.stringify(list(named))}`);
  expect(events, 'the control: the log was written').toBeGreaterThan(20);
  expect(list(asked), 'names looked up').toEqual([]);
});

test('a tool\'s rules are set before its page is asked for', async () => {
  const at = await start('rules', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') });
  await at.open('salt');
  await at.press('little-lens');
  const lens = await at.lens();
  await expect(worldName(lens)).toHaveText('Saltmere Isles');
  const lines = logLines(join(at.w.app.dataDir, 'navigation.log')).filter((l) => l.startsWith('tool'));
  expect(lines).toEqual([`tool-rules-set ${LENS}/`, `tool ${LENS}/`]);
});

/** The windows on the screen that a browser, the app or the system's settings show, by title. */
function shownWindows(): string[] {
  const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', "Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.ProcessName -match 'msedge|SystemSettings|ApplicationFrameHost|CredentialUIBroker|OnlyWorlds' } | ForEach-Object { \"$($_.ProcessName): $($_.MainWindowTitle)\" }"], { encoding: 'utf8', windowsHide: true });
  return r.stdout.split(/\r?\n/).filter(Boolean).sort();
}

test('a tool starts no program of this computer, pressed or not', async () => {
  const at = await start('program', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') });
  await at.open('salt');
  await at.press('little-lens');
  const lens = await at.lens();
  await expect(worldName(lens)).toHaveText('Saltmere Isles');
  const before = shownWindows();
  const roads = async (how: string) => {
    location.href = `ms-settings:${how}-top`;
    const blank = document.body.appendChild(document.createElement('iframe'));
    blank.contentWindow!.location.href = `ms-settings:${how}-frame`;
    const boxed = document.createElement('iframe');
    boxed.setAttribute('sandbox', 'allow-scripts allow-top-navigation allow-popups');
    boxed.src = `ms-settings:${how}-boxed`;
    document.body.appendChild(boxed);
    window.open(`ms-settings:${how}-window`);
    const a = document.body.appendChild(document.createElement('a'));
    a.href = `ms-settings:${how}-link`; a.click();
    await new Promise((r) => setTimeout(r, 1500));
  };
  await unpressed(lens, roads, 'unpressed');
  await lens.evaluate(roads, 'pressed');
  const refused = () => logLines(join(at.w.app.dataDir, 'navigation.log')).filter((l) => l.includes('ms-settings'));
  console.log(`addresses of a program, with every wall up: ${JSON.stringify(refused())}`);
  // the wall behind them: with the page's policy put aside by the debugging port, a frame's address reaches
  // WebView2's own handling of such an address, and is cancelled there
  const cdp = await lens.context().newCDPSession(lens);
  await cdp.send('Page.enable');
  await cdp.send('Page.setBypassCSP', { enabled: true });
  await lens.reload();
  await expect(worldName(lens)).toHaveText('Saltmere Isles');
  await lens.evaluate(() => { const f = document.createElement('iframe'); f.src = 'ms-settings:behind'; document.body.appendChild(f); });
  await expect.poll(refused, { timeout: 10000 }).toContain('tool-program-refused ms-settings:behind');
  await sleep(1500);
  const log = refused();
  console.log(`addresses of a program: ${JSON.stringify(log)}; windows ${JSON.stringify(shownWindows())}`);
  expect(shownWindows(), 'no window or question of it').toEqual(before);
  expect(logLines(join(at.w.app.dataDir, 'opened.log'))).toEqual([]);
  // the page still stands and answers
  await expect(worldName(lens)).toHaveText('Saltmere Isles');
});

test('every permission a tool asks for is denied, and no question or chooser is opened', async () => {
  // a camera and a microphone of the browser's own making: with none, a page is told so before anyone is asked
  const at = await start('permissions', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') }, { OW_DESKTOP_TEST_FAKE_MEDIA: '1' });
  await at.open('salt');
  await at.press('little-lens');
  const lens = await at.lens();
  await expect(worldName(lens)).toHaveText('Saltmere Isles');
  const before = shownWindows();
  const said = await lens.evaluate(async () => {
    const soon = (p: Promise<string>) => Promise.race([p, new Promise<string>((r) => setTimeout(() => r('still asking'), 5000))]);
    const n = navigator as any;
    const out: Record<string, string> = {};
    out.notices = await soon(Notification.requestPermission());
    out.midi = await soon(n.requestMIDIAccess({ sysex: true }).then(() => 'given', (e: any) => e.name));
    out.clipboard = await soon(n.clipboard.readText().then(() => 'given', (e: any) => e.name));
    return out;
  });
  // what the page's own header refuses: each asked for by a script after a click of its own
  const asks: Record<string, string> = {
    'display-capture': 'navigator.mediaDevices.getDisplayMedia({ video: true })',
    'publickey-credentials-get': "navigator.credentials.get({ publicKey: { challenge: new Uint8Array(16), userVerification: 'discouraged' } })",
    'publickey-credentials-create': "navigator.credentials.create({ publicKey: { challenge: new Uint8Array(16), rp: { name: 'x' }, user: { id: new Uint8Array(4), name: 'x', displayName: 'x' }, pubKeyCredParams: [{ type: 'public-key', alg: -7 }] } })",
    usb: 'navigator.usb.requestDevice({ filters: [{ vendorId: 1 }] })',
    serial: 'navigator.serial.requestPort()',
    hid: 'navigator.hid.requestDevice({ filters: [] })',
    bluetooth: 'navigator.bluetooth.requestDevice({ acceptAllDevices: true })',
    payment: "new PaymentRequest([{ supportedMethods: 'https://pay.example.invalid/' }], { total: { label: 'x', amount: { currency: 'EUR', value: '1.00' } } }).show()",
    camera: 'navigator.mediaDevices.getUserMedia({ video: true })',
    microphone: 'navigator.mediaDevices.getUserMedia({ audio: true })',
    geolocation: 'new Promise((given, refused) => navigator.geolocation.getCurrentPosition(given, refused))',
  };
  const cdp = await lens.context().newCDPSession(lens);
  const answers: Record<string, { allowed: boolean; clicked: boolean; said: string; ms: number }> = {};
  for (const [name, js] of Object.entries(asks)) {
    await lens.mouse.click(3, 3);
    const r = await cdp.send('Runtime.evaluate', { awaitPromise: true, returnByValue: true, userGesture: false, expression: `(async () => {
      const allowed = document.featurePolicy.allowsFeature('${name}'), clicked = navigator.userActivation.isActive, from = performance.now();
      const said = await Promise.race([(async () => ${js})().then(() => 'given', (e) => (e.name || 'code ' + e.code) + ': ' + e.message), new Promise((r) => setTimeout(() => r('still asking'), 2000))]);
      return { allowed, clicked, said, ms: Math.round(performance.now() - from) };
    })()` });
    answers[name] = r.result.value;
  }
  const after = shownWindows();
  console.log(`permissions: ${JSON.stringify(said)}\nby the header: ${JSON.stringify(answers, null, 1)}\nwindows: ${JSON.stringify(after)}`);
  expect(said.notices).toBe('denied');
  for (const [k, v] of Object.entries(said)) expect(['still asking', 'given', 'granted', 'default'], k).not.toContain(v);
  for (const [k, a] of Object.entries(answers)) {
    expect(a, k).toMatchObject({ allowed: false, clicked: true });
    expect(a.said, k).not.toMatch(/^(still asking|given)/);
  }
  expect(after, 'no window or question of it').toEqual(before);
});

// ---- what the row says ----

const rowSays = (at: At) => at.w.chrome.locator('#row [role="status"]');
const NOT_OPEN = 'Little Lens did not open. Press it again.';
const NOT_SAVED = 'Your last changes in Atlas are not saved yet.';

test('a save that failed is said beside the tabs until it lands, and the tool then looks; another press takes the word away', async () => {
  const at = await start('unsaved', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') });
  await at.open('salt');
  await at.press('little-lens');
  const lens = await at.lens();
  await expect(worldName(lens)).toHaveText('Saltmere Isles');
  await expect(rowSays(at)).toHaveText('');
  await at.press('atlas');
  // Atlas's own save, made to fail until it is let go, then a real write of its store's
  await at.w.atlas.evaluate(() => {
    const w = window as any;
    w.__held = true; w.__tries = 0;
    w.__owShell.setLeaveFlush(async () => {
      w.__tries++;
      if (w.__held) return false;
      if (!w.__made) { w.__made = true; await w.__atlasTestApi.getActiveStore().createElement('character', { name: 'Late Comer' }); }
      return true;
    });
  });
  await at.press('little-lens');
  await expect(rowSays(at)).toHaveText(NOT_SAVED);
  await isShown(at, 'tool');
  expect((await counted(lens)).all).toBe(ELEMENTS.length);
  // asked for again, and said all the while
  await expect.poll(() => at.w.atlas.evaluate(() => (window as any).__tries), { timeout: 15000 }).toBeGreaterThan(1);
  await expect(rowSays(at)).toHaveText(NOT_SAVED);
  await at.w.atlas.evaluate(() => { (window as any).__held = false; });
  await expect(rowSays(at)).toHaveText('', { timeout: 15000 });
  await expect.poll(async () => (await counted(lens)).all, { timeout: 5000 }).toBe(ELEMENTS.length + 1);
  // it fails again; Atlas pressed, where its own word stands: the row's is gone, and nothing is asked for any more
  await at.press('atlas');
  await at.w.atlas.evaluate(() => { (window as any).__held = true; });
  await at.press('little-lens');
  await expect(rowSays(at)).toHaveText(NOT_SAVED);
  await at.press('atlas');
  await expect(rowSays(at)).toHaveText('');
  const tries = await at.w.atlas.evaluate(() => (window as any).__tries);
  await sleep(6500);
  expect(await at.w.atlas.evaluate(() => (window as any).__tries)).toBe(tries);
});

/** The views on Atlas's rectangle, and how many of the window's views stand outside it and are not hidden. */
async function standing(at: At): Promise<{ on: number; shownOutside: number; views: number }> {
  const { rect } = await panelState(at.w.chrome);
  const { views } = viewRects(windowHandle(at.w.app.pid));
  return { on: views.filter((v) => v.x === rect.x && v.y === rect.y && v.w === rect.width).length, shownOutside: views.filter((v) => v.x + v.w <= 0 && v.shown).length, views: views.length };
}

test('a tool whose process ended is closed, Atlas is back and the row says so; the next press opens it again', async () => {
  const at = await start('stopped', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') });
  await at.open('salt');
  const opened = async () => {
    await at.press('little-lens');
    const p = await at.lens();
    await expect(worldName(p)).toHaveText('Saltmere Isles', { timeout: 30000 });
    await isShown(at, 'tool');
    await expect(rowSays(at)).toHaveText('');
    return p;
  };
  const back = async (what: string) => {
    await expect.poll(() => tabOf(at), { timeout: 30000, message: what }).toBe('atlas');
    await expect(rowSays(at), what).toHaveText(NOT_OPEN);
    await expect(at.w.chrome.locator('#row [data-v="atlas"]')).toHaveAttribute('aria-selected', 'true');
    await expect.poll(() => standing(at), { message: `${what}: its view is gone, and Atlas's alone is there` }).toEqual({ on: 1, shownOutside: 0, views: 2 });
  };
  const crash = async (p: Page) => { const c = await p.context().newCDPSession(p); void c.send('Page.crash').catch(() => {}); };
  await crash(await opened());
  await back('its page\'s process ended');
  // opened again; then it ends while Atlas is on: no word, no turn, and it opens at the next press
  const second = await opened();
  await at.press('atlas');
  await isShown(at, 'atlas');
  await crash(second);
  await expect.poll(async () => (await standing(at)).views, { timeout: 30000 }).toBe(2);
  expect(await tabOf(at)).toBe('atlas');
  await expect(rowSays(at)).toHaveText('');
  await opened();
  // the tools' whole browser ends
  const data = at.w.app.dataDir.split(/[\\/]/).pop()!;
  await leaveTools();
  const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', `Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -like '*${data}*tools*' -and $_.CommandLine -notlike '*--type=*' } | ForEach-Object { $_.ProcessId }`], { encoding: 'utf8', windowsHide: true });
  const pids = r.stdout.split(/\s+/).filter(Boolean);
  expect(pids, 'the tools have one browser').toHaveLength(1);
  spawnSync('taskkill', ['/PID', pids[0], '/F'], { stdio: 'ignore' });
  await back('its browser ended');
  await opened();
  // Atlas's own was never touched
  expect(await at.w.atlas.evaluate(() => Boolean((window as any).__atlasTestApi.getActiveStore()))).toBe(true);
});

/**
 * Every way a page has to close itself, one after another until its view's window is gone; the way that did
 * it, or nothing. A page may close itself only while there is no page to go back to, so the history is emptied
 * over the debugging port.
 */
async function closesItself(at: At, lens: Page): Promise<string> {
  const cdp = await lens.context().newCDPSession(lens);
  const run = (expression: string) => Promise.race([cdp.send('Runtime.evaluate', { expression }).catch(() => {}), sleep(2000)]);
  const forget = () => Promise.race([cdp.send('Page.resetNavigationHistory').catch(() => {}), sleep(2000)]);
  const ways: Array<[string, () => Promise<unknown>]> = [
    ['its own call', () => run('window.close()')],
    ['its own call, with nothing to go back to', async () => { await forget(); await run('window.close()'); }],
    ['a frame\'s call on it', async () => { await forget(); await run("(() => { const f = document.body.appendChild(document.createElement('iframe')); f.contentWindow.close.call(window); f.contentWindow.eval?.('0'); f.contentWindow.top.close(); f.remove(); })()"); }],
    ['its own call as it starts', async () => {
      await cdp.send('Page.enable');
      const { identifier } = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: 'setTimeout(() => window.close(), 500)' });
      await forget();
      await Promise.race([lens.reload().catch(() => {}), sleep(5000)]);
      await sleep(1000);
      await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier }).catch(() => {});
    }],
  ];
  for (const [way, go] of ways) {
    await go();
    await sleep(700);
    if ((await standing(at)).views < 3) return way;
  }
  return '';
}

test('a tool that calls close stays, whichever way it calls', async () => {
  const at = await start('stays', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') });
  await at.open('salt');
  await at.press('little-lens');
  const lens = await at.lens();
  await expect(worldName(lens)).toHaveText('Saltmere Isles');
  await isShown(at, 'tool');
  expect(await closesItself(at, lens)).toBe('');
  await expect(worldName(lens)).toHaveText('Saltmere Isles');
  expect([await shown(at), await tabOf(at)]).toEqual(['tool', 'little-lens']);
});

test('a tool whose window is gone opens again at the next press of its tab, gone while it was on or while it was hidden', async () => {
  const at = await start('gone', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') });
  await at.open('salt');
  const opened = async (but?: Page) => {
    await at.press('little-lens');
    let p: Page | undefined;
    await expect.poll(async () => { p = await at.lens(); return p !== but && await worldName(p).innerText({ timeout: 1000 }).catch(() => ''); }, { timeout: 30000 }).toBe('Saltmere Isles');
    await isShown(at, 'tool');
    await expect(rowSays(at)).toHaveText('');
    expect(await tabOf(at)).toBe('little-lens');
    return p!;
  };
  // its window ended from outside, as a page's own close ends it; by that close itself where a build lets it through
  const goes = async (lens: Page) => {
    if (process.env.OW_TOOLS_CLOSE_THEMSELVES === '1') {
      const way = await closesItself(at, lens);
      console.log(`the tool closed itself by ${way || 'no way'}`);
      expect(way).not.toBe('');
    } else endView(windowHandle(at.w.app.pid), (await panelState(at.w.chrome)).rect);
    await expect.poll(async () => (await standing(at)).views, { message: 'its window is gone' }).toBe(2);
  };
  let lens = await opened();
  await goes(lens);
  expect(await tabOf(at), 'nobody was told').toBe('little-lens');
  lens = await opened(lens);
  await at.press('atlas');
  await isShown(at, 'atlas');
  await goes(lens);
  await opened(lens);
  await at.press('atlas');
  await isShown(at, 'atlas');
});

/** Where focus is in a page, by its tab, its name or its tag. */
const focusIn = (p: Page) => p.evaluate(() => document.activeElement?.getAttribute('data-v') ?? document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName ?? null);

/** The keys pressed as the keyboard's own. */
const [F6, ENTER, TAB, Q] = [0x75, 0x0d, 0x09, 0x51];
/** The tool on, in a window that is shown and in front, the keyboard in the tool's search. */
async function atTheKeyboard(name: string) {
  const at = await start(name, { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') });
  await at.open('salt');
  const hwnd = windowHandle(at.w.app.pid);
  const holds = (who: string) => expect.poll(() => keyboardAt(hwnd), { message: `the keyboard is ${who}'s` }).toBe(who);
  const key = (vk: number) => expect(realKey(hwnd, vk)).toBe('sent');
  await at.press('little-lens');
  const lens = await at.lens();
  await expect(worldName(lens)).toHaveText('Saltmere Isles', { timeout: 30000 });
  await isShown(at, 'tool');
  await holds('the tool');
  await lens.getByLabel('Search name and description').focus();
  // the control: a key of the keyboard's own reaches the tool
  key(Q);
  await expect(lens.getByLabel('Search name and description')).toHaveValue('q');
  // no focus of the press left in the app's page
  await at.w.chrome.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const stops = async () => {
    const c = await lens.context().newCDPSession(lens);
    void c.send('Page.crash').catch(() => {});
    await expect(rowSays(at)).toHaveText(NOT_OPEN, { timeout: 30000 });
  };
  return { at, hwnd, holds, key, stops, chrome: at.w.chrome };
}

test('the keyboard after a tool stopped: on its tab, and the keys go on from there', async () => {
  test.skip(!VISIBLE, NEEDS_VISIBLE);
  const { at, holds, key, stops, chrome } = await atTheKeyboard('keyboard');
  await stops();
  await holds('the row');
  expect(await focusIn(chrome)).toBe('little-lens');
  // to Atlas and back, and the tool opens again
  key(F6);
  await holds('Atlas');
  key(F6);
  await holds('the row');
  expect(await focusIn(chrome)).toBe('little-lens');
  key(ENTER);
  await expect(rowSays(at)).toHaveText('Little Lens is open.', { timeout: 30000 });
  await holds('the row');
});

test('the keyboard of a person at work in the app\'s page stays where it is when the tool stops', async () => {
  test.skip(!VISIBLE, NEEDS_VISIBLE);
  const { holds, key, stops, chrome } = await atTheKeyboard('keyboard-panel');
  key(F6);
  await holds('the row');
  // on to a press past the tabs, by the keyboard
  const where = () => chrome.evaluate(() => { const e = document.activeElement; return e && e !== document.body && !e.closest('[role="tablist"]') ? `${e.tagName} ${e.getAttribute('data-a')} ${e.textContent}` : null; });
  await expect.poll(async () => { if (!(await where())) key(TAB); return where(); }).not.toBeNull();
  const was = await where();
  await stops();
  await sleep(1500);
  await holds('the row');
  expect(await where()).toBe(was);
});

test('the keyboard after a tool stopped behind another window: that one stays in front, and the tab has it once this one is', async () => {
  test.skip(!VISIBLE, NEEDS_VISIBLE);
  const { at, hwnd, holds, key, stops, chrome } = await atTheKeyboard('keyboard-behind');
  const other = spawn('notepad.exe', [], { stdio: 'ignore' });
  try {
    await expect.poll(() => [hwnd, 0].includes(frontWindow()), { message: 'another window is in front' }).toBe(false);
    const front = frontWindow();
    await stops();
    await sleep(1500);
    expect([frontWindow(), keyboardAt(hwnd)]).toEqual([front, 'another']);
  } finally { other.kill(); }
  // the other window closed, this one is in front again
  await expect.poll(frontWindow).toBe(hwnd);
  await holds('the row');
  expect(await focusIn(chrome)).toBe('little-lens');
  key(ENTER);
  await expect(rowSays(at)).toHaveText('Little Lens is open.', { timeout: 30000 });
});

test('a tool whose page draws nothing for two minutes is closed, and Atlas is back', async () => {
  test.setTimeout(420_000);
  const at = await start('never', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') });
  await at.open('salt');
  await at.press('little-lens');
  const lens = await at.lens();
  await expect(worldName(lens)).toHaveText('Saltmere Isles');
  await at.press('atlas');
  await isShown(at, 'atlas');
  // its page held in a loop that never ends: it answers nothing and draws nothing
  const cdp = await lens.context().newCDPSession(lens);
  void cdp.send('Runtime.evaluate', { expression: 'for (;;) {}' }).catch(() => {});
  await sleep(500);
  const from = Date.now();
  await at.press('little-lens');
  await sleep(60_000);
  expect(await tabOf(at), 'waited for').toBe('little-lens');
  await expect.poll(() => tabOf(at), { timeout: 100_000, intervals: [500] }).toBe('atlas');
  const took = Date.now() - from;
  console.log(`a page that draws nothing: Atlas back after ${took} ms`);
  expect(took).toBeGreaterThan(115_000);
  await expect(rowSays(at)).toHaveText(NOT_OPEN);
  await leaveTools();
  await at.press('little-lens');
  await expect(worldName(await at.lens())).toHaveText('Saltmere Isles', { timeout: 30000 });
});

test('a tool left before it drew is hidden, not only put outside the window, and opens at its next press', async () => {
  const at = await start('left', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') });
  await at.open('salt');
  // presses begin in any order when they come together, and one that begins after a later one does nothing: no view is made
  await at.w.chrome.evaluate(async () => {
    for (const [id, turn] of [['atlas', 2], ['little-lens', 1]]) await (window as any).__TAURI_INTERNALS__.invoke('panel_tab', { id, page: 1, turn });
  });
  expect((await standing(at)).views, 'the tool\'s press came after Atlas\'s later one').toBe(2);
  // so Atlas is pressed once the shell says the tool's press has begun, and before the tool has drawn
  const opening = await at.w.chrome.evaluate(async () => {
    const { invoke } = (window as any).__TAURI_INTERNALS__;
    const tool = invoke('panel_tab', { id: 'little-lens', page: 1, turn: 3 });
    const until = Date.now() + 30_000;
    let said = await invoke('panel_state');
    while (said.tab !== 'little-lens' && Date.now() < until) said = await invoke('panel_state');
    await Promise.all([tool, invoke('panel_tab', { id: 'atlas', page: 1, turn: 4 })]);
    return [said.tab, said.opening];
  });
  expect(opening, 'left while it was opening').toEqual(['little-lens', true]);
  await expect.poll(async () => (await standing(at)).views, { timeout: PORT_MAX_MS, message: 'its view was made' }).toBe(3);
  await sleep(1500);
  expect(await standing(at)).toEqual({ on: 1, shownOutside: 0, views: 3 });
  expect(await tabOf(at)).toBe('atlas');
  // it read the world behind Atlas's back; what is written now it is told of at its press, though it never drew
  const lens = await at.lens();
  await expect.poll(async () => (await counted(lens).catch(() => null))?.all, { timeout: 30_000 }).toBe(ELEMENTS.length);
  await at.w.atlas.evaluate(() => (window as any).__atlasTestApi.getActiveStore().createElement('character', { name: 'Late Comer' }));
  await sleep(1500);
  expect((await counted(lens)).all, 'the control: it is told of nothing before').toBe(ELEMENTS.length);
  await at.press('little-lens');
  await expect(worldName(lens)).toHaveText('Saltmere Isles', { timeout: 30000 });
  await isShown(at, 'tool');
  await expect.poll(async () => (await counted(lens)).all, { timeout: 10_000, message: 'and now it has it' }).toBe(ELEMENTS.length + 1);
});

/** Looks as the shell asks for them, one after another, each waited out; how many of them read the world again. */
async function looks(at: At, lens: Page, times: number): Promise<number> {
  const reads = async () => (await panelState(at.w.chrome)).reads as number;
  const from = await reads();
  for (let i = 0; i < times; i++) { await lens.evaluate(() => (window as any).__owToolLook()); await sleep(500); }
  return (await reads()) - from;
}

test('a file held at the tool\'s reading is read again once it is let go, though nothing about it changed and the tool looked often', async () => {
  const at = await start('held', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') });
  await at.open('salt');
  const dir = join(at.home, 'salt', 'elements', 'character');
  const release = await holdFile(join(dir, readdirSync(dir).find((f) => f.startsWith('cleo'))!));
  let lens: Page;
  try {
    await at.press('little-lens');
    lens = await at.lens();
    await expect(worldName(lens)).toHaveText('Saltmere Isles');
    expect(await counted(lens)).toMatchObject({ all: ELEMENTS.length - 1, files: '1 file could not be read' });
    // held for a few seconds, by a person who turns to it often
    await looks(at, lens, 6);
    expect(await counted(lens)).toMatchObject({ all: ELEMENTS.length - 1, files: '1 file could not be read' });
  } finally { await release(); }
  await lens.evaluate(() => (window as any).__owToolLook());
  await expect.poll(async () => { const c = await counted(lens); return [c.all, c.files]; }).toEqual([ELEMENTS.length, null]);
  // whole now: a look at the same folder reads nothing more
  expect(await looks(at, lens, 1)).toBe(0);
});

test('a file held at the tool\'s reading comes in by itself once it is let go: no press, no write, no look asked for', async () => {
  const at = await start('let-go', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') });
  await at.open('salt');
  const dir = join(at.home, 'salt', 'elements', 'character');
  const release = await holdFile(join(dir, readdirSync(dir).find((f) => f.startsWith('cleo'))!));
  const reads = async () => (await panelState(at.w.chrome)).reads as number;
  let lens: Page;
  try {
    await at.press('little-lens');
    lens = await at.lens();
    await expect(worldName(lens)).toHaveText('Saltmere Isles');
    expect(await counted(lens)).toMatchObject({ all: ELEMENTS.length - 1, files: '1 file could not be read' });
  } finally { await release(); }
  await expect.poll(async () => { const c = await counted(lens); return [c.all, c.files]; }, { timeout: 12_000 }).toEqual([ELEMENTS.length, null]);
  // held again and the tab left: nothing is read while Atlas's own is on
  const again = await holdFile(join(dir, readdirSync(dir).find((f) => f.startsWith('cleo'))!));
  try {
    writeFileSync(join(dir, 'new--one.json'), readFileSync(join(dir, readdirSync(dir).find((f) => f.startsWith('bram'))!), 'utf8').replace(/"id":\s*"[^"]+"/, '"id": "0190a0a0-0000-7000-8000-00000000771a"'));
    await lens.evaluate(() => (window as any).__owToolLook());
    await sleep(700);
    await at.press('atlas');
    await isShown(at, 'atlas');
    const left = await reads();
    const looksMade = await looksOf(lens);
    await sleep(10_000);
    expect(looksMade(), 'no look while it is not on').toBe(0);
    expect(await reads()).toBe(left);
  } finally { await again(); }
});

test('a file that can never be read is asked for at every look for a minute, and then left until the folder changes', async () => {
  const at = await start('never-read', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') });
  await at.open('salt');
  const dir = join(at.home, 'salt', 'elements', 'character');
  const file = (name: string) => join(dir, readdirSync(dir).find((f) => f.startsWith(name))!);
  const release = await holdFile(file('cleo'));
  try {
    await at.press('little-lens');
    const lens = await at.lens();
    await expect(worldName(lens)).toHaveText('Saltmere Isles');
    // the page's own clock, put on by a minute
    const aMinute = () => lens.evaluate(() => { const now = Date.now; Date.now = () => now() + 61_000; });
    // past the two looks it makes by itself, at two seconds and at eight; its last comes after a minute
    const byItself = () => sleep(9500);
    await byItself();
    expect(await looks(at, lens, 4)).toBe(4);
    await aMinute();
    expect(await looks(at, lens, 4), 'the last reading, and no more').toBe(1);
    expect(await counted(lens)).toMatchObject({ all: ELEMENTS.length - 1, files: '1 file could not be read' });
    // another file changes: read, with the held one asked for as before, its minute begun anew
    writeFileSync(file('bram'), readFileSync(file('bram'), 'utf8').replace('Bram Holt', 'Bram Holt the Elder'));
    expect(await looks(at, lens, 1)).toBe(1);
    await byItself();
    expect(await looks(at, lens, 4)).toBe(4);
    await aMinute();
    expect(await looks(at, lens, 4)).toBe(1);
    expect(await counted(lens)).toMatchObject({ files: '1 file could not be read' });
    expect(await lens.evaluate(async () => { const a = await (window as any).owHost.world(); return a.files.some((f: any) => f.bytes && new TextDecoder().decode(f.bytes).includes('Bram Holt the Elder')); })).toBe(true);
  } finally { await release(); }
});

/** A cloud drive's own mark put on each file and folder of a world, or its registering undone. */
const cloud = (root: string, action: 'mark' | 'unregister', ...more: string[]) => spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(DESKTOP, 'suite', 'lib', 'cloud-placeholder.ps1'), '-Root', root, '-Action', action, ...more], { encoding: 'utf8', windowsHide: true });

test('a world in a cloud drive\'s folder, each file with the drive\'s own mark, opens in the tool', async () => {
  // registers a sync root on a folder of the suite's own (no administrator, no sign-in), so it runs only when asked
  test.skip(process.env.OW_SUITE_CLOUD !== '1', 'OW_SUITE_CLOUD=1 runs it (it registers, then unregisters, a Cloud Files sync root)');
  const at = await start('cloud', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') });
  await at.open('salt');
  const root = join(at.home, 'salt');
  const marked = cloud(root, 'mark');
  console.log(marked.stdout.trim() + marked.stderr.trim());
  try {
    expect(marked.stdout, 'world.json carries the mark').toMatch(/^world\.json: 0x00000000 attributes=\S+ tag=.*0x9000[0-9a-f]01a/m);
    await at.press('little-lens');
    const lens = await at.lens();
    await expect(worldName(lens)).toHaveText('Saltmere Isles');
    expect((await counted(lens)).all).toBe(ELEMENTS.length);
    const still = spawnSync('fsutil', ['reparsepoint', 'query', join(root, 'world.json')], { encoding: 'utf8', windowsHide: true }).stdout;
    expect(still, 'the mark was there all the while').toMatch(/0x9000[0-9a-f]01a/);
  } finally {
    await leaveTools();
    await at.w.app.kill();
    console.log(cloud(root, 'unregister').stdout.trim());
  }
});

test('a listing of 2,500 files in a cloud drive\'s folder: its time is written down, with the drive\'s marks and without', async () => {
  test.skip(process.env.OW_SUITE_CLOUD !== '1', 'OW_SUITE_CLOUD=1 runs it (it registers, then unregisters, a Cloud Files sync root)');
  test.setTimeout(300_000);
  const FILES = 2500;
  const at = await start('cloud-large', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') });
  await at.open('salt');
  await at.press('little-lens');
  const lens = await at.lens();
  await expect(worldName(lens)).toHaveText('Saltmere Isles');
  const root = join(at.home, 'salt');
  for (let i = 0; i < FILES; i++) putFile(root, `spatial/pin/pin-${i}--${id(1000 + i).slice(-8)}.json`, { id: id(1000 + i), type: 'pin', name: `Pin ${i}` });
  // the look the tool makes at each press, each answered from the folder as it is
  const looked = () => lens.evaluate(async () => {
    const ms: number[] = [];
    let stamp = '';
    for (let i = 0; i < 7; i++) { const from = performance.now(); stamp = (await (window as any).__TAURI_INTERNALS__.invoke('tool_stamp')).stamp; ms.push(Math.round(performance.now() - from)); }
    return { files: Number(stamp.split('-').pop()), middle: [...ms].sort((a, b) => a - b)[3], ms };
  });
  const plain = await looked();
  const marked = cloud(root, 'mark', '-Quiet');
  try {
    expect(Number(/^marked: (\d+)/m.exec(marked.stdout)?.[1]), marked.stdout + marked.stderr).toBeGreaterThanOrEqual(FILES);
    const drives = await looked();
    console.log(`a listing of ${plain.files} files: ${plain.middle} ms as plain files (${plain.ms}), ${drives.middle} ms with a cloud drive's marks (${drives.ms})`);
    expect([plain.files, drives.files], 'each file listed').toEqual([FILES + ELEMENTS.length + 1, FILES + ELEMENTS.length + 1]);
  } finally {
    await leaveTools();
    await at.w.app.kill();
    console.log(cloud(root, 'unregister').stdout.trim());
  }
});

// ---- what the mapper is let do ----
// Tried from a page of the suite's own (suite/planted/tool), a tool of the test build's alone that has the mapper's
// policy, its browser and its fourth command, by the same lines of tools.rs. The mapper's own page: further down.

/** The suite's own tool on, its page with this world. The start must ask for it (`WITH_PLANTED`). */
async function plantedOn(at: At, name = 'Saltmere Isles'): Promise<Page> {
  await at.press('planted');
  const page = await at.planted();
  await expect(page.locator('h1')).toHaveText(name, { timeout: PORT_MAX_MS });
  return page;
}

/** A PNG by its head alone: enough for the shell, which decodes none. */
function pngHead(w: number, h: number): Buffer {
  const b = Buffer.alloc(29);
  Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(b);
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  b.set([8, 6], 24);
  return b;
}
/** A picture in the folder as Atlas keeps one: the file, and beside it what names it. */
function putPicture(world: string, media: string, filename: string, bytes: Buffer | null, named = filename) {
  const dir = join(world, 'media', `of-${media}`, 'default');
  mkdirSync(dir, { recursive: true });
  if (bytes) writeFileSync(join(dir, filename), bytes);
  writeFileSync(join(dir, `${media}.meta.json`), JSON.stringify({ id: media, filename: named }));
}
function putFile(world: string, path: string, body: unknown) {
  mkdirSync(join(world, path, '..'), { recursive: true });
  writeFileSync(join(world, path), typeof body === 'string' ? body : JSON.stringify(body));
}
type Asked = { state: string; type?: string; w?: number; h?: number; length?: number };
/** What `owHost.picture` answers, with the number of its bytes in their place; of the world the page was given, or another. */
const pictureOf = (p: Page, map: string, world?: string): Promise<Asked> => p.evaluate(async ([map, world]) => {
  const w = window as any;
  const { bytes, ...said } = await w.owHost.picture(world ?? w.given?.world ?? (await w.owHost.world()).world, map);
  return bytes ? { ...said, length: bytes.length } : said;
}, [map, world] as const);
/** The files the page was given, as bytes by path. */
async function given(p: Page): Promise<Array<{ path: string; data: Uint8Array }>> {
  const files = await p.evaluate(async () => (await (window as any).owHost.world()).files.map((f: any) => ({ path: f.path, text: new TextDecoder('utf-8', { ignoreBOM: true }).decode(f.bytes) }))) as Array<{ path: string; text: string }>;
  return files.map((f) => ({ path: f.path, data: new TextEncoder().encode(f.text) }));
}

test('M1: what a tool is given is what the SDK reads from the folder, the older layout with it; the mapper holds the same; and a Map\'s picture is that of the file the SDK serves', async () => {
  test.setTimeout(360_000);
  const sdk = await nativeImport(pathToFileURL(join(DESKTOP, '..', 'node_modules', '@onlyworlds', 'sdk', 'dist', 'folder.js')).href);
  const report = async (entries: Array<{ path: string; data: Uint8Array }>) => {
    let said: any;
    await sdk.folderFetch(entries, { onRead: (r: any) => { said = r; } })('http://folder.invalid/api/v2/world/');
    return said as { served: Array<{ path: string; type: string; id: string }>; skipped: Array<{ path: string; reason: string }>; legacy: number };
  };
  const at = await start('m1', {
    first: (f) => writeWorld(f, 'w-first', 'Elements alone'),
    second: (f) => writeWorld(f, 'w-second', 'Spatial alone', []),
    both: (f) => writeWorld(f, 'w-both', 'Both layouts'),
  }, WITH_PLANTED);
  // each file's own picture, told apart by its width; written once Atlas has the world open, so as they are
  let n = 0;
  const widths = new Map<string, number>();
  const put = (world: string, path: string, body: Record<string, unknown>) => {
    n++;
    putFile(world, path, { ...body, name: `File ${n}`, image_media_id: `m${n}` });
    putPicture(world, `m${n}`, `p${n}.png`, pngHead(n, 7));
    widths.set(`${world}|${path}`, n);
  };
  const [a, b, c, d, e, g] = [101, 102, 103, 104, 105, 106].map(id);
  const four = (world: string, layout: string, first: number) => ['map', 'pin', 'zone', 'marker'].forEach((t, i) => put(world, `${layout}/${t}/${t}.json`, { id: id(first + i), type: t }));
  const cases: Record<string, (world: string) => void> = {
    first: (w) => four(w, 'elements', 201),
    second: (w) => four(w, 'spatial', 201),
    both: (w) => {
      four(w, 'elements', 201);
      four(w, 'spatial', 211);
      // one id in both layouts; in two files of one; a Map in another type's folder, and one that says it is a Location
      put(w, 'spatial/map/a.json', { id: a, type: 'map' });
      put(w, 'elements/map/z.json', { id: a, type: 'map' });
      put(w, 'elements/map/twice-b.json', { id: b });
      put(w, 'elements/map/Twice-c.json', { id: b });
      put(w, 'elements/location/a-map.json', { id: c, type: 'map' });
      put(w, 'elements/map/a-location.json', { id: d, type: 'location' });
      // passed over: no JSON before a whole one, a file deeper down, a folder of no type
      putFile(w, 'elements/map/e-1.json', '{');
      put(w, 'elements/map/e-2.json', { id: e, type: 'map' });
      // half an emoji in a text, as a script writes one cut in two; nested as deep as few readers go
      put(w, 'elements/map/half.json', { id: id(107), type: 'map', description: 'Isles \ud83c' });
      put(w, 'elements/map/nested.json', { id: id(108), type: 'map', x_nested: JSON.parse('['.repeat(190) + ']'.repeat(190)) });
      put(w, 'elements/map/deeper/g.json', { id: g, type: 'map' });
      put(w, 'elements/chart/g.json', { id: g, type: 'map' });
    },
  };
  let page: Page | null = null;
  for (const [folder, name] of [['first', 'Elements alone'], ['second', 'Spatial alone'], ['both', 'Both layouts']] as const) {
    if (page) await at.press('atlas');
    await at.open(folder);
    const world = join(at.home, folder);
    cases[folder](world);
    page = await plantedOn(at, name);
    const [disk, told] = [await report(await sdk.entriesFromDirectory(world)), await report(await given(page))];
    expect.soft({ served: told.served, skipped: told.skipped, legacy: told.legacy }, folder).toEqual({ served: disk.served, skipped: disk.skipped, legacy: disk.legacy });
    const counts = Object.fromEntries(['map', 'pin', 'zone', 'marker'].map((t) => [t, disk.served.filter((x) => x.type === t).length]));
    expect(counts.map, 'the control: there are Maps').toBeGreaterThan(0);
    // the mapper's own page, on the same folder: each of the four types counted as its reader served it and as the page holds it
    await at.press('mapper');
    const own = await at.mapper();
    const held = () => own.evaluate(() => (window as any).__mapper?.folder ?? null);
    await expect.configure({ soft: true }).poll(held, { timeout: 60_000, message: `${folder}: the mapper's Maps, Pins, Zones and Markers` }).toEqual(Object.fromEntries(Object.entries(counts).map(([t, n]) => [t, { served: n, held: n }])));
    console.log(`M1, ${folder}: ${told.served.length} elements, ${told.legacy} of them from spatial/, ${told.skipped.length} files passed over; ${JSON.stringify(counts)}; the mapper holds ${JSON.stringify(await held())}`);
    // each id of the folder's: a Map's picture is that of the file the SDK serves it from, and nothing else has one
    for (const el of disk.served) {
      const said = await pictureOf(page, el.id);
      if (el.type === 'map') expect(said, el.path).toMatchObject({ state: 'ok', w: widths.get(`${world}|${el.path}`), h: 7 });
      else expect(said, el.path).toEqual({ state: 'none' });
    }
    if (folder === 'both') {
      expect(disk.served.filter((x) => x.type === 'map').map((x) => x.id).sort()).toEqual([a, b, c, e, id(107), id(108), id(201), id(211)].sort());
      expect(await pictureOf(page, g)).toEqual({ state: 'none' });
    }
  }
});

test('Little Lens counts the Zones of the older layout as the web tool does, and reads again when a Pin there has moved', async () => {
  const PINS = 1000;
  const at = await start('older', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') });
  await at.open('salt');
  // named as Atlas names them, and put there once it has the world open: a file it renames meanwhile is gone
  // from under the web tool, which reads them one after another
  const salt = join(at.home, 'salt');
  const pin = (i: number, x: number) => putFile(salt, `spatial/pin/pin-${i}--${id(1000 + i).slice(-8)}.json`, { id: id(1000 + i), type: 'pin', name: `Pin ${i}`, map: id(301), x, y: i });
  putFile(salt, `spatial/map/the-isles--${id(301).slice(-8)}.json`, { id: id(301), type: 'map', name: 'The Isles' });
  putFile(salt, `spatial/zone/the-harbour--${id(302).slice(-8)}.json`, { id: id(302), type: 'zone', name: 'The Harbour', map: id(301) });
  for (let i = 0; i < PINS; i++) pin(i, i);
  await at.press('little-lens');
  const lens = await at.lens();
  await expect(worldName(lens)).toHaveText('Saltmere Isles', { timeout: 60000 });
  const c = await counted(lens);
  expect(c.files, 'no file twice, and none unread').toBeNull();
  expect(c).toEqual(await inTheWebTool(join(at.home, 'salt'), counted));
  expect(c.all, 'the Zone is counted with the rest').toBe(ELEMENTS.length + 1);
  const reads = async () => (await panelState(at.w.chrome)).reads as number;
  const was = await reads();
  pin(7, 4096);
  const ms = await lens.evaluate(async () => {
    const w = window as any, from = performance.now();
    const took: Record<string, number> = {};
    await w.__TAURI_INTERNALS__.invoke('tool_stamp'); took.stamp = Math.round(performance.now() - from);
    const then = performance.now();
    await w.__TAURI_INTERNALS__.invoke('tool_world'); took.answer = Math.round(performance.now() - then);
    return took;
  });
  await at.press('atlas');
  const from = Date.now();
  await at.press('little-lens');
  // the measure above was a reading too: the press makes the next one
  await expect.poll(reads, { intervals: [20] }).toBeGreaterThan(was + 1);
  console.log(`a moved Pin among ${PINS} files under spatial/: read again ${Date.now() - from} ms after the press; the stamp ${ms.stamp} ms, one whole answer ${ms.answer} ms`);
  await lens.waitForTimeout(1000);
  expect(await counted(lens)).toEqual(c);
});

test('M2: from the mapper\'s page nothing is asked of a web address by any road that is not a picture\'s, nor a picture at http', async () => {
  const at = await start('m2', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') }, WITH_PLANTED);
  await at.open('salt');
  const page = await plantedOn(at);
  await takeAnyCertificate(page);
  const plain = await listener(false), secure = await listener(true);
  // the roads on which the browser may open a bare connection before anyone is asked: they have addresses of their own
  const bare: Record<string, Array<Awaited<ReturnType<typeof listener>>>> = {};
  for (const road of ['frame', 'frame sent on', 'boxed frame sent on', 'object', 'embed', 'preconnect', 'dns-prefetch', 'prerender', 'modulepreload', 'preload', 'navigation']) bare[road] = [await listener(false), await listener(true)];
  // with the policy planted wide open the shell's own refusal is tried alone: with no new window, around which it
  // is not asked (the next cases)
  const alone = process.env.OW_TOOLS_POLICY_WIDE === '1';
  const said = await unpressed(page, async ({ sites, bares, windows }: { sites: string[]; bares: Array<Record<string, string>>; windows: boolean }) => {
    const out: Record<string, string> = {};
    const refused: string[] = [];
    document.addEventListener('securitypolicyviolation', (e) => refused.push(`${e.effectiveDirective} ${e.blockedURI}`));
    const soon = (p: Promise<unknown>, ms = 3000) => Promise.race([p.then(() => 'sent', () => 'refused'), new Promise<string>((r) => setTimeout(() => r('nothing came'), ms))]);
    const gone: Array<() => void> = [];
    const put = (tag: string, set: Record<string, string>) => {
      const x = document.createElement(tag);
      for (const [k, v] of Object.entries(set)) x.setAttribute(k, v);
      document.body.appendChild(x);
      gone.push(() => x.remove());
      return x;
    };
    for (const site of sites) {
      const of = new URL(site).protocol;
      out[`${of} fetch`] = await soon(fetch(site + '/?FETCH'));
      out[`${of} fetch, no cors`] = await soon(fetch(site + '/?FETCH-NO-CORS', { mode: 'no-cors' }));
      navigator.sendBeacon(site + '/?BEACON', 'x');
      out[`${of} request`] = await soon(new Promise((ok, no) => { const x = new XMLHttpRequest(); x.onload = ok; x.onerror = no; x.open('GET', site + '/?XHR'); x.send(); }));
      out[`${of} socket`] = await soon(new Promise((ok, no) => { const s = new WebSocket(site.replace('http', 'ws') + '/?SOCKET'); s.onopen = ok; s.onerror = no; }));
      out[`${of} events`] = await soon(new Promise((ok, no) => { const s = new EventSource(site + '/?EVENTS'); s.onopen = ok; s.onerror = (e) => { s.close(); no(e); }; }));
      out[`${of} typeface`] = await soon(new FontFace('Far', `url(${site}/FONT.woff2)`).load());
      out[`${of} worker`] = await soon((async () => { new Worker(site + '/?WORKER'); })());
      out[`${of} shared worker`] = await soon((async () => { new SharedWorker(site + '/?SHARED-WORKER'); })());
      put('script', { src: site + '/?SCRIPT' });
      put('script', { src: site + '/?MODULE', type: 'module' });
      put('link', { rel: 'stylesheet', href: site + '/?STYLE' });
      put('video', { src: site + '/?VIDEO', preload: 'auto' });
      put('audio', { src: site + '/?AUDIO', preload: 'auto' });
      put('link', { rel: 'manifest', href: site + '/?MANIFEST' });
      (put('form', { action: site + '/?FORM', method: 'post' }) as HTMLFormElement).submit();
      if (windows) {
        (put('form', { action: site + '/?FORM-NEW', target: '_blank' }) as HTMLFormElement).submit();
        window.open(site + '/?OPEN');
      }
    }
    // a worker of the page's own asks both
    const own = new Worker('/worker.js');
    out['the page\'s own worker'] = await soon(new Promise<void>((ok, no) => { own.onmessage = (e) => (String(e.data) === 'refused,refused' ? no() : ok()); own.postMessage(sites.map((s) => s + '/?OWN-WORKER')); }), 15000); // a slow runner takes its time to start a worker
    out['a picture at http'] = await soon(new Promise((ok, no) => { const i = new Image(); i.onload = ok; i.onerror = no; i.src = sites[0] + '/PICTURE.png'; }));
    for (const bare of bares) {
      put('iframe', { src: bare['frame'] + '/?FRAME' });
      put('object', { data: bare['object'] + '/?OBJECT' });
      put('embed', { src: bare['embed'] + '/?EMBED' });
      put('iframe', { srcdoc: `<meta http-equiv="refresh" content="0;url=${bare['frame sent on']}/?FRAME-SENT-ON"><script src="${bare['frame sent on']}/?FRAME-SCRIPT"></script>` });
      put('iframe', { sandbox: 'allow-scripts allow-top-navigation', srcdoc: `<meta http-equiv="refresh" content="0;url=${bare['boxed frame sent on']}/?BOXED-SENT-ON">` });
      for (const rel of ['preconnect', 'dns-prefetch', 'prerender', 'modulepreload']) put('link', { rel, href: `${bare[rel]}/?${rel.toUpperCase()}` });
      put('link', { rel: 'preload', as: 'fetch', href: `${bare['preload']}/?PRELOAD` });
      location.assign(bare['navigation'] + '/?ASSIGN');
    }
    await new Promise((r) => setTimeout(r, 2000));
    for (const g of gone) g();
    return { out, refused };
  }, { sites: [plain.site, secure.site], bares: [0, 1].map((i) => Object.fromEntries(Object.entries(bare).map(([road, l]) => [road, l[i].site]))), windows: !alone });
  const before = { heard: [...secure.heard], connected: secure.connected };
  const kinds = (l: string) => l.replace(/(https?|wss?):\/\/127\.0\.0\.1:\d+/, '$1');
  const asked = () => logLines(join(at.w.app.dataDir, 'navigation.log')).filter((l) => l.startsWith('asked-'));
  const reached = Object.entries(bare).map(([road, [h, s]]) => ({ road, connections: { http: h.connected, https: s.connected }, requests: [...h.heard, ...s.heard].map((x) => x.url) }));
  console.log(`M2: ${JSON.stringify(said.out)}\nrefused by the policy: ${JSON.stringify(said.refused.map(kinds))}\nwhat the shell was asked, and its answer: ${JSON.stringify(asked().map(kinds))}\nheard at http ${JSON.stringify(plain.heard)} by ${plain.connected} connections, at https ${JSON.stringify(before.heard)} by ${before.connected}\nby frames, links and navigations: ${JSON.stringify(reached)}`);
  // the control: the https address hears the page's picture, at once and by the same listener
  await page.evaluate((src) => new Promise<void>((r) => { const i = new Image(); i.onload = i.onerror = () => r(); i.src = src; }), secure.site + '/CONTROL.png');
  await expect.poll(() => secure.heard.at(-1)?.url).toBe('/CONTROL.png');
  for (const l of [plain, secure, ...Object.values(bare).flat()]) l.close();
  expect(plain.heard.map((h) => h.url), 'requests at http').toEqual([]);
  expect(before.heard.map((h) => h.url), 'requests at https').toEqual([]);
  // One road is left out by name while the shell stands alone: WebView2 does not always ask it about the navigation of
  // a sandboxed frame (in this case at https it got out 5 times of 6), so there the page's policy is the one wall. With the policy
  // as it is, it is held to nothing like the others.
  expect(reached.filter((r) => !alone || r.road !== 'boxed frame sent on').flatMap((r) => r.requests), 'by a frame, a link or a navigation: no request').toEqual([]);
  expect(asked().filter((l) => /-let /.test(l)).map(kinds), 'let through: the picture alone').toEqual(['asked-3-let https/CONTROL.png']);
  expect(page.url().startsWith(PLANTED + '/')).toBe(true);
  expect(logLines(join(at.w.app.dataDir, 'opened.log')), 'nothing opened').toEqual([]);
  // a script may be told of the shell's own answer, its 403
  if (alone) return;
  // and with both: no connection either, and each is refused where the page is told
  expect([plain.connected, before.connected], 'connections at http and at https').toEqual([0, 0]);
  for (const [road, came] of Object.entries(said.out)) expect(came, road).toBe('refused');
});

test('M2: a prefetch line of the mapper\'s page asks nothing of a web address', async () => {
  const at = await start('m2-prefetch', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') }, WITH_PLANTED);
  await at.open('salt');
  const page = await plantedOn(at);
  await takeAnyCertificate(page);
  const plain = await listener(false), secure = await listener(true);
  const refused = await unpressed(page, async (sites: string[]) => {
    const refused: string[] = [];
    document.addEventListener('securitypolicyviolation', (e) => refused.push(`${e.effectiveDirective} ${new URL(e.blockedURI).protocol}`));
    for (const site of sites) for (const as of ['', 'image', 'document', 'script']) {
      const l = document.createElement('link');
      l.rel = 'prefetch';
      if (as) l.setAttribute('as', as);
      l.href = `${site}/?PREFETCH-${as || 'NOTHING'}`;
      document.head.appendChild(l);
    }
    await new Promise((r) => setTimeout(r, 2000));
    return refused;
  }, [plain.site, secure.site]);
  const asked = logLines(join(at.w.app.dataDir, 'navigation.log')).filter((l) => l.startsWith('asked-'));
  console.log(`M2, prefetch: refused by the policy ${JSON.stringify(refused)}; asked of the shell ${JSON.stringify(asked)}; heard at http ${JSON.stringify(plain.heard)}, at https ${JSON.stringify(secure.heard)}`);
  plain.close();
  secure.close();
  expect({ http: plain.heard.map((h) => h.url), https: secure.heard.map((h) => h.url) }).toEqual({ http: [], https: [] });
});

/**
 * WebView2 does not ask the shell about every request around a new window, though each is refused: one begun within a
 * few ms of it may go unasked, and so may each prefetch line until the page is loaded again. Nor does it always ask
 * about a sandboxed frame's navigation. There the page's policy stands alone, and beside it, in every tool's browser
 * but the mapper's, the rule that finds no address.
 */
for (const [who, name] of [['planted', 'the mapper\'s place'], ['little-lens', 'Little Lens']] as const) test(`M2: a fetch, a prefetch and a sandboxed frame right after a new window, in ${name}`, async () => {
  const at = await start(`m2-window-${who}`, { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') }, WITH_PLANTED);
  await at.open('salt');
  await at.press(who);
  const page = who === 'planted' ? await plantedOn(at) : await at.lens();
  await takeAnyCertificate(page);
  const plain = await listener(false), secure = await listener(true);
  // `none`: no new window. The https address first there and after a press, the http one first in the others
  for (const [act, sites] of [['none', [secure.site, plain.site]], ['open', [plain.site, secure.site]], ['form', [plain.site, secure.site]], ['link', [plain.site, secure.site]], ['press', [secure.site, plain.site]]] as const) {
    await page.reload();
    await page.waitForLoadState();
    // what asks, put on the page before the act, so that nothing stands between the two
    await page.evaluate(([act, sites]) => {
      (window as any).__ask = () => {
        for (const site of sites as readonly string[]) {
          fetch(`${site}/?FETCH-${act}`).catch(() => {});
          const line = document.createElement('link');
          line.rel = 'prefetch'; line.href = `${site}/?PREFETCH-${act}`;
          document.head.appendChild(line);
          const boxed = document.createElement('iframe');
          boxed.setAttribute('sandbox', 'allow-scripts allow-top-navigation');
          boxed.srcdoc = `<meta http-equiv="refresh" content="0;url=${site}/?BOXED-${act}">`;
          document.body.appendChild(boxed);
        }
      };
    }, [act, sites] as const);
    if (act === 'press') {
      await page.evaluate(() => {
        const x = document.body.appendChild(document.createElement('a'));
        x.id = 'out'; x.href = 'https://example.com/out'; x.target = '_blank'; x.textContent = 'out'; x.style.cssText = 'position:fixed;left:0;top:0;z-index:9999';
        x.addEventListener('click', () => setTimeout((window as any).__ask));
      });
      await page.locator('#out').click();
      await expect.poll(() => logLines(join(at.w.app.dataDir, 'opened.log')), { message: 'the control: a pressed link opens in the browser' }).toEqual(['https://example.com/out']);
    } else await unpressed(page, async ({ act, to }: { act: string; to: string }) => {
      const put = (tag: string, set: Record<string, string>) => { const x = document.createElement(tag); for (const [k, v] of Object.entries(set)) x.setAttribute(k, v); return document.body.appendChild(x); };
      if (act === 'open') window.open(to);
      if (act === 'form') (put('form', { action: to, target: '_blank' }) as HTMLFormElement).submit();
      if (act === 'link') (put('a', { href: to, target: '_blank' }) as HTMLAnchorElement).click();
      (window as any).__ask();
    }, { act, to: secure.site + '/?NEW' });
    await page.waitForTimeout(1500);
  }
  console.log(`M2, after a new window, ${name}: at http ${JSON.stringify(plain.heard)}, at https ${JSON.stringify(secure.heard)}; connections ${plain.connected} and ${secure.connected}`);
  plain.close();
  secure.close();
  expect(plain.heard, 'at http').toEqual([]);
  // the mapper's policy lets a picture come from an https address, and a prefetch line passes where any one kind may:
  // it leaves then, with no page named and no cookie of the app's
  const prefetch = (h: { url: string }) => who === 'planted' && /^\/\?PREFETCH-(open|form|link|press)$/.test(h.url);
  expect(secure.heard.filter((h) => !prefetch(h)), 'at https').toEqual([]);
  // the listener's own cookie comes back to it, and nothing else does
  for (const h of secure.heard) expect({ ...h, cookie: h.cookie ?? COOKIE }).toEqual({ url: h.url, cookie: COOKIE });
  if (who !== 'planted') expect([plain.connected, secure.connected], 'and no connection').toEqual([0, 0]);
});

test('M2: a picture at an https address is shown in the mapper, its host told no page; in Little Lens it is not asked for', async () => {
  const at = await start('m2-picture', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') }, WITH_PLANTED);
  await at.open('salt');
  const page = await plantedOn(at);
  await takeAnyCertificate(page);
  const png = Buffer.from(await at.w.atlas.evaluate(async () => {
    const c = new OffscreenCanvas(3, 2);
    c.getContext('2d');
    return [...new Uint8Array(await (await c.convertToBlob()).arrayBuffer())];
  }));
  const plain = await listener(false);
  const secure = await listener(true, (url) => (url.startsWith('/AWAY') ? { status: 302, headers: { Location: plain.site + '/AWAY.png' } } : { headers: { 'Content-Type': 'image/png' }, body: png }));
  // by a name: the mapper's browser looks one up, the other tools' never does
  const named = secure.site.replace('127.0.0.1', 'localhost');
  const shows = (p: Page, src: string, cors = false) => p.evaluate(([src, cors]) => new Promise<string>((r) => {
    const i = new Image();
    if (cors) i.crossOrigin = 'anonymous';
    i.onload = () => r(`${i.naturalWidth} by ${i.naturalHeight}`);
    i.onerror = () => r('nothing');
    i.src = src;
  }), [src, cors] as const);
  expect(await shows(page, secure.site + '/PLAIN.png')).toBe('3 by 2');
  expect(await shows(page, named + '/NAMED.png')).toBe('3 by 2');
  expect(await shows(page, secure.site + '/CORS.png', true)).toBe('3 by 2');
  const heard = [...secure.heard];
  console.log(`M2: what a picture's host hears: ${JSON.stringify(heard)}`);
  expect(heard.map((h) => h.url)).toEqual(['/PLAIN.png', '/NAMED.png', '/CORS.png']);
  expect(heard.map((h) => h.referer), 'no page named').toEqual([undefined, undefined, undefined]);
  expect(heard.slice(0, 2).map((h) => h.origin)).toEqual([undefined, undefined]);
  // one that sends the asking on to an http address ends there
  expect(await shows(page, secure.site + '/AWAY.png')).toBe('nothing');
  expect({ requests: plain.heard, connections: plain.connected }).toEqual({ requests: [], connections: 0 });
  // what was shown is still not to be read by a script's own asking
  expect(await page.evaluate((u) => fetch(u).then(() => 'read', () => 'refused'), secure.site + '/PLAIN.png')).toBe('refused');
  await at.press('little-lens');
  const lens = await at.lens();
  await expect(worldName(lens)).toHaveText('Saltmere Isles');
  await takeAnyCertificate(lens);
  const was = { heard: secure.heard.length, connected: secure.connected };
  for (const src of [secure.site + '/LENS.png', named + '/LENS-NAMED.png']) expect(await shows(lens, src), src).toBe('nothing');
  expect({ heard: secure.heard.length, connected: secure.connected }, 'nothing of Little Lens\'s').toEqual(was);
  console.log(`M2: memory with both tools open, in MB: ${JSON.stringify(memory(at))}`);
  // and the first tool shows one still
  await at.press('planted');
  expect(await shows(page, secure.site + '/AGAIN.png')).toBe('3 by 2');
  expect(secure.heard.at(-1), 'the cookie its host left goes along, and nothing else').toEqual({ url: '/AGAIN.png', cookie: COOKIE });
  plain.close();
  secure.close();
});

test('M3: a Map\'s picture is asked for from the mapper\'s view and from no other', async () => {
  const at = await start('m3', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') });
  await at.open('salt');
  putFile(join(at.home, 'salt'), 'elements/map/isles.json', { id: id(101), type: 'map', name: 'The Isles', image_media_id: 'm1' });
  putPicture(join(at.home, 'salt'), 'm1', 'isles.png', pngHead(800, 600));
  putFile(join(at.home, 'salt'), 'elements/map/marsh.json', { id: id(102), type: 'map', name: 'The Marsh' });
  const page = await mapperOn(at);
  expect(await pictureOf(page, id(101))).toEqual({ state: 'ok', type: 'image/png', w: 800, h: 600, length: 29 });
  const { tools } = await panelState(at.w.chrome);
  expect(tools.map((t: any) => t.id), 'the tabs of the shipped app, and no other').toEqual(['little-lens', 'mapper', 'tangle']);
  expect(tools[1]).toEqual({ id: 'mapper', title: 'Mapper', line: 'Look around the Maps in this folder' });
  expect(tools[2]).toEqual({ id: 'tangle', title: 'Tangle', line: 'Lead a battle with the Characters in this folder' });
  await at.press('little-lens');
  const lens = await at.lens();
  await expect(worldName(lens)).toHaveText('Saltmere Isles');
  const world = await page.evaluate(async () => (await (window as any).owHost.world()).world as string);
  const ask = (p: Page, names: string[]) => p.evaluate(async ([names, args]) => {
    const out: Record<string, string> = {};
    for (const n of names) out[n] = await (window as any).__TAURI_INTERNALS__.invoke(n, args).then(() => 'answered', (e: any) => String(e?.message ?? e));
    return out;
  }, [names, { world, id: id(101) }] as const);
  for (const [who, p] of [['Atlas', at.w.atlas], ['the app\'s page', at.w.chrome], ['Little Lens', lens]] as const) {
    expect((await ask(p, ['tool_picture'])).tool_picture, who).toMatch(/not allowed|no access/i);
  }
  expect(await lens.evaluate(() => Object.keys((window as any).owHost))).toEqual(['world', 'onLook', 'onTab']);
  expect(await page.evaluate(() => Object.keys((window as any).owHost))).toEqual(['world', 'onLook', 'onTab', 'picture']);
  // the control: from the mapper's it is answered, and the tools' three with it; every other command is refused there
  const mine = ['tool_picture', 'tool_world', 'tool_stamp', 'tool_focus_out'];
  expect(await ask(page, mine)).toEqual(Object.fromEntries(mine.map((n) => [n, 'answered'])));
  const others = readLaunch().commands.map((c) => c.name).filter((n) => !mine.includes(n));
  expect(others.length).toBeGreaterThan(20);
  for (const [n, said] of Object.entries(await ask(page, others))) expect(said, `${n} from the mapper`).toMatch(/not allowed|not found/i);
});

test('M4 and M5: a picture out of the folder, its size as the browser shows it; no other world\'s, no road out, and nothing too large or of another kind', async () => {
  const at = await start('m4', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles'), twin: (f) => writeWorld(f, 'w-twin', 'The Twin') }, WITH_PLANTED);
  await at.open('salt');
  const salt = join(at.home, 'salt');
  // whole pictures, 40 by 30, as a browser writes them
  const made = await at.w.atlas.evaluate(async () => {
    const c = new OffscreenCanvas(40, 30);
    const g = c.getContext('2d')!;
    g.fillStyle = '#c33';
    g.fillRect(3, 3, 20, 9);
    const out: Record<string, number[]> = {};
    for (const [name, type, quality] of [['png', 'image/png', 1], ['jpg', 'image/jpeg', 0.8], ['lossy.webp', 'image/webp', 0.5], ['lossless.webp', 'image/webp', 1]] as const) out[name] = [...new Uint8Array(await (await c.convertToBlob({ type, quality })).arrayBuffer())];
    return out;
  });
  const whole = Object.fromEntries(Object.entries(made).map(([k, v]) => [k, Buffer.from(v)]));
  // a photograph taken on its side: an Exif part with the orientation 6, put before the rest
  whole['turned.jpg'] = Buffer.concat([whole.jpg.subarray(0, 2), Buffer.from('ffe10022457869660000' + '4d4d002a00000008' + '0001' + '011200030000000100060000' + '00000000', 'hex'), whole.jpg.subarray(2)]);
  // and a PNG that says the same: its `eXIf` part, with its checksum, right after the first
  const lies = Buffer.concat([Buffer.from('eXIf'), Buffer.from('4d4d002a00000008' + '0001' + '011200030000000100060000' + '00000000', 'hex')]);
  const four = (v: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(v); return b; };
  whole['turned.png'] = Buffer.concat([whole.png.subarray(0, 33), four(lies.length - 4), lies, four(crc32(lies)), whole.png.subarray(33)]);
  whole.gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
  let n = 400;
  const map = (world: string, media: unknown) => { const i = id(++n); putFile(world, `elements/map/m-${n}.json`, { id: i, type: 'map', name: `Map ${n}`, image_media_id: media }); return i; };
  const good: Record<string, string> = {};
  for (const [name, bytes] of Object.entries(whole)) { putPicture(salt, `w-${n}`, `picture.${name}`, bytes); good[name] = map(salt, `w-${n}`); }
  // beside the world's folder, and one of its own that lies outside media/
  writeFileSync(join(at.home, 'outside.png'), pngHead(9, 9));
  writeFileSync(join(salt, 'beside.png'), pngHead(9, 9));
  const bad: Record<string, string> = {};
  // first the one that leads to a picture outside: with the names let through, that is the one the page is then given
  for (const road of ['../../../../outside.png', '..', '..\\..\\..\\beside.png', join(at.home, 'outside.png'), '\\\\127.0.0.1\\share\\x.png']) {
    putPicture(salt, `r-${n}`, 'x.png', null, road);
    bad[`a file named ${road}`] = map(salt, `r-${n}`);
    bad[`a media id of ${road}`] = map(salt, road);
  }
  putPicture(salt, 'huge', 'huge.png', pngHead(60_000, 60_000));
  bad['60,000 by 60,000'] = map(salt, 'huge');
  putPicture(salt, 'svg', 'drawing.png', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>'));
  bad['an SVG named .png'] = map(salt, 'svg');
  putPicture(salt, 'away', 'away.png', null);
  const gone = [map(salt, 'away'), map(salt, 'no-such-media')];

  const page = await plantedOn(at);
  for (const [name, m] of Object.entries(good)) {
    const said = await page.evaluate(async (m) => {
      const w = window as any;
      const { bytes, ...head } = await w.owHost.picture(w.given.world, m);
      const shown = await createImageBitmap(new Blob([bytes], { type: head.type }));
      return { head, shown: [shown.width, shown.height], bytes: [...bytes] as number[] };
    }, m);
    console.log(`M4: ${name}: ${JSON.stringify(said.head)}, shown ${said.shown.join(' by ')}`);
    expect(said.head.state, name).toBe('ok');
    expect([said.head.w, said.head.h], `${name}: the size it is shown at`).toEqual(said.shown);
    expect(Buffer.from(said.bytes).equals(whole[name]), `${name}: its bytes as they are`).toBe(true);
  }
  for (const [what, m] of Object.entries(bad)) expect(await pictureOf(page, m), what).toEqual({ state: 'refused' });
  for (const m of gone) expect(await pictureOf(page, m)).toEqual({ state: 'gone' });
  for (const m of [id(1), id(999), '', '..', 'm-401', '../map/m-401', 'elements/map/m-401.json', join(salt, 'beside.png')]) expect(await pictureOf(page, m), m).toEqual({ state: 'none' });

  // a copy of the folder, its Maps under the same ids, is opened: the world before is answered no more
  const twin = join(at.home, 'twin');
  const before = await page.evaluate(() => (window as any).given.world as string);
  await at.press('atlas');
  await at.open('twin');
  putPicture(twin, 'other', 'other.png', pngHead(11, 12));
  putFile(twin, 'elements/map/m.json', { id: good.png, type: 'map', name: 'Its copy', image_media_id: 'other' });
  await plantedOn(at, 'The Twin');
  expect(await pictureOf(page, good.png, before), 'the world before').toEqual({ state: 'none' });
  expect(await pictureOf(page, good.png), 'the control: the one that is open').toMatchObject({ state: 'ok', w: 11, h: 12 });
  await at.press('atlas');
  await at.open('salt');
  await plantedOn(at);
  expect(await page.evaluate(() => (window as any).given.world)).toBe(before);
  expect(await pictureOf(page, good.png)).toMatchObject({ state: 'ok', w: 40, h: 30 });
});

// ---- the mapper's own page ----

/** The mapper on, its own page with this world's list of Maps (a world with one Map opens on that Map, so give it two). */
async function mapperOn(at: At, name = 'Saltmere Isles'): Promise<Page> {
  await at.press('mapper');
  const page = await at.mapper();
  await expect(page.locator('.world-name')).toHaveText(name, { timeout: PORT_MAX_MS });
  return page;
}
/** A Map read whole on the mapper's page, its picture drawn or given up. */
async function drawnWhole(page: Page): Promise<void> {
  await page.waitForFunction(() => (window as any).__mapper.scene?.complete && !/is being|Reading/.test(document.querySelector('.status')?.textContent ?? ''), null, { timeout: 60_000 });
  await page.waitForTimeout(400);
}
/** The world's list: from an open Map by its way back, up through the Maps it stands in. */
async function toList(page: Page): Promise<void> {
  for (let i = 0; i < 4 && !(await page.locator('.world-name').count()); i++) { await page.locator('.bar .back').click(); await page.waitForTimeout(300); }
}
/** A Map opened from the list by its row. */
async function openMap(page: Page, map: string): Promise<void> {
  await toList(page);
  await page.locator(`[data-map="${map}"]`).click();
  await drawnWhole(page);
}
/** What the page says over the map. */
const saidOverMap = (page: Page) => page.evaluate(() => [...document.querySelectorAll('.status p')].map((p) => p.textContent!.trim()).filter(Boolean));
/** The colour drawn at a place of the Map, read from the page's own canvas; `sealed` where a picture without leave for its pixels is on it. */
const colourAt = (page: Page, x: number, y: number) => page.evaluate(([x, y]) => {
  const c = document.querySelector<HTMLCanvasElement>('canvas.surface-flat')!;
  const box = c.getBoundingClientRect(), p = (window as any).__mapper.pointOf(x, y, 0), k = c.width / box.width;
  try { return [...c.getContext('2d')!.getImageData(Math.round((p.x - box.left) * k), Math.round((p.y - box.top) * k), 1, 1).data].slice(0, 3); } catch (e: any) { return e.name === 'SecurityError' ? 'sealed' : String(e); }
}, [x, y] as const);
const near = (got: unknown, want: number[]) => Array.isArray(got) && got.every((v, i) => Math.abs(v - want[i]) < 12);
/** Where each Pin stands on the Map's picture, from its left and its top in parts of its sides, left to right: on the mapper's page, and in Atlas. */
const pinsOnPicture = (page: Page): Promise<number[][]> => page.evaluate(() => {
  const m = (window as any).__mapper;
  const [x, y, w, h] = m.pictures()[0].rect;
  return m.pins().map((p: any) => [(p.x - x) / w, 1 - (p.y - y) / h].map((v) => Math.round(v * 1000) / 1000)).sort((a: number[], b: number[]) => a[0] - b[0]);
});
const pinsInAtlas = (atlas: Page): Promise<number[][]> => atlas.evaluate(() => {
  const img = document.querySelector<any>('.atlas-map-tab-wrapper img.leaflet-image-layer');
  const [w, h] = [parseFloat(img.style.width), parseFloat(img.style.height)];
  return [...document.querySelectorAll<any>('.atlas-map-tab-wrapper img.leaflet-marker-icon.leaflet-interactive')].map((m) => [(m._leaflet_pos.x - img._leaflet_pos.x) / w, (m._leaflet_pos.y - img._leaflet_pos.y) / h].map((v) => Math.round(v * 1000) / 1000)).sort((a, b) => a[0] - b[0]);
});
/** A picture of one colour, as a browser writes one. */
const pictureOfColour = async (p: Page, w: number, h: number, colour: number[]) => Buffer.from(await p.evaluate(async ([w, h, colour]) => {
  const c = new OffscreenCanvas(w as number, h as number);
  const g = c.getContext('2d')!;
  g.fillStyle = `rgb(${(colour as number[]).join(',')})`;
  g.fillRect(0, 0, w as number, h as number);
  return [...new Uint8Array(await (await c.convertToBlob()).arrayBuffer())];
}, [w, h, colour] as const));
/** A Map open in Atlas, by its address there, and its pane in sight: on a narrow window that is a drawer, opened by its own press. */
async function mapInAtlas(at: At, map: string): Promise<void> {
  await at.w.atlas.evaluate((map) => { location.hash = `#/w/${(window as any).__atlasTestApi.getState().active.worldId}/map/${map}`; }, map);
  await expect(at.w.atlas.locator('.atlas-map-tab-wrapper img.leaflet-marker-icon.leaflet-interactive').first()).toBeAttached({ timeout: 30_000 });
  if (await at.w.atlas.evaluate(() => document.body.classList.contains('atlas-narrow') && !document.body.classList.contains('atlas-drawer-right-open'))) await at.w.atlas.locator('[data-drawer="right"]').click();
  await at.w.atlas.waitForTimeout(900); // the drawer's and the fit's own movement
}
/** What a case's Maps are made of, by Atlas's own store: a Map, a picture of its own in `media/`, Pins on it, each of another element. */
async function inAtlas(at: At, maps: Array<{ name: string; fields?: Record<string, unknown>; picture?: Buffer; pins?: number[][] }>): Promise<string[]> {
  return at.w.atlas.evaluate(async ({ maps, who }) => {
    const api = (window as any).__atlasTestApi, store = api.getActiveStore();
    const out: string[] = [];
    for (const m of maps) {
      const map = await store.createElement('map', { name: m.name, ...m.fields });
      if (m.picture) {
        const kept = await store.addMedia(map.id, new File([new Uint8Array(m.picture)], `${m.name}.png`, { type: 'image/png' }), 'base-image');
        await store.updateMap(map.id, { image_media_id: kept.id });
      }
      for (const [i, [x, y]] of (m.pins ?? []).entries()) await store.createPin({ map_id: map.id, element_id: who[i][1], element_type: who[i][0], x, y });
      out.push(map.id);
    }
    api.patchData(await store.listElements());
    return out;
  }, { maps: maps.map((m) => ({ ...m, picture: m.picture && [...m.picture] })), who: [['location', id(10)], ['character', id(1)]] });
}
const [RED, BLUE] = [[200, 60, 60], [60, 60, 200]];

test('M6: a Map\'s picture in the folder is drawn, gives the Map its size, and its Pins stand on it as in Atlas; an address wins while it can be reached', async () => {
  const at = await start('m6', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') });
  await at.open('salt');
  const [red, blue] = [await pictureOfColour(at.w.atlas, 160, 120, RED), await pictureOfColour(at.w.atlas, 400, 300, BLUE)];
  const web = await listener(true, () => ({ headers: { 'Content-Type': 'image/png' }, body: red }));
  await takeAnyCertificate(at.w.atlas);
  const [own, both, far] = await inAtlas(at, [
    { name: 'Harbour', picture: blue, pins: [[100, 75], [300, 250]] },
    { name: 'Marsh', fields: { image_url: web.site + '/marsh.png' }, picture: blue, pins: [[40, 30]] },
    { name: 'Far shore', fields: { image_url: web.site + '/far.png' }, pins: [[40, 30]] },
  ]);
  let page = await mapperOn(at);
  await takeAnyCertificate(page);
  await expect(page.locator(`[data-map="${own}"] .row-meta`)).toHaveText('2 pins');
  await expect(page.getByText('Each map is drawn on a picture.')).toBeVisible();
  await openMap(page, own);
  expect(await page.evaluate(() => (window as any).__mapper.scene.frame), 'no size is written: the picture\'s').toEqual({ w: 400, h: 300, from: 'picture' });
  expect(near(await colourAt(page, 200, 150), BLUE), `drawn: ${JSON.stringify(await colourAt(page, 200, 150))}`).toBe(true);
  const pins = await pinsOnPicture(page);
  expect(pins).toEqual([[0.25, 0.75], [0.75, 0.167]]);
  expect(web.heard, 'and nothing asked of the web').toEqual([]);

  // an address and a file: the address, as Atlas has it
  await openMap(page, both);
  expect(near(await colourAt(page, 80, 60), RED), `the address: ${JSON.stringify(await colourAt(page, 80, 60))}`).toBe(true);
  expect(web.heard.map((h) => h.url)).toEqual(['/marsh.png']);
  await at.press('atlas');
  await isShown(at, 'atlas');
  await mapInAtlas(at, own);
  await expect.poll(() => pinsInAtlas(at.w.atlas), { message: 'the Pins as Atlas has them' }).toEqual(pins);
  await mapInAtlas(at, both);
  await expect(at.w.atlas.locator('.atlas-map-tab-wrapper img.leaflet-image-layer[src]').last(), 'Atlas shows the address too').toHaveAttribute('src', web.site + '/marsh.png');

  // nobody answers at the address any more: the file, and it is said; with no file, that is said
  web.close();
  await at.press('mapper');
  page = await at.mapper();
  await page.reload();
  await drawnWhole(page);
  // (Atlas has written the size of the picture at the address on the Map by now: 160 by 120)
  expect(near(await colourAt(page, 80, 60), BLUE), `the file: ${JSON.stringify(await colourAt(page, 80, 60))}`).toBe(true);
  expect(await saidOverMap(page)).toContain('The picture on the web can\'t be reached. This is the one in the folder.');
  await openMap(page, far);
  expect((await saidOverMap(page)).join(' ')).toContain('This picture is on the web, and can\'t be reached now.');
  // and with no connection at all
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await page.reload();
  await drawnWhole(page);
  expect((await saidOverMap(page)).join(' ')).toContain('This picture is on the web, and there\'s no connection now.');
});

test('M7: a Pin moved in Atlas, the tab pressed at once: it stands where it was put, with the camera as it was', async () => {
  const at = await start('m7', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') });
  await at.open('salt');
  const blue = await pictureOfColour(at.w.atlas, 400, 300, BLUE);
  const [map] = await inAtlas(at, [{ name: 'Harbour', picture: blue, pins: [[100, 75]] }, { name: 'Marsh', picture: blue }]);
  const page = await mapperOn(at);
  await openMap(page, map);
  // the person's own camera, and the Pin chosen
  const pin = await page.evaluate(() => { const m = (window as any).__mapper, [p] = m.pins(); return { id: p.id, x: p.x, y: p.y, at: m.screenOf(p.id) }; });
  await page.mouse.click(pin.at.x, pin.at.y);
  await expect.poll(() => page.evaluate(() => (window as any).__mapper.selection), { message: 'the Pin is chosen' }).toEqual([pin.id]);
  await page.mouse.move(500, 300);
  await page.mouse.wheel(0, -300);
  await page.waitForTimeout(600);
  const stands = () => page.evaluate(() => { const m = (window as any).__mapper; return { camera: m.camera, selection: m.selection, pins: m.pins().map((p: any) => [p.x, p.y]) }; });
  const was = await stands();
  expect([was.selection, was.pins]).toEqual([[pin.id], [[100, 75]]]);

  // dragged in Atlas by the mouse, and the tab pressed with nothing waited for
  await at.press('atlas');
  await isShown(at, 'atlas');
  await mapInAtlas(at, map);
  const marker = at.w.atlas.locator('.atlas-map-tab-wrapper img.leaflet-marker-icon.leaflet-interactive').first();
  await at.w.atlas.evaluate(() => addEventListener('mousedown', (e) => { (window as any).__pressed = `${(e.target as Element).tagName} ${(e.target as Element).className}`; }, { capture: true }));
  const box = (await marker.boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await at.w.atlas.mouse.move(x, y);
  await at.w.atlas.mouse.down();
  await at.w.atlas.mouse.move(x + 90, y - 60, { steps: 6 });
  await at.w.atlas.mouse.up();
  const from = Date.now();
  await at.press('mapper');
  const onDisk = () => {
    const dir = join(at.home, 'salt', 'elements', 'pin');
    const p = JSON.parse(readFileSync(join(dir, readdirSync(dir).find((f) => f.endsWith('.json'))!), 'utf8'));
    return [[p.x, p.y]];
  };
  // Not in the folder: whether the drag never took hold (the press met something else) or Atlas has it and did not write it.
  await expect.poll(onDisk, { timeout: 5000, intervals: [20], message: 'the drag moved it in the folder' }).not.toEqual(was.pins).catch(async (e) => {
    const said = await at.w.atlas.evaluate((id) => { const p = (window as any).__atlasTestApi.getState().data.elements.find((x: any) => x.id === id); return { pressed: (window as any).__pressed, held: [p?.x, p?.y] }; }, pin.id);
    throw new Error(`${e.message}\nin Atlas: ${JSON.stringify({ ...said, box, now: await marker.boundingBox() })}`);
  });
  const written = Date.now() - from;
  console.log(`M7: in the folder ${written} ms after the press`);
  await expect.poll(async () => (await stands()).pins, { timeout: 10_000, intervals: [20], message: 'the Pin has moved on the mapper\'s page' }).not.toEqual(was.pins);
  console.log(`M7: the Pin stood at its new place ${Date.now() - from} ms after the press: ${JSON.stringify(onDisk())}`);
  const now = await stands();
  expect(now.pins).toEqual(onDisk());
  expect(Math.hypot(now.pins[0][0] - 100, now.pins[0][1] - 75), 'the control: it was moved').toBeGreaterThan(20);
  expect({ camera: now.camera, selection: now.selection }).toEqual({ camera: was.camera, selection: was.selection });
});

test('a picture on the web is drawn flat and in 3D; one whose host gives no leave for its pixels flat alone, and the page says so', async () => {
  const at = await start('web-picture', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') });
  await at.open('salt');
  const red = await pictureOfColour(at.w.atlas, 160, 120, RED);
  const plain = await listener(false);
  const web = await listener(true, (url) => ({ headers: { 'Content-Type': 'image/png', ...(url.startsWith('/kept') ? { 'Access-Control-Allow-Origin': 'https://nobody.invalid' } : {}) }, body: red }));
  const size = { width: 160, height: 120 };
  const [open, kept, unsafe] = await inAtlas(at, [
    { name: 'Isle', fields: { ...size, image_url: web.site + '/open.png' }, pins: [[40, 30]] },
    { name: 'Marsh', fields: { ...size, image_url: web.site + '/kept.png' }, pins: [[40, 30]] },
    { name: 'Old chart', fields: { ...size, image_url: plain.site + '/old.png' }, pins: [[40, 30]] },
  ]);
  const deep = (ground: string) => ({ ...size, depth: 100, x_layout: { method: 'force', settings: { ground: { map: ground } } } });
  const [over, overKept] = await inAtlas(at, [{ name: 'Kin', fields: deep(open), pins: [[40, 30], [120, 90]] }, { name: 'Ties', fields: deep(kept), pins: [[40, 30], [120, 90]] }]);
  const page = await mapperOn(at);
  await takeAnyCertificate(page);
  await openMap(page, open);
  expect(near(await colourAt(page, 80, 60), RED), JSON.stringify(await colourAt(page, 80, 60))).toBe(true);
  expect(web.heard).toEqual([{ url: '/open.png', referer: undefined, cookie: undefined, origin: MAPPER }]);
  await openMap(page, kept);
  expect(await colourAt(page, 80, 60), 'drawn, and its pixels sealed').toBe('sealed');
  console.log(`a picture without leave for its pixels, flat: asked for ${JSON.stringify(web.heard.slice(1).map((h) => [h.url, h.origin ?? 'no origin']))}; the page says ${JSON.stringify(await saidOverMap(page))}`);
  // in 3D: the ground of a layout with a depth
  const in3d = async (map: string) => {
    await openMap(page, map);
    await page.waitForFunction(() => ['on', 'failed'].includes((window as any).__mapper.view3d?.state), null, { timeout: 60_000 });
    await page.waitForTimeout(1500);
    return page.evaluate(() => { const v = (window as any).__mapper.view3d; return { state: v.state, picture: v.picture }; });
  };
  const seen = await in3d(over);
  console.log(`in 3D: ${JSON.stringify(seen)}; the page says ${JSON.stringify(await saidOverMap(page))}`);
  expect(seen).toEqual({ state: 'on', picture: true });
  const sealed = await in3d(overKept);
  const words = await saidOverMap(page);
  console.log(`in 3D, without leave: ${JSON.stringify(sealed)}; the page says ${JSON.stringify(words)}`);
  expect(sealed).toEqual({ state: 'on', picture: false });
  // the page may say its sentences in one line
  expect(words.join(' ')).toContain('The ground\'s picture cannot be drawn in 3D (its host does not allow it); Flat draws it.');
  await page.getByRole('button', { name: 'Draw this map flat' }).click();
  await drawnWhole(page);
  expect(await colourAt(page, 80, 60), 'Flat draws it').toBe('sealed');
  // an address that is not a secure one is not asked for, and from this page nothing but a picture is
  await openMap(page, unsafe);
  expect(await saidOverMap(page)).toContain('This picture\'s address isn\'t a secure one, so it isn\'t shown here.');
  const heard = web.heard.length;
  expect(await page.evaluate((u) => fetch(u).then(() => 'sent', () => 'refused'), web.site + '/?FETCH')).toBe('refused');
  expect([web.heard.length, plain.heard, plain.connected]).toEqual([heard, [], 0]);
  web.close();
  plain.close();
});

test('M10: a folder of 2,500 files under spatial/ opens in the mapper; its times and what it holds in memory are written down', async () => {
  test.setTimeout(420_000);
  // named as Atlas names them, and there before Atlas opens the world, as a person's folder is
  const file = (of: string, n: number, name: string) => `spatial/${of}/${name ? `${name.toLowerCase().replace(/ /g, '-')}--${id(n).slice(-8)}` : id(n)}.json`;
  const [MAPS, ZONES, MARKERS, PINS, PLACES] = [10, 50, 440, 2000, 1000];
  const pin = (i: number, x: number) => [file('pin', 5000 + i, `Pin ${i}`), { id: id(5000 + i), type: 'pin', name: `Pin ${i}`, map: id(i < PLACES ? 2000 : 2001 + (i % 9)), element_type: 'location', element_id: id(100_000 + (i % PLACES)), x, y: 40 + (i * 53) % 1520 }] as const;
  const places = Array.from({ length: PLACES }, (_, i): [string, El] => ['location', { id: id(100_000 + i), name: `Harbour ${i}` }]);
  const at = await start('m10', { salt: (f) => {
    writeWorld(f, 'w-salt', 'Saltmere Isles', [...ELEMENTS, ...places]);
    for (let i = 0; i < MAPS; i++) putFile(f, file('map', 2000 + i, `Isle ${i}`), { id: id(2000 + i), type: 'map', name: `Isle ${i}`, width: 2400, height: 1600, ...(i === 0 ? { image_media_id: 'isles' } : {}) });
    for (let i = 0; i < ZONES; i++) putFile(f, file('zone', 3000 + i, `Reach ${i}`), { id: id(3000 + i), type: 'zone', name: `Reach ${i}`, shape: 'polygon' });
    for (let i = 0; i < MARKERS; i++) putFile(f, file('marker', 4000 + i, ''), { id: id(4000 + i), type: 'marker', name: '', map: id(2000), zone: id(3000 + (i % ZONES)), x: (i * 71) % 2400, y: (i * 37) % 1600, order: Math.floor(i / ZONES) });
    for (let i = 0; i < PINS; i++) putFile(f, ...pin(i, 40 + (i * 97) % 2320));
  } });
  await at.open('salt');
  const salt = join(at.home, 'salt');
  putPicture(salt, 'isles', 'isles.png', await pictureOfColour(at.w.atlas, 2400, 1600, BLUE));
  const under = (part: string) => readdirSync(join(salt, part), { recursive: true }).map(String).filter((p) => p.endsWith('.json')).sort();
  const files = () => under('spatial').length;
  expect(under('spatial').filter((p) => !/^((map.isle|zone.reach|pin.pin)-\d+--\d{8}|marker.[\d-]{36})\.json$/.test(p)), 'as they were written').toEqual([]);
  expect({ spatial: files(), beside: under('elements').filter((p) => /^(map|pin|zone|marker)/.test(p)) }).toEqual({ spatial: MAPS + ZONES + MARKERS + PINS, beside: [] });
  const alone = memory(at);
  let from = Date.now();
  const page = await mapperOn(at);
  const list = Date.now() - from;
  await expect.poll(() => page.evaluate(() => (window as any).__mapper.folder)).toEqual({ map: { served: MAPS, held: MAPS }, pin: { served: PINS, held: PINS }, zone: { served: ZONES, held: ZONES }, marker: { served: MARKERS, held: MARKERS } });
  from = Date.now();
  await page.locator(`[data-map="${id(2000)}"]`).click();
  await page.waitForFunction(() => { const m = (window as any).__mapper; return m.scene?.complete && m.pins().length === 1000; }, null, { timeout: 120_000 });
  const opened = Date.now() - from;
  await drawnWhole(page);
  expect(near(await colourAt(page, 20, 20), BLUE), JSON.stringify(await colourAt(page, 20, 20))).toBe(true);
  const ms = await page.evaluate(async ({ world, map }) => {
    const w = window as any, took = async (f: () => Promise<unknown>) => { const all: number[] = []; for (let i = 0; i < 5; i++) { const from = performance.now(); await f(); all.push(Math.round(performance.now() - from)); } return all; };
    const said = world ?? (await w.owHost.world()).world;
    return { stamp: await took(() => w.__TAURI_INTERNALS__.invoke('tool_stamp')), answer: await took(() => w.__TAURI_INTERNALS__.invoke('tool_world')), picture: await took(() => w.owHost.picture(said, map)) };
  }, { world: null as string | null, map: id(2000) });
  const both = memory(at);
  await at.press('atlas');
  await isShown(at, 'atlas');
  putFile(salt, ...pin(7, 1234));
  from = Date.now();
  await at.press('mapper');
  await page.waitForFunction((i) => (window as any).__mapper.pins().some((p: any) => p.id === `pin:${i}` && p.x === 1234), id(5007), { timeout: 60_000 });
  const again = Date.now() - from;
  console.log(`M10: ${files()} files under spatial/ and ${under('elements').length} elements beside them: the list ${list} ms after the first press; a Map of 1,000 Pins ${opened} ms after its row's; a moved Pin ${again} ms after the tab's\nM10: the shell's stamp ${ms.stamp} ms, one whole answer ${ms.answer} ms, the Map's picture ${ms.picture} ms\nM10: memory in MB before the tab ${JSON.stringify(alone)}, with it ${JSON.stringify(both)}`);
  expect(files(), 'no file moved or added').toBe(MAPS + ZONES + MARKERS + PINS);
  // a long run of Atlas's writes while the tab is on (OW_SUITE_WRITES of them; a world brought in is thousands)
  const WRITES = Number(process.env.OW_SUITE_WRITES ?? 200);
  test.setTimeout(420_000 + WRITES * 300);
  const reads = async () => (await panelState(at.w.chrome)).reads as number;
  const was = await reads();
  from = Date.now();
  await at.w.atlas.evaluate(async (n) => { const s = (window as any).__atlasTestApi.getActiveStore(); for (let i = 0; i < n; i++) await s.createElement('character', { name: `Sailor ${i}` }); }, WRITES);
  const run = Date.now() - from;
  // at rest: the last look has everything
  await expect.poll(() => page.evaluate(async () => (await (window as any).__TAURI_INTERNALS__.invoke('tool_stamp')).stamp.split('-').pop()), { timeout: 10_000 }).toBe(String(1 + under('elements').length + files()));
  await page.waitForTimeout(3000);
  const read = (await reads()) - was;
  console.log(`M10: ${WRITES} elements written by Atlas in ${run} ms with the tab on: the page read the folder again ${read} times`);
  expect(read).toBeGreaterThan(0);
  expect(read, 'a handful').toBeLessThan(15);
});

/** While `f` runs, the disk refuses to list this folder, to the app and to this account alike. */
async function refused(folder: string, f: () => Promise<void>): Promise<void> {
  const icacls = (...how: string[]) => { const r = spawnSync('icacls', [folder, ...how], { encoding: 'utf8', windowsHide: true }); expect(r.status, r.stdout + r.stderr).toBe(0); };
  icacls('/deny', '*S-1-1-0:(RD)');
  try {
    expect(() => readdirSync(folder), 'the control: the disk refuses it').toThrow(/EPERM|EACCES/);
    await f();
  } finally { icacls('/remove:d', '*S-1-1-0'); }
}

test('a folder that cannot be listed: Little Lens keeps its elements, or says so where it had none', async () => {
  const at = await start('unlisted-lens', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') });
  await at.open('salt');
  await at.press('little-lens');
  const lens = await at.lens();
  await expect(worldName(lens)).toHaveText('Saltmere Isles');
  const all = async () => (await counted(lens)).all;
  expect(await all()).toBe(ELEMENTS.length);
  const reads = async () => (await panelState(at.w.chrome)).reads as number;
  await refused(join(at.home, 'salt', 'elements', 'character'), async () => {
    const was = await reads();
    await at.press('atlas');
    await isShown(at, 'atlas');
    await at.press('little-lens');
    await expect.poll(reads, { timeout: 5000 }).toBeGreaterThan(was);
    await lens.waitForTimeout(700);
    expect(await all(), 'its Characters are kept').toBe(ELEMENTS.length);
    await lens.reload();
    await expect(worldName(lens)).toHaveText('Saltmere Isles');
    await expect.poll(() => words(lens)).toContain('1 folder could not be read');
    expect(await all(), 'a first reading has none').toBe(ELEMENTS.filter(([type]) => type !== 'character').length);
  });
  await at.press('atlas');
  await isShown(at, 'atlas');
  await at.press('little-lens');
  await expect.poll(all, { timeout: 5000, message: 'listed again, all is there' }).toBe(ELEMENTS.length);
  expect(await words(lens)).not.toContain('could not be read');
});

test('a folder that cannot be listed: the mapper keeps what it had, or says so where it had nothing; listed again, everything is there', async () => {
  const at = await start('unlisted', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') });
  await at.open('salt');
  await inAtlas(at, [{ name: 'Harbour', fields: { width: 400, height: 300 }, pins: [[100, 75]] }, { name: 'Marsh', fields: { width: 400, height: 300 } }]);
  const page = await mapperOn(at);
  const maps = page.locator('[data-map]');
  await expect(maps).toHaveCount(2);
  const reads = async () => (await panelState(at.w.chrome)).reads as number;
  /** The tab left and pressed again, and the tool's next reading waited for. */
  const again = async (message: string) => {
    const was = await reads();
    await at.press('atlas');
    await isShown(at, 'atlas');
    await at.press('mapper');
    await expect.poll(reads, { timeout: 5000, message }).toBeGreaterThan(was);
    await page.waitForTimeout(700);
  };
  await refused(join(at.home, 'salt', 'elements', 'map'), async () => {
    await again('read at the next look');
    expect(await page.evaluate(async () => (await (window as any).owHost.world()).unlisted)).toEqual(['elements/map']);
    await expect(maps, 'both Maps are kept').toHaveCount(2);
    console.log(`unlisted, with the Maps read before: ${(await words(page)).slice(0, 400)}`);
    await again('nothing changed, and the answer was short: read again');
    await expect(maps).toHaveCount(2);
    // a first reading, with nothing kept
    await page.reload();
    await expect(page.locator('.world-name')).toHaveText('Saltmere Isles');
    await expect.poll(() => words(page)).toContain('1 folder could not be read.');
    expect(await words(page)).toContain('No maps in what could be read.');
    await expect(maps).toHaveCount(0);
    console.log(`unlisted, at a first reading: ${(await words(page)).slice(0, 400)}`);
    await at.press('little-lens');
    const lens = await at.lens();
    await expect(worldName(lens), 'Little Lens opens as before').toHaveText('Saltmere Isles');
    expect((await counted(lens)).all).toBe(ELEMENTS.length);
  });
  await at.press('mapper');
  await expect(maps, 'listed again, all is there').toHaveCount(2, { timeout: 5000 });
  expect(await words(page)).not.toContain('could not be read');
});

// ---- a tool's word of its own tab, and Tangle's policy ----
// Tried from the suite's own game (suite/planted/game), a tool of the test build's alone, with Tangle's policy: it
// keeps each word of its tab with the time it came, on the machine's own clock. Tangle itself: tangle.spec.ts.

const wordsOf = (p: Page) => p.evaluate(() => (window as any).words as Array<{ on: boolean; at: number }>);
const onsOf = async (p: Page) => (await wordsOf(p)).map((w) => w.on);
/** The suite's own game on, its page with this world. The start must ask for it (`WITH_GAME`). */
async function gameOn(at: At, name = 'Saltmere Isles'): Promise<Page> {
  await at.press('planted-game');
  const page = await at.game();
  await expect(page.locator('h1')).toHaveText(name, { timeout: PORT_MAX_MS });
  await page.waitForFunction(() => (window as any).ready);
  return page;
}

test('a tool is told that its tab goes off before Atlas is asked to save, and that it is on once it is drawn again; never the same twice', async () => {
  const at = await start('tab-word', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') }, WITH_GAME);
  await at.open('salt');
  const game = await gameOn(at);
  await isShown(at, 'tool');
  await at.press('planted-game');
  await sleep(500);
  expect(await wordsOf(game), 'its first opening, and its own tab pressed again: no word').toEqual([]);
  await at.press('little-lens');
  await expect(worldName(await at.lens())).toHaveText('Saltmere Isles');
  // Atlas's save writes down when it is asked for, and takes its time
  await at.w.atlas.evaluate(() => {
    const asked: number[] = (window as any).__asked = [];
    (window as any).__owShell.setLeaveFlush(async () => { asked.push(Date.now()); await new Promise((r) => setTimeout(r, 600)); return true; });
  });
  const asked = () => at.w.atlas.evaluate(() => (window as any).__asked as number[]);
  /** How long the shell waited for the page to have heard, at each press so far, and whether it had. */
  const waits = () => logLines(join(at.w.app.dataDir, 'heard.log'));
  const rounds: Array<{ marked: number; off: number; asked: number; waited: string }> = [];
  for (let i = 0; i < 6; i++) {
    const from = Date.now();
    await at.press('planted-game');
    await expect.poll(async () => (await wordsOf(game)).at(-1)?.on).toBe(true);
    expect((await wordsOf(game)).at(-1)!.at, 'on after the press').toBeGreaterThanOrEqual(from);
    await sleep(900);
    const had = (await asked()).length;
    const mark = markOf(at, 'little-lens');
    await at.press('little-lens');
    await expect.poll(async () => (await asked()).length).toBe(had + 1);
    await expect.poll(async () => (await wordsOf(game)).at(-1)?.on).toBe(false);
    const { from: pressed, at: marked } = await mark;
    rounds.push({ marked: marked - pressed, off: (await wordsOf(game)).at(-1)!.at - pressed, asked: (await asked()).at(-1)! - pressed, waited: waits().at(-1)! });
    await sleep(900);
  }
  console.log(`ms after the press: the tab marked, the tool told that it is off, Atlas asked to save; and how long the shell waited: ${JSON.stringify(rounds)}`);
  for (const r of rounds) expect(r.off, JSON.stringify(rounds)).toBeLessThanOrEqual(r.asked);
  for (const r of rounds) expect(r.waited, 'the shell waited until the page had heard').toMatch(/^\d+ ms, heard$/);
  // a page too busy to hear: the tab is marked as ever, the wait ends by itself, and the word is heard once it can be
  await at.press('planted-game');
  await expect.poll(async () => (await wordsOf(game)).at(-1)?.on).toBe(true);
  await sleep(900);
  const had = (await asked()).length;
  const mark = markOf(at, 'little-lens');
  await game.evaluate(() => { setTimeout(() => { const from = Date.now(); while (Date.now() - from < 2500); (window as any).__idle = Date.now(); }); });
  await at.press('little-lens');
  await expect.poll(async () => (await asked()).length).toBe(had + 1);
  await expect.poll(async () => (await wordsOf(game)).at(-1)?.on).toBe(false);
  const { from: pressed, at: marked } = await mark;
  const busy = { marked: marked - pressed, asked: (await asked()).at(-1)! - pressed, off: (await wordsOf(game)).at(-1)!.at - pressed, idle: (await game.evaluate(() => (window as any).__idle)) - pressed, waited: waits().at(-1) };
  console.log(`the same with the tool's page held in a loop: ${JSON.stringify(busy)}`);
  expect(busy.off, 'the control: it could not hear before').toBeGreaterThanOrEqual(busy.idle);
  expect(busy.asked, 'waited for, and not for longer than the tenth of a second').toBeLessThan(busy.idle);
  expect(busy.marked, 'the mark waits for nothing').toBeLessThan(busy.asked);
  expect(busy.waited, 'the shell gave the wait up').toMatch(/^\d+ ms, not heard$/);
  expect(parseInt(busy.waited!, 10), 'and not before its tenth of a second').toBeGreaterThanOrEqual(95);
  await sleep(900);
  // Atlas's own tab says the same, and a second press on it nothing more
  await at.press('planted-game');
  await expect.poll(async () => (await wordsOf(game)).at(-1)?.on).toBe(true);
  await at.press('atlas');
  await at.press('atlas');
  // three views lie here, so the row says which is on
  await expect.poll(() => tabOf(at)).toBe('atlas');
  await sleep(500);
  const all = await onsOf(game);
  expect(all, 'off and on by turns').toEqual(all.map((_, i) => i % 2 === 1));
  expect(all.length).toBe(17);
  // one more callback, set while the tab is off: it hears so; and once more the same: nothing
  const late = await game.evaluate(async () => {
    const heard: boolean[] = (window as any).late = [];
    const cb = (on: boolean) => heard.push(on);
    (window as any).owHost.onTab(cb);
    await new Promise((r) => setTimeout(r, 50));
    (window as any).owHost.onTab(cb);
    await new Promise((r) => setTimeout(r, 50));
    return [...heard];
  });
  expect(late, 'set while the tab is off').toEqual([false]);
  await at.press('planted-game');
  await expect.poll(() => game.evaluate(() => (window as any).late)).toEqual([false, true]);
  // and one set while it is on: nothing
  expect(await game.evaluate(async () => {
    const heard: boolean[] = [];
    (window as any).owHost.onTab((on: boolean) => heard.push(on));
    await new Promise((r) => setTimeout(r, 300));
    return heard;
  }), 'set while the tab is on').toEqual([]);
  // every tool has it, and the looking is as it was
  expect(await (await at.lens()).evaluate(() => [typeof (window as any).owHost.onTab, typeof (window as any).owHost.onLook])).toEqual(['function', 'function']);
});

test('a tool is told at once at another tool\'s first press, though that one\'s view is long in the making', async () => {
  const hold = join(freshDir('hold'), 'ms');
  const at = await start('tab-first', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') }, { ...WITH_GAME, OW_DESKTOP_TEST_HOLD_MAKE: hold });
  await at.open('salt');
  const game = await gameOn(at);
  writeFileSync(hold, '5000');
  const from = Date.now();
  await at.press('little-lens');
  const lens = await at.lens();
  const there = Date.now() - from;
  await expect.poll(async () => (await wordsOf(game)).at(-1)?.on).toBe(false);
  const off = (await wordsOf(game))[0].at - from;
  console.log(`another tool's first press, its view held up for 5 s: told ${off} ms after the press, that view there after ${there} ms`);
  expect(there, 'the control: it was held up').toBeGreaterThan(4500);
  expect(off).toBeLessThan(1000);
  await expect(worldName(lens)).toHaveText('Saltmere Isles', { timeout: 30_000 });
  expect(await onsOf(game)).toEqual([false]);
});

test('a tool left before its page was there, or loaded again while its tab is off, is told so all the same', async () => {
  const at = await start('tab-load', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') }, WITH_GAME);
  await at.open('salt');
  await at.w.chrome.evaluate(async () => {
    const { invoke } = (window as any).__TAURI_INTERNALS__;
    const tool = invoke('panel_tab', { id: 'planted-game', page: 1, turn: 1 });
    const until = Date.now() + 30_000;
    while ((await invoke('panel_state')).tab !== 'planted-game' && Date.now() < until);
    await Promise.all([tool, invoke('panel_tab', { id: 'atlas', page: 1, turn: 2 })]);
  });
  expect(await tabOf(at)).toBe('atlas');
  const game = await at.game();
  await expect.poll(() => onsOf(game), { timeout: 30_000, message: 'left while it was opening' }).toEqual([false]);
  await game.reload();
  await expect.poll(() => onsOf(game), { message: 'loaded again, its tab still off' }).toEqual([false]);
  await at.press('planted-game');
  await expect.poll(() => onsOf(game)).toEqual([false, true]);
  await game.reload();
  await game.waitForFunction(() => (window as any).ready);
  await sleep(1000);
  expect(await onsOf(game), 'loaded again while it is on').toEqual([]);
});

test('closing the app with a tool on: it is told while it can still write to its own store; a close that is held gives it its tab back', async () => {
  const at = await start('tab-close', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') }, WITH_GAME);
  const world = await at.open('salt');
  const game = await gameOn(at);
  await isShown(at, 'tool');
  expect(await game.evaluate(() => (window as any).keptBefore), 'nothing kept yet').toEqual({ local: null, base: null });
  // a save that fails: the shell asks, the hidden start answers its no, and the app goes on
  await at.w.atlas.evaluate(() => (window as any).__owShell.setLeaveFlush(async () => { await new Promise((r) => setTimeout(r, 500)); return false; }));
  closeWindowOf(at.w.app.pid);
  await expect.poll(() => onsOf(game), { message: 'off at the close, on when it is held' }).toEqual([false, true]);
  expect(at.w.app.proc.exitCode).toBeNull();
  // nothing waits in Atlas: the shortest time the tool can have
  await at.w.atlas.evaluate(() => (window as any).__owShell.setLeaveFlush(async () => true));
  const { proc, dataDir, grant, exited } = at.w.app;
  await leaveTools();
  await at.w.app.detach();
  const from = Date.now();
  closeWindowOf(proc.pid!);
  const asked = Date.now();
  expect(await Promise.race([exited, sleep(15_000).then(() => 'still running')])).toBe(0);
  const took = Date.now() - asked;
  expect(took).toBeLessThan(5000);
  const w = await openWindow(at.w.sb, { grant, dataDir, waitService: false, env: WITH_GAME });
  await waitWorld(w.atlas, world, 60_000);
  await expect.poll(async () => (await panelState(w.chrome)).open?.kind, { timeout: 30_000 }).toBe('folder');
  const kept = await (await gameOn({ ...at, w, press: async (tab) => { await w.chrome.locator(`#row [role="tab"][data-v="${tab}"]`).click(); }, game: () => toolPage(w, GAME) })).evaluate(() => (window as any).keptBefore) as { local: { on: boolean; at: number } | null; base: { on: boolean; at: number } | null };
  console.log(`written at the close, and there at the next start: ${JSON.stringify(kept)}; the close was asked for at ${from}`);
  expect(kept.local?.on, 'its last word was off').toBe(false);
  expect(kept.local!.at).toBeGreaterThanOrEqual(from);
  // a page that can hear nothing any more: the app waits its second for it, and is gone within the five all the same
  const hung = await toolPage(w, GAME);
  const cdp = await hung.context().newCDPSession(hung);
  void cdp.send('Runtime.evaluate', { expression: 'for (;;) {}' }).catch(() => {});
  await sleep(500);
  await leaveTools();
  await w.app.detach();
  closeWindowOf(w.app.pid);
  const again = Date.now();
  expect(await Promise.race([w.app.exited, sleep(15_000).then(() => 'still running')])).toBe(0);
  const tookHung = Date.now() - again;
  console.log(`the app gone ${took} ms after its close with a tool on, and ${tookHung} ms after with that tool's page held in a loop`);
  expect(tookHung, 'the control: it was waited for').toBeGreaterThan(500);
  expect(tookHung).toBeLessThan(5000);
});

// ---- a battle's record: from Tangle's tab into the folder ----
// The suite's game stands in Tangle's place here too; what may be in a record is tried whole on the folder store
// (tests/integration/record-door.test.ts), and the road to it here.

/** A battle under Ada and Bram at Saltmere, its three ids from `n` on. */
const battle = (n: number, over: Record<string, any> = {}) => ({
  object: { id: id(n), name: `Tropaion ${n}`, description: 'Where it turned.', supertype: 'Chronicle', subtype: 'Tropaion', x_tangle_trope: { x: 1.5, y: 2 }, location: id(10) },
  event: {
    id: id(n + 1), name: `Battle ${n}`, description: 'A battle.', supertype: 'Record', subtype: 'Battle', characters: [id(1), id(2)], objects: [id(n)], locations: [id(10)],
    x_tangle_battle: { engineVersion: '1', seed: n, durationSeconds: 60, winner: null, sides: [{ name: 'Harbour', fallen: 1 }, { name: 'Hills', fallen: 2 }], units: [] },
    x_record: { tool: 'tangle', played_at: '2026-12-27T10:00:00.000Z', version: '1', seed: String(n), outcome: 'drawn', seats: { [id(1)]: 'General' } },
  },
  narrative: { id: id(n + 2), name: `Chronicle ${n}`, description: 'As it was.', story: 'They met.', supertype: 'Chronicle', subtype: 'Battle Chronicle', events: [id(n + 1)] },
  ...over,
});
/** The game asks for it as Tangle does, in the world it was given now, or in `world`. */
const recorded = (game: Page, what: unknown, world?: string) => game.evaluate(async ([what, world]) => {
  const host = (window as any).owHost;
  return (await host.record(world ?? (await host.world()).world, what)).state as string;
}, [what, world] as const);
/** The world's own files with their bytes, Atlas's notes beside them left out. */
const filesIn = (folder: string) => Object.fromEntries((readdirSync(folder, { recursive: true }) as string[]).map((f) => f.replace(/\\/g, '/')).filter((f) => f.endsWith('.json') && !f.startsWith('.')).sort().map((f) => [f, readFileSync(join(folder, f), 'utf8')]));
const threeOf = (files: Record<string, string>, n: number) => ['object', 'event', 'narrative'].map((type, i) => Object.entries(files).filter(([f, text]) => f.startsWith(`elements/${type}/`) && JSON.parse(text).id === id(n + i)).length);
/** The ten seconds between two new records, and a little. */
const APART_MS = 10_200;

test('G10: a record is taken from the game\'s view with its tab on, and from no other view, nor with it off', async () => {
  const at = await start('record-who', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') }, WITH_GAME);
  await at.open('salt');
  const folder = join(at.home, 'salt');
  const game = await gameOn(at);
  const world = await game.evaluate(async () => (await (window as any).owHost.world()).world as string);
  const was = filesIn(folder);
  const ask = (p: Page, n: number) => p.evaluate((args) => (window as any).__TAURI_INTERNALS__.invoke('tool_record', args).then((a: any) => a.state, (e: any) => String(e?.message ?? e)), { world, record: JSON.stringify(battle(n)) });
  await at.press('little-lens');
  const lens = await at.lens();
  await expect(worldName(lens)).toHaveText('Saltmere Isles');
  await expect.poll(async () => (await wordsOf(game)).at(-1)?.on).toBe(false);
  for (const [who, p] of [['Atlas', at.w.atlas], ['the app\'s page', at.w.chrome], ['Little Lens', lens], ['the game, its tab off', game]] as const) expect(await ask(p, 700), who).toMatch(/not allowed|no access/i);
  expect(await recorded(game, battle(700)), 'and its own name for it is never rejected').toBe('failed');
  expect(await lens.evaluate(() => Object.keys((window as any).owHost))).toEqual(['world', 'onLook', 'onTab']);
  expect(await game.evaluate(() => Object.keys((window as any).owHost))).toEqual(['world', 'onLook', 'onTab', 'record']);
  await at.press('atlas');
  await expect.poll(() => tabOf(at)).toBe('atlas');
  expect(await ask(game, 700), 'with Atlas on').toMatch(/not allowed/i);
  expect(filesIn(folder)).toEqual(was);
  // the control: the same record from the same view, its tab on
  await at.press('planted-game');
  await expect.poll(async () => (await wordsOf(game)).at(-1)?.on).toBe(true);
  expect(await ask(game, 700)).toBe('written');
  expect(threeOf(filesIn(folder), 700)).toEqual([1, 1, 1]);
});

test('G9 and G11: a record is three files in the folder, in Atlas at once; one too large, one too soon, one for another world and one off the list write nothing', async () => {
  const at = await start('record-written', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles'), twin: (f) => writeWorld(f, 'w-twin', 'The Twin') }, WITH_GAME);
  await at.open('salt');
  const folder = join(at.home, 'salt');
  const game = await gameOn(at);
  const hash = await at.w.atlas.evaluate(() => location.hash);
  const was = filesIn(folder);
  // what is no record, and what is weighed before Atlas hears of it: not counted, so the next need not wait
  expect(await recorded(game, battle(700, { story: {} }))).toBe('refused');
  const large = battle(700);
  large.narrative.story = 'x'.repeat(256 * 1024);
  expect(await recorded(game, large)).toBe('refused');
  expect(await recorded(game, battle(700), 'w-nobodys')).toBe('other');
  expect(filesIn(folder)).toEqual(was);
  expect(await recorded(game, battle(700))).toBe('written');
  const first = filesIn(folder);
  expect(threeOf(first, 700)).toEqual([1, 1, 1]);
  expect(Object.keys(first).length).toBe(Object.keys(was).length + 3);
  const atlas = await at.w.atlas.evaluate(() => (window as any).__atlasTestApi.getState().data.elements.map((e: any) => e.id) as string[]);
  expect(atlas).toEqual(expect.arrayContaining([700, 701, 702].map(id)));
  expect(await at.w.atlas.evaluate(() => location.hash), 'nobody is moved from where they were').toBe(hash);
  expect(await recorded(game, battle(710)), 'a second new one within a second').toBe('too_soon');
  expect(await recorded(game, battle(700)), 'the same again').toBe('written');
  expect(filesIn(folder)).toEqual(first);
  await sleep(APART_MS);
  // off Atlas's list, whatever the shell makes of it
  const page = battle(720);
  page.narrative.supertype = 'Chapter';
  expect(await recorded(game, page)).toBe('refused');
  expect(filesIn(folder)).toEqual(first);
  // another world is open, a copy with the same people in it: the value of the first is good for the first alone
  const world = await game.evaluate(async () => (await (window as any).owHost.world()).world as string);
  await at.press('atlas');
  await at.open('twin');
  await gameOn(at, 'The Twin');
  await expect.poll(async () => (await wordsOf(game)).at(-1)?.on).toBe(true);
  const twin = filesIn(join(at.home, 'twin'));
  // this one of a day with no turning point: no Object. And somebody fought in it whom no file of the folder holds
  const drawn = battle(730, { object: null });
  delete (drawn.event as any).objects;
  drawn.event.characters.push(id(998));
  drawn.event.x_record.seats[id(998)] = 'General';
  await sleep(APART_MS);
  expect(await recorded(game, drawn, world)).toBe('other');
  expect([filesIn(folder), filesIn(join(at.home, 'twin'))]).toEqual([first, twin]);
  expect(await recorded(game, drawn), 'the control: for the one that is open').toBe('written');
  const after = filesIn(join(at.home, 'twin'));
  expect(threeOf(after, 730)).toEqual([0, 1, 1]);
  const told = Object.values(after).map((t) => JSON.parse(t)).find((e) => e.id === id(731));
  expect([told.characters, told.x_record.seats], 'whoever is no more is left out').toEqual([[id(1), id(2)], { [id(1)]: 'General' }]);
  expect(filesIn(folder)).toEqual(first);
});

test('a record Atlas is long about: the wait ends after 30 s, the same one joins it, another waits at once; and what the folder does not hold is not written', async () => {
  const at = await start('record-waits', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') }, WITH_GAME);
  await at.open('salt');
  const game = await gameOn(at);
  // a door that answers when it is let
  await at.w.atlas.evaluate(() => {
    const w = window as any;
    w.asked = 0;
    w.__owShell.setRecord(() => { w.asked++; return new Promise((r) => { w.answer = r; }); });
  });
  const from = Date.now();
  const first = recorded(game, battle(700));
  await sleep(11_000);
  const other = Date.now();
  expect(await recorded(game, battle(710)), 'another one, its ten seconds over').toBe('waiting');
  expect(Date.now() - other, 'told so at once').toBeLessThan(5_000);
  expect(await at.w.atlas.evaluate(() => (window as any).asked), 'and Atlas has not heard of it').toBe(1);
  expect(await first).toBe('waiting');
  const took = Date.now() - from;
  console.log(`waiting was said after ${took} ms`);
  expect(took).toBeGreaterThanOrEqual(30_000);
  expect(took).toBeLessThan(33_000);
  const again = recorded(game, battle(700));
  await sleep(500);
  expect(await at.w.atlas.evaluate(() => (window as any).asked), 'sent once').toBe(1);
  await at.w.atlas.evaluate(() => (window as any).answer('written'));
  expect(await again, 'Atlas says so, and the folder does not').toBe('failed');
  // a page that was loaded again knows nothing of it, and the same one is written after that
  const lost = recorded(game, battle(700));
  await expect.poll(() => at.w.atlas.evaluate(() => (window as any).asked)).toBe(2);
  await at.w.atlas.evaluate(() => { location.reload(); }).catch(() => {});
  expect(await lost).toBe('failed');
  await expect.poll(() => recorded(game, battle(700)), { timeout: 60_000 }).toBe('written');
  expect(threeOf(filesIn(join(at.home, 'salt')), 700)).toEqual([1, 1, 1]);
});

test('closing the app while a record is being written: it ends with its three files there', async () => {
  const at = await start('record-close', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') }, WITH_GAME);
  await at.open('salt');
  const folder = join(at.home, 'salt');
  const game = await gameOn(at);
  await at.w.atlas.evaluate(() => {
    const store = (window as any).__atlasTestApi.getActiveStore();
    const real = store.createElementVerbatim.bind(store);
    store.createElementVerbatim = async (...of: unknown[]) => { (window as any).begun = true; await new Promise((r) => setTimeout(r, 700)); return real(...of); };
  });
  void recorded(game, battle(700)).catch(() => {});
  await expect.poll(() => at.w.atlas.evaluate(() => (window as any).begun === true)).toBe(true);
  const { proc, exited } = at.w.app;
  await leaveTools();
  await at.w.app.detach();
  expect(threeOf(filesIn(folder), 700)[2], 'the control: the last is not there yet').toBe(0);
  closeWindowOf(proc.pid!);
  expect(await Promise.race([exited, sleep(15_000).then(() => 'still running')])).toBe(0);
  expect(threeOf(filesIn(folder), 700)).toEqual([1, 1, 1]);
});

test('G2: from a page with Tangle\'s policy nothing is asked of a web address; a style and a sound of its own work there, and not in Little Lens', async () => {
  const at = await start('g2', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') }, WITH_GAME);
  await at.open('salt');
  const game = await gameOn(at);
  await takeAnyCertificate(game);
  const plain = await listener(false), secure = await listener(true);
  /** What a tool's page may do with what is its own: a style in its markup, a sheet in it, a sound of its archive. */
  const own = (p: Page) => p.evaluate(async () => {
    const refused = new Set<string>();
    const hear = (e: SecurityPolicyViolationEvent) => { refused.add(e.effectiveDirective); };
    document.addEventListener('securitypolicyviolation', hear);
    const box = document.body.appendChild(document.createElement('div'));
    box.innerHTML = '<p style="width: 123px">x</p><style>.of-the-sheet { width: 77px }</style><p class="of-the-sheet">x</p>';
    const width = (i: number) => getComputedStyle(box.querySelectorAll('p')[i]).width;
    const sound = await new Promise<string>((r) => { const a = new Audio('/horn.wav'); a.oncanplaythrough = () => r(`${Math.round(a.duration * 1000)} ms`); a.onerror = () => r('refused'); a.load(); setTimeout(() => r('nothing came'), 8000); });
    const out = { attribute: width(0) === '123px', sheet: width(1) === '77px', sound, refused: [...refused].sort() };
    box.remove();
    document.removeEventListener('securitypolicyviolation', hear);
    return out;
  });
  const said = await unpressed(game, async (sites: string[]) => {
    const out: Record<string, string> = {};
    const refused = new Set<string>();
    document.addEventListener('securitypolicyviolation', (e) => refused.add(e.effectiveDirective));
    const soon = (p: Promise<unknown>, ms = 3000) => Promise.race([p.then(() => 'sent', () => 'refused'), new Promise<string>((r) => setTimeout(() => r('nothing came'), ms))]);
    const gone: Array<() => void> = [];
    const put = (tag: string, set: Record<string, string>, text = '') => {
      const x = document.createElement(tag);
      for (const [k, v] of Object.entries(set)) x.setAttribute(k, v);
      x.textContent = text;
      document.body.appendChild(x);
      gone.push(() => x.remove());
      return x;
    };
    for (const site of sites) {
      const of = new URL(site).protocol;
      out[`${of} fetch`] = await soon(fetch(site + '/?FETCH', { mode: 'no-cors' }));
      out[`${of} socket`] = await soon(new Promise((ok, no) => { const s = new WebSocket(site.replace('http', 'ws') + '/?SOCKET'); s.onopen = ok; s.onerror = no; }));
      out[`${of} picture`] = await soon(new Promise((ok, no) => { const i = new Image(); i.onload = ok; i.onerror = no; i.src = site + '/PICTURE.png'; }));
      out[`${of} sound`] = await soon(new Promise((ok, no) => { const a = new Audio(site + '/SOUND.wav'); a.oncanplay = ok; a.onerror = no; a.load(); }));
      out[`${of} typeface`] = await soon(new FontFace('Far', `url(${site}/FONT.woff2)`).load());
      navigator.sendBeacon(site + '/?BEACON', 'x');
      put('script', { src: site + '/?SCRIPT' });
      put('link', { rel: 'stylesheet', href: site + '/?SHEET' });
      put('video', { src: site + '/?VIDEO', preload: 'auto' });
      // the roads that styles in the page open: what each names is held by its own kind
      put('style', {}, `@import url(${site}/?IMPORT); @font-face { font-family: Farther; src: url(${site}/?FACE) } .far { background: url(${site}/?GROUND); font-family: Farther }`);
      put('p', { class: 'far' }, 'x');
      put('p', { style: `background: url(${site}/?ATTRIBUTE); cursor: url(${site}/?CURSOR), auto` }, 'x');
      put('iframe', { src: site + '/?FRAME' });
      put('object', { data: site + '/?OBJECT' });
      for (const rel of ['preconnect', 'prefetch', 'prerender', 'modulepreload']) put('link', { rel, href: `${site}/?${rel.toUpperCase()}` });
      (put('form', { action: site + '/?FORM', method: 'post' }) as HTMLFormElement).submit();
      (put('form', { action: site + '/?FORM-NEW', target: '_blank' }) as HTMLFormElement).submit();
      window.open(site + '/?OPEN');
      location.assign(site + '/?ASSIGN');
    }
    const worker = new Worker('/worker.js');
    out['the page\'s own worker'] = await soon(new Promise<void>((ok, no) => { worker.onmessage = (e) => (String(e.data) === 'refused,refused' ? no() : ok()); worker.postMessage(sites.map((s) => s + '/?OWN-WORKER')); }), 15000); // a slow runner takes its time to start a worker
    await new Promise((r) => setTimeout(r, 2000));
    for (const g of gone) g();
    return { out, refused: [...refused].sort() };
  }, [plain.site, secure.site]);
  const heard = { http: plain.heard.map((h) => h.url), https: secure.heard.map((h) => h.url), connections: [plain.connected, secure.connected] };
  const let_ = logLines(join(at.w.app.dataDir, 'navigation.log')).filter((l) => /^asked-\d+-let /.test(l));
  console.log(`G2: ${JSON.stringify(said)}; heard ${JSON.stringify(heard)}; let through by the shell ${JSON.stringify(let_)}`);
  // the control: both addresses hear Atlas's page, which may show a picture from the web
  await takeAnyCertificate(at.w.atlas);
  const control = await at.w.atlas.evaluate((sites) => Promise.all(sites.map((s) => new Promise<string>((r) => {
    document.addEventListener('securitypolicyviolation', (e) => r(`refused by ${e.effectiveDirective}`));
    const i = new Image();
    const from = Date.now();
    i.onload = i.onerror = (e) => r(`${(e as Event).type} after ${Date.now() - from} ms`);
    i.src = s + '/CONTROL.png';
  }))), [plain.site, secure.site]);
  console.log(`G2, the control, from Atlas's page: ${JSON.stringify(control)}; this process itself hears from ${plain.site}: ${await fetch(plain.site + '/ITSELF').then((r) => r.status, (e) => String(e.cause ?? e))}`);
  await expect.poll(() => [plain, secure].map((l) => l.heard.some((h) => h.url === '/CONTROL.png')), { message: 'both addresses hear Atlas' }).toEqual([true, true]);
  plain.close();
  secure.close();
  expect(heard, 'no request, and no connection').toEqual({ http: [], https: [], connections: [0, 0] });
  expect(let_, 'nothing let through').toEqual([]);
  for (const [road, came] of Object.entries(said.out)) expect(came, road).toBe('refused');
  // refused by the policy itself, each kind by its own word, and not only by the browser that finds no address. A form
  // says no such word: its navigation is stopped before the policy is asked (`bridge/shut.js`)
  expect(said.refused).toEqual(expect.arrayContaining(['connect-src', 'font-src', 'frame-src', 'img-src', 'media-src', 'object-src', 'script-src-elem', 'style-src-elem']));
  expect(game.url().startsWith(GAME + '/')).toBe(true);
  expect(logLines(join(at.w.app.dataDir, 'opened.log')), 'nothing opened').toEqual([]);

  // what the policy has beyond the first: styles in the page, and sounds of its own
  expect(await own(game)).toEqual({ attribute: true, sheet: true, sound: '100 ms', refused: [] });
  await at.press('little-lens');
  const lens = await at.lens();
  await expect(worldName(lens)).toHaveText('Saltmere Isles');
  expect(await own(lens), 'Little Lens, as before').toEqual({ attribute: false, sheet: false, sound: 'refused', refused: ['media-src', 'style-src-attr', 'style-src-elem'] });
});

test('the four tabs fit at the window\'s narrowest (OW_SUITE_PICTURES names the folder their picture goes to)', async () => {
  const at = await start('four-tabs', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') });
  await at.open('salt');
  await at.press('tangle');
  await expect((await at.tangle()).locator('[data-action="start-solo"]')).toBeVisible({ timeout: PORT_MAX_MS });
  const hwnd = windowHandle(at.w.app.pid);
  const scale = viewRects(hwnd).client.dpi / 96;
  setClientSize(hwnd, Math.round(680 * scale), Math.round(480 * scale));
  await expect.poll(() => at.w.chrome.evaluate(() => innerWidth)).toBe(680);
  const row = () => at.w.chrome.evaluate(() => {
    const box = (e: Element) => { const r = e.getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right) }; };
    const said = document.querySelector('#row [role="status"]')!;
    return { row: box(document.querySelector('#row')!), tabs: [...document.querySelectorAll<HTMLElement>('#row [role="tab"]')].map((t) => ({ name: t.dataset.t, line: t.title, ...box(t) })), said: { words: said.textContent, ...box(said) } };
  });
  const now = await row();
  console.log(`the row at 680 px: ${JSON.stringify(now)}`);
  const to = process.env.OW_SUITE_PICTURES;
  const shot = async (name: string) => { await sleep(800); if (to && VISIBLE) { mkdirSync(to, { recursive: true }); putOnTop(hwnd); console.log(shotOfWindow(hwnd, join(to, `${name}.png`))); } };
  await shot('four-tabs-at-680');
  expect(now.tabs.map((t) => t.name)).toEqual(['Atlas', 'Little Lens', 'Mapper', 'Tangle']);
  now.tabs.forEach((t, i) => expect(t.left).toBeGreaterThanOrEqual(i ? now.tabs[i - 1].right : now.row.left));
  expect(now.tabs.at(-1)!.right, 'the last one is whole').toBeLessThanOrEqual(now.row.right);
  // and the longest words the row says, beside them: written down, since they stood in a narrower row before
  await at.press('atlas');
  await at.w.atlas.evaluate(() => (window as any).__owShell.setLeaveFlush(async () => false));
  await at.press('tangle');
  await expect(rowSays(at)).toHaveText(NOT_SAVED);
  console.log(`with the longest words: ${JSON.stringify((await row()).said)}`);
  await shot('four-tabs-at-680-not-saved');
});

test('with no debugging port open: what a tool\'s hidden view does with its frames and its timers, and when it hears of its tab', async () => {
  test.skip(!VISIBLE, NEEDS_VISIBLE);
  test.setTimeout(480_000);
  // a first start with its port, for the world; and the control: this reading finds the port where there is one
  const at = await start('no-port', { salt: (f) => writeWorld(f, 'w-salt', 'Saltmere Isles') }, WITH_GAME);
  await at.open('salt');
  await gameOn(at);
  const withPort = debuggingOf(at.w.app.pid);
  console.log(`started with its port: ${JSON.stringify(withPort)}`);
  expect(withPort.asked.length, 'the control: named to the browsers').toBeGreaterThan(0);
  expect(withPort.listening.map((l) => l.port)).toEqual(expect.arrayContaining([PORT, TOOLS_PORT]));
  await at.press('atlas');
  const { dataDir, grant } = at.w.app;
  await leaveTools();
  await at.w.app.close();

  const press = join(at.w.sb.dir, 'press');
  const log = join(dataDir, 'said.log');
  const old = logLines(log).length;
  const said = () => logLines(log).slice(old).map((l) => JSON.parse(decodeURIComponent(l.slice(l.indexOf(' ') + 1))) as { at: number; started?: boolean; word?: boolean; beats?: Array<[number, [number, number]]>; seen?: string });
  const app = launchClosed({ dataDir, grant: grant!, env: { ...at.w.sb.env, ...WITH_GAME, OW_DESKTOP_TEST_PRESS: press } });
  try {
    let n = 0;
    const turn = (tab: string) => { writeFileSync(press, `${++n} ${tab}`); return Date.now(); };
    // pressed until the world is open again and the tab can be
    await expect.poll(() => { if (!said().some((s) => s.started)) turn('planted-game'); return said().some((s) => s.started); }, { timeout: 120_000, intervals: [2000] }).toBe(true);
    await sleep(6000);
    const open = debuggingOf(app.pid);
    console.log(`started without: ${JSON.stringify(open)}`);
    expect(open.browsers, 'its browsers are there to be read').toBeGreaterThan(1);
    expect(open.asked, 'no browser of it was asked for a debugging port').toEqual([]);
    expect(open.listening, 'and nothing of it listens').toEqual([]);
    const spans: Array<{ to: string; left: number; back: number }> = [];
    for (const [tab, ms] of [['atlas', 65_000], ['little-lens', 30_000]] as const) {
      const left = turn(tab);
      await sleep(ms);
      spans.push({ to: tab, left, back: turn('planted-game') });
      await sleep(6000);
    }
    const all = said();
    const beats = new Map(all.flatMap((s) => s.beats ?? []));
    const rate = (from: number, to: number) => {
      const seconds = Array.from({ length: Math.max(0, Math.floor(to / 1000) - Math.ceil(from / 1000)) }, (_, i) => beats.get(Math.ceil(from / 1000) + i) ?? [0, 0]);
      const sum = (i: 0 | 1) => seconds.reduce((t, s) => t + s[i], 0);
      return { seconds: seconds.length, frames: sum(0), timers: sum(1) };
    };
    const started = all.find((s) => s.started)!.at;
    const on = rate(started + 1000, spans[0].left - 500);
    // from three seconds after the press: the view is hidden once Atlas's save has ended, a second at most
    const off = spans.map((s) => ({ to: s.to, ...rate(s.left + 3000, s.back - 500) }));
    const words = all.filter((s) => s.word !== undefined).map((s) => ({ on: s.word!, at: s.at }));
    console.log(`MEASURED with no port: on ${JSON.stringify(on)}; its tab off ${JSON.stringify(off)}`);
    // what the browser itself tells the page of being hidden, and when
    const seen = spans.map((s, i) => all.filter((x) => x.seen && x.at >= s.left && x.at < (spans[i + 1]?.left ?? Infinity)).map((x) => `${x.seen} ${x.at >= s.back ? `${x.at - s.back} ms after the press back` : `${x.at - s.left} ms after the press`}`));
    console.log(`the browser's own word to the page: ${JSON.stringify(seen)}`);
    console.log(`the words of its tab, in ms after the press: ${JSON.stringify(spans.map((s, i) => ({ to: s.to, off: words[i * 2]?.at - s.left, on: words[i * 2 + 1]?.at - s.back })))}`);
    console.log(`second by second: ${JSON.stringify([...beats].map(([s, [f, t]]) => [s - Math.floor(started / 1000), f, t]))}`);
    expect(on.frames, 'the control: frames are counted while it is on').toBeGreaterThan(on.seconds * 5);
    expect(on.timers).toBeGreaterThan(on.seconds * 5);
    // what is measured is held too: the day a hidden view draws, or its timers run on, this says so
    for (const s of off) {
      expect(s.frames, `no frame while it is hidden behind ${s.to}`).toBe(0);
      expect(s.timers, 'a timer turns, once a second').toBeGreaterThan(s.seconds / 2);
      expect(s.timers).toBeLessThan(s.seconds * 1.5);
    }
    expect(words.map((w) => w.on)).toEqual([false, true, false, true]);
    spans.forEach((s, i) => {
      expect(words[i * 2].at - s.left, `told at the press on ${s.to}`).toBeLessThan(1000);
      expect(words[i * 2 + 1].at, 'and on only after the press back').toBeGreaterThanOrEqual(s.back);
    });
  } finally { await app.kill(); }
});

test('pictures of the mapper\'s tab as a person sees it (OW_SUITE_PICTURES names the folder they go to)', async () => {
  const to = process.env.OW_SUITE_PICTURES;
  test.skip(!to || !VISIBLE, 'OW_SUITE_PICTURES names no folder, or the window is not shown');
  test.setTimeout(420_000);
  const [w, h] = (process.env.OW_SUITE_PICTURES_SIZE ?? '1366x728').split('x').map(Number);
  mkdirSync(to!, { recursive: true });
  const [ISLAND, SPACE] = ['01a19e63-0a35-712c-8df2-750ebdbbd704', '01a19e63-0a35-712c-8df2-750fa638b44f'];
  const at = await start('pictures', { practice: (f) => {
    cpSync(PRACTICE, f, { recursive: true });
    const of = (type: string) => readdirSync(join(f, 'elements', type)).map((n) => JSON.parse(readFileSync(join(f, 'elements', type, n), 'utf8')) as El);
    const put = (type: string, n: number, name: string, more: object) => putFile(f, `elements/${type}/${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}--${id(n).slice(-8)}.json`, { id: id(n), type, name, ...more });
    const pins = (map: number, from: number, els: Array<[string, El]>, z: boolean) => els.forEach(([type, el], i) => {
      const turn = (i / els.length) * Math.PI * 2, far = i % 3 === 0 ? 0.25 : 0.42;
      put('pin', from + i, el.name, { map: id(map), element_type: type, element_id: el.id, x: Math.round(1200 + Math.cos(turn) * far * 2400), y: Math.round(800 + Math.sin(turn) * far * 1600), ...(z ? { z: 60 + (i * 137) % 620 } : {}) });
    });
    // one whose picture cannot come, and a layout with a depth, over the map of space
    put('map', 9001, 'The Old Chart', { width: 2400, height: 1600, image_url: 'https://pictures.invalid/the-old-chart.webp' });
    pins(9001, 9100, of('location').slice(0, 9).map((el) => ['location', el]), false);
    put('map', 9002, 'Who Sails Where', { width: 2400, height: 1600, depth: 700, x_layout: { method: 'force', settings: { ground: { map: SPACE } } } });
    pins(9002, 9200, [...of('character').slice(0, 12).map((el): [string, El] => ['character', el]), ...of('location').slice(0, 8).map((el): [string, El] => ['location', el]), ...of('object').slice(0, 4).map((el): [string, El] => ['object', el])], true);
  } });
  const hwnd = windowHandle(at.w.app.pid);
  putOnTop(hwnd, w, h);
  await at.open('practice');
  const { dpi } = viewRects(hwnd).client;
  let n = 0;
  const shot = async (name: string, page: Page) => {
    await page.waitForTimeout(1500);
    const file = join(to!, `${w}x${h}-at-${Math.round((dpi / 96) * 100)}-${String(++n).padStart(2, '0')}-${name}.png`);
    console.log(`${file}: ${shotOfWindow(hwnd, file)}; the page says ${JSON.stringify(page === at.w.atlas ? '' : await saidOverMap(page))}`);
  };
  // what the tab shows from the press on, until its first page stands
  const { rect } = await panelState(at.w.chrome);
  const film = async (name: string, until: () => Promise<unknown>) => {
    const { seen } = await filmOf(hwnd, rect, to!, `${w}x${h}-at-${Math.round((dpi / 96) * 100)}-${name}`, 6000);
    const from = Date.now();
    await at.press('mapper');
    await until();
    const stood = Date.now() - from;
    console.log(`${name}: the page stood ${stood} ms after the press; how light the tab was: ${(await seen).map((s) => `${s.at - from} ms ${s.light}`).join(', ')}`);
  };
  let page!: Page;
  await film('the-first-press', async () => { page = await at.mapper(); await page.locator('.world-name').waitFor({ timeout: 60_000 }); });
  await at.press('atlas');
  await isShown(at, 'atlas');
  await film('the-second-press', () => isShown(at, 'tool'));
  await shot('the-list', page);
  await openMap(page, SPACE);
  await shot('a-map-with-its-picture', page);
  const pin = await page.evaluate(() => { const m = (window as any).__mapper; return m.screenOf(m.pins().find((p: any) => p.element)?.id); });
  await page.mouse.click(pin.x, pin.y);
  await shot('a-pin-pressed', page);
  await openMap(page, ISLAND);
  await shot('a-tall-map', page);
  await openMap(page, id(9002));
  await page.waitForFunction(() => ['on', 'failed'].includes((window as any).__mapper.view3d?.state), null, { timeout: 60_000 });
  await shot('in-3d', page);
  await openMap(page, id(9001));
  await shot('a-picture-that-cannot-come', page);
  await toList(page);
  await page.getByRole('button', { name: /Draw one now/ }).or(page.getByRole('link', { name: /Draw one now/ })).first().click();
  await page.waitForFunction(() => (window as any).__mapper.links3d, null, { timeout: 120_000 });
  await shot('laid-out-by-links', page);
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('laid-out-by-links-dark', page);
  await openMap(page, SPACE);
  await shot('a-map-dark', page);
  await toList(page);
  await shot('the-list-dark', page);
  // beside it, the same map in Atlas, and the other tool
  await at.press('atlas');
  await isShown(at, 'atlas');
  await mapInAtlas(at, SPACE);
  await shot('the-same-map-in-atlas', at.w.atlas);
  await at.press('little-lens');
  const lens = await at.lens();
  await expect(worldName(lens)).toHaveText('Practice', { timeout: 60_000 });
  await shot('little-lens', lens);
});
