/**
 * What every spec of the tools in tabs starts from: the window with worlds in its home folder, a tab pressed, the page
 * of the tool under it, which of the views is drawn, and an address of this computer's that writes down who asks.
 */
import { expect, type Page } from 'playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createSecureServer } from 'node:https';
import { join } from 'node:path';
import { MAPPER_PORT, PORT_MAX_MS, sleep, TOOLS_PORT } from '../lib/app';
import { ownCertificate } from '../lib/own-cert';
import { freshAtlas } from '../lib/world';
import { homeFolder, openWindow, panelState, sandbox, toolsBrowser, viewRects, windowHandle, type Win } from './lib';

export const LENS = 'http://owtool-little-lens.localhost';
export const MAPPER = 'http://owtool-mapper.localhost';
export const TANGLE = 'http://owtool-tangle.localhost';
/** A tool of the suite's own, in the test build and there only when a start asks for it: let do what the mapper is let do. */
export const PLANTED = 'http://owtool-planted.localhost';
export const WITH_PLANTED = { OW_DESKTOP_TEST_PLANTED: '1' };
/** Another, with Tangle's policy. */
export const GAME = 'http://owtool-planted-game.localhost';
export const WITH_GAME = { OW_DESKTOP_TEST_PLANTED: 'game' };

export const id = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;

export type El = Record<string, unknown> & { id: string; name: string };
/** A small world of our own: people who know each other, a place, a lens, and a book to write in. */
export const ELEMENTS: Array<[string, El]> = [
  ['character', { id: id(1), name: 'Ada Vane', description: Array.from({ length: 60 }, (_, i) => `Line ${i} of the log.`).join('\n\n'), location: id(10), friends: [id(2), id(3)] }],
  ['character', { id: id(2), name: 'Bram Holt', description: 'Keeps the lighthouse. [Read more](https://example.com/bram?x=1), or [this computer](http://localhost:9/x).', friends: [id(1)] }],
  ['character', { id: id(3), name: 'Cleo Marsh', description: 'Sails at night.', location: id(10) }],
  ['location', { id: id(10), name: 'Saltmere', description: 'A harbour town.' }],
  ['construct', { id: id(20), name: 'Around Ada', supertype: 'Lens', characters: [id(1)], x_lens: { depth: 1 } }],
  ['narrative', { id: id(30), name: 'The Log', supertype: 'Book', story: 'How it began.', characters: [id(1)] }],
];
export function writeWorld(folder: string, worldId: string, name: string, elements = ELEMENTS, world: Record<string, unknown> = {}): string {
  mkdirSync(folder, { recursive: true });
  for (const [type, el] of elements) {
    mkdirSync(join(folder, 'elements', type), { recursive: true });
    writeFileSync(join(folder, 'elements', type, `${el.name.toLowerCase().replace(/ /g, '-')}--${el.id.slice(-8)}.json`), JSON.stringify({ type, ...el }, null, 2) + '\n');
  }
  writeFileSync(join(folder, 'world.json'), JSON.stringify({ id: worldId, name, ...world }, null, 2) + '\n');
  return folder;
}

/** A window's tabs: one pressed, and the page of each tool. */
export interface Tabs { press(tab: string): Promise<void>; lens(ms?: number): Promise<Page>; mapper(): Promise<Page>; tangle(): Promise<Page>; planted(): Promise<Page>; game(): Promise<Page> }
export const tabsOf = (w: Win): Tabs => ({
  async press(tab) { await w.chrome.locator(`#row [role="tab"][data-v="${tab}"]`).click(); },
  lens: (ms) => toolPage(w, LENS, ms),
  mapper: () => toolPage(w, MAPPER),
  tangle: () => toolPage(w, TANGLE),
  planted: () => toolPage(w, PLANTED),
  game: () => toolPage(w, GAME),
});
/** The window, its home folder holding these worlds, each opened in Atlas by its folder's name. */
export interface At extends Tabs { w: Win; home: string; open(folder: string): Promise<string> }
export async function start(name: string, worlds: Record<string, (folder: string) => void>, extra: Record<string, string> = {}): Promise<At> {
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
    ...tabsOf(w),
  };
}

/**
 * The tool's page. Making a web view takes what the computer gives it: 0.3 s as a rule, and 13 s and more on
 * one under another program's load, where the app's own start takes as long. So the wait is the launch's own,
 * a slow one is said, and one that never comes ends with what the row and the shell say of it.
 */
