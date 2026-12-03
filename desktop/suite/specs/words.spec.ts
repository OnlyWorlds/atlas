/**
 * P11 (no sentence names a browser as the app's place) and P17 (no browser's storage door), read
 * in the test build as a person reads it: each place's innerText, its folds opened, its titles
 * and labels. A line that holds a word of P11's list is red unless it is "your browser" or the
 * word in another sense (Atlas's own tabs, the Tab key, an image's edge). P11 (b), the bundle's
 * string literals, is `scripts/browser-words.mjs`, run here on both builds.
 */
import { test, expect, type Page } from 'playwright/test';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { launchApp, type App } from '../lib/app';
import { DESKTOP } from '../lib/launch-md';
import { freshAtlas, makeFolderWorld } from '../lib/world';

test.describe.configure({ mode: 'serial' });
test.setTimeout(240_000);

const LIST = /\b(browsers?|browser's|tabs?|site|sites|site's|site data|web ?pages?|private (browsing|window)|install prompt|chrome|edge|firefox|safari|brave|webview2?)\b/i;
/** The word in another sense, or the person's own browser (P11's allowed hits). */
const OTHER_SENSE: RegExp[] = [
  /\byour browser\b/i,
  /\b(the )?(Worlds|OnlyWorlds|Web|Context|map|Maps|Elements|Graph|Writing|Settings)( room's)? tab\b/i,
  /\bTab\b(-| key| to | links| completes|-links)/, /\bShift-Tab\b/, /\bhover \+ Tab\b/i, /\bTAB\b/,
  /\bedge colou?r\b/i, /\bedges?\b.*\b(graph|link|line)s?\b/i,
  /\bworld browser and editor\b/i,
];

async function shown(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    for (const d of document.querySelectorAll('details')) (d as HTMLDetailsElement).open = true;
    const out = (document.body.innerText || '').split(/\n+/);
    for (const el of document.querySelectorAll('[title], [aria-label], [placeholder]')) {
      for (const a of ['title', 'aria-label', 'placeholder']) { const v = el.getAttribute(a); if (v) out.push(v); }
    }
    return out.map(s => s.trim()).filter(Boolean);
  });
}
const red = (lines: string[]) => lines.filter(l => LIST.test(l) && !OTHER_SENSE.some(r => r.test(l)));

let app: App;
let worldId = '';
test.beforeAll(async () => { app = await launchApp(); });
test.afterAll(async () => { await app?.close().catch(() => app.kill()); });

test('P11 (a): the first screen, before any world', async () => {
  await freshAtlas(app.page);
  const lines = await shown(app.page);
  expect(red(lines), lines.join('\n')).toEqual([]);
});

test('P11 (a): a folder world: its home, the sidebar, the right pane, and every Settings tab', async () => {
  ({ worldId } = await makeFolderWorld(app.page, 'Read World'));
  const places = [`#/w/${worldId}`, ...['general', 'onlyworlds', 'storage', 'elements', 'maps', 'world', 'writing', 'context'].map(t => `#/w/${worldId}/settings/${t}`)];
  const found: Record<string, string[]> = {};
  for (const h of places) {
    await app.page.evaluate((x) => { location.hash = x; }, h);
    await app.page.waitForTimeout(1200);
    const r = red(await shown(app.page));
    if (r.length) found[h] = r;
  }
  expect(found).toEqual({});
});

test('P11 (a): the help overlay', async () => {
  await app.page.evaluate((id) => { location.hash = `#/w/${id}`; }, worldId);
  await app.page.waitForTimeout(800);
  await app.page.keyboard.press('?');
  await app.page.waitForTimeout(1200);
  expect(red(await shown(app.page))).toEqual([]);
  await app.page.keyboard.press('Escape');
});

test('P17: Settings, Storage has no Ask row and no Firefox note; the permission doors are not shown', async () => {
  await app.page.evaluate((id) => { location.hash = `#/w/${id}/settings/storage`; }, worldId);
  await app.page.waitForTimeout(1200);
  expect(await app.page.locator('[data-action="ask-persist"], [data-role="browser-persist-actions"], [data-role="browser-persist-note"], [data-role="browser-persisted"]').count()).toBe(0);
  const text = (await shown(app.page)).join('\n');
  expect(text).not.toMatch(/Firefox|Ask the browser/i);
  expect(text).not.toMatch(/choose Allow|Allow access|Re-link/i);
  // the permission a folder world needs is never asked: its handle answers granted at every start (restart.spec.ts: no dialog)
  expect(await app.page.evaluate(async () => {
    const h = await (window as any).showDirectoryPicker();
    return [await h.queryPermission({ mode: 'readwrite' }), await h.requestPermission({ mode: 'readwrite' })].join(',');
  })).toBe('granted,granted');
});

test('P17: persist() is absent from the shell builds\' code', () => {
  for (const kind of ['test', 'shipped']) {
    const dir = join(DESKTOP, 'out', `web-${kind}`, 'assets');
    const hits = readdirSync(dir).filter(f => f.endsWith('.js')).filter(f => /\.persist\(\)|storage\.persist\b|\.persist\?\.\(/.test(readFileSync(join(dir, f), 'utf8')));
    expect(hits, `${kind}: files calling navigator.storage.persist()`).toEqual([]);
  }
});

test('P11 (b): every string literal of both shell bundles that holds a word of the list is judged', () => {
  for (const kind of ['test', 'shipped']) {
    const r = spawnSync('node', [join(DESKTOP, 'scripts', 'browser-words.mjs'), kind], { encoding: 'utf8' });
    console.log(r.stdout.split('\n').slice(0, 30).join('\n'));
    expect(r.status, `${kind}: literals not judged`).toBe(0);
  }
});