export async function toolPage(w: Win, origin: string, ms = PORT_MAX_MS): Promise<Page> {
  const from = Date.now();
  while (Date.now() - from < ms) {
    // their own browser; the other two views' as well, for a build that puts the tools there
    for (const p of [...((await toolsBrowser([LENS, TANGLE, GAME].includes(origin) ? TOOLS_PORT : MAPPER_PORT))?.contexts() ?? []), ...w.app.browser.contexts()].flatMap((c) => c.pages())) if (p.url().startsWith(origin) && !p.isClosed()) {
      if (Date.now() - from > 5000) console.log(`the tool's page came ${Date.now() - from} ms after the press: a slow one, not a lost one`);
      return p;
    }
    await sleep(50);
  }
  const { tab, opening } = await panelState(w.chrome);
  throw new Error(`no page at ${origin} over the debugging port: ${JSON.stringify({ tab, opening, met: await w.chrome.evaluate(() => [...(window as any).__owMetCodes]), row: await w.chrome.locator('#row').innerText() })}`);
}
/**
 * Which of the two views on the rectangle are shown, the tool's (on top) and Atlas's, read from outside:
 * a page reached over the debugging port calls itself visible whatever its view is.
 */
export async function shown(at: At): Promise<string> {
  const { rect } = await panelState(at.w.chrome);
  const on = viewRects(windowHandle(at.w.app.pid)).views.filter((v) => v.x === rect.x && v.y === rect.y && v.w === rect.width && v.h === rect.height);
  if (on.length !== 2) return `${on.length} views on the rectangle`;
  return on.map((v, i) => (v.shown ? ['tool', 'atlas'][i] : '')).filter(Boolean).join(' and ');
}
export const isShown = (at: At, which: 'tool' | 'atlas') => expect.poll(() => shown(at), { timeout: PORT_MAX_MS }).toBe(which);
export const tabOf = async (at: At) => (await panelState(at.w.chrome)).tab as string;

/** When a tab that is not on is pressed next, and when the row has marked it: watched for from now on. */
export const markOf = (at: At, tab: string) => at.w.chrome.evaluate((t) => new Promise<{ from: number; at: number }>((res) => {
  const el = document.querySelector<HTMLElement>(`#row [data-v="${t}"]`)!;
  let from = 0;
  el.addEventListener('click', () => { from = Date.now(); }, { capture: true, once: true });
  const o = new MutationObserver(() => { if (el.getAttribute('aria-selected') === 'true') { o.disconnect(); requestAnimationFrame(() => res({ from, at: Date.now() })); } });
  o.observe(el, { attributes: true });
}), tab);

/** What each listener leaves with its answer, to be told by when it is asked again. */
export const COOKIE = 'met=before';
/** An address on this computer that writes down each request and each connection made to it; `https` with a certificate of its own. */
export async function listener(secure: boolean, answer?: (url: string) => { status?: number; headers: Record<string, string>; body?: Buffer }) {
  const heard: Array<{ url: string; referer?: string; origin?: string; cookie?: string }> = [];
  const at = { heard, connected: 0, site: '', close: () => { server.close(); server.closeAllConnections(); } };
  const hear = (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => {
    heard.push({ url: req.url!, referer: req.headers.referer, origin: req.headers.origin, cookie: req.headers.cookie });
    const a = answer?.(req.url!) ?? { headers: {}, body: Buffer.from('x') };
    res.writeHead(a.status ?? 200, { 'Access-Control-Allow-Origin': '*', 'Set-Cookie': COOKIE + '; Secure; SameSite=None; Path=/', ...a.headers }).end(a.body);
  };
  const server = secure ? createSecureServer(ownCertificate(), hear) : createServer(hear);
  server.on('connection', () => { at.connected++; });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  at.site = `${secure ? 'https' : 'http'}://127.0.0.1:${(server.address() as { port: number }).port}`;
  return at;
}
/** The page's browser takes a certificate nobody vouches for, so what an https address does not hear, the shell and the page's policy kept from it. */
export async function takeAnyCertificate(p: Page) {
  const cdp = await p.context().newCDPSession(p);
  await cdp.send('Security.setIgnoreCertificateErrors', { ignore: true });
}
