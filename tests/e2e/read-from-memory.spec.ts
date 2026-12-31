/**
 * A public world where the browser keeps nothing (conv. 188): a private window
 * asks to open it to read, opens it from memory with its pages, its Map and its
 * Web, and leaves nothing of it in localStorage, IndexedDB or the caches; a
 * reload is the same ask; the bare address is the front page again. keel is
 * played as its public reader answers.
 */
import { test, expect, type Page } from './engine';

const V2 = 'https://www.onlyworlds.com/api/v2';
const W1 = '721d154b-43f3-4cc1-b7b4-7ea2b83c401e';
const W2 = '821d154b-43f3-4cc1-b7b4-7ea2b83c401e';
const T = '2026-11-06T10:00:00.000Z';
const id = (n: number) => `01a1b17c-0000-7000-8000-00000000000${n}`;
const [EDMOND, FARIA, CHATEAU, MAP, PIN, CHAPTER] = [1, 2, 3, 4, 5, 6].map(id);
const PICTURE = 'https://media.onlyworlds.com/e2e-read-from-memory.svg';
const at = { created_at: T, updated_at: T };
const LISTS: Record<string, Array<Record<string, unknown> & { id: string }>> = {
  character: [
    { id: EDMOND, type: 'character', name: 'Edmond Dantes', description: 'A sailor of nineteen.', location: CHATEAU, friends: [FARIA], ...at },
    { id: FARIA, type: 'character', name: 'Abbe Faria', description: 'He digs.', location: CHATEAU, ...at },
  ],
  location: [{ id: CHATEAU, type: 'location', name: 'Chateau d If', ...at }],
  map: [{ id: MAP, type: 'map', name: 'The bay of Marseille', image_url: PICTURE, width: 800, height: 600, ...at }],
  pin: [{ id: PIN, type: 'pin', name: 'If', map: MAP, element_type: 'location', element_id: CHATEAU, x: 300, y: 200, ...at }],
  narrative: [{ id: CHAPTER, type: 'narrative', name: 'Chapter 1', supertype: 'Chapter', story: 'The Pharaon came in.', ...at }],
};
const READ_LINE = 'Open to read. Nothing is kept in this window.';
const askLine = (name: string) => `Open "${name}" to read? This window keeps nothing, so it is gone when you close the tab.`;

async function playKeel(page: Page): Promise<string[]> {
  const asked: string[] = [];
  await page.route(PICTURE, r => r.fulfill({ contentType: 'image/svg+xml', headers: { 'Access-Control-Allow-Origin': '*' }, body: '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="#357"/></svg>' }));
  await page.route(`${V2}/**`, async (route) => {
    const url = new URL(route.request().url());
    asked.push(`${route.request().method()} ${url.pathname}`);
    const [type, one] = url.pathname.replace('/api/v2', '').split('/').filter(Boolean);
    const world = url.searchParams.get('world');
    if (type === 'world') {
      const types = Object.fromEntries(Object.entries(LISTS).map(([k, v]) => [k, v.length]));
      return route.fulfill({ json: { id: world, name: world === W1 ? 'Monte Cristo' : 'The Second World', public_read: true, ...at, counts: { total: Object.values(types).reduce((a, b) => a + b, 0), types } } });
    }
    const data = LISTS[type] ?? [];
    if (one) return route.fulfill({ json: data.find(e => e.id === one) ?? {} });
    return route.fulfill({ json: { data, has_more: false, next_cursor: null } });
  });
  return asked;
}

/** Everything this origin holds that outlives the tab, as one text. */
function kept(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const out: unknown[] = [Object.entries({ ...localStorage })];
    const dbs = await indexedDB.databases().catch(() => []);
    for (const { name } of dbs) {
      const db = await new Promise<IDBDatabase>((ok, no) => { const r = indexedDB.open(name!); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
      for (const store of db.objectStoreNames) {
        const all = (what: 'getAll' | 'getAllKeys') => new Promise((ok, no) => { const r = db.transaction(store).objectStore(store)[what](); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
        out.push([name, store, await all('getAllKeys'), await all('getAll')]);
      }
      db.close();
    }
    for (const c of await caches.keys().catch(() => [])) out.push([c, (await (await caches.open(c)).keys()).map(r => r.url)]);
    return JSON.stringify(out);
  });
}

async function nothingOfItKept(page: Page): Promise<void> {
  const all = await kept(page);
  for (const word of [W1, W2, 'Monte Cristo', 'The Second World', 'read-', '01a1b17c-0000', 'Marseille']) expect(all, word).not.toContain(word);
}

const ask = (page: Page) => page.locator('[data-modal="public-ask"]');
const go = (page: Page, hash: string) => page.evaluate(h => { location.hash = h; }, hash);
const worldsHere = (page: Page) => page.evaluate(() => {
  const s = (window as any).__atlasTestApi.getState();
  return { rows: s.registry.worlds.map((w: any) => w.id), active: s.active?.worldId ?? null, elements: s.data.elements.length };
});

/** A window that refuses storage where the engine under test does not by itself. */
const refuseStorage = (page: Page) => page.addInitScript(() => {
  navigator.storage.getDirectory = () => Promise.reject(new DOMException('no', 'SecurityError'));
});

function faults(page: Page): string[] {
  const out: string[] = [];
  page.on('pageerror', e => out.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') out.push(m.text()); });
  return out;
}

test('@private a public world opens to read from memory, and nothing of it is kept', async ({ page }) => {
  test.slow(); // three loads of the app in Firefox
  const errors = faults(page);
  const asked = await playKeel(page);
  await page.goto(`/#/open/${W1}/element/${EDMOND}`);
  await expect(ask(page).locator('[data-role="line"]')).toHaveText(askLine('Monte Cristo'));
  // Signing in leads to the world as one's own, which this window could not keep.
  await expect(ask(page).locator('[data-action="sign-in"]')).toHaveCount(0);
  await expect(page.locator('.atlas-landing-note')).toContainText('no world can be kept here');
  await ask(page).locator('[data-action="open"]').click();

  await expect(page.locator('.atlas-element-name').first()).toContainText('Edmond Dantes');
  await expect(page.locator('.ow-toast')).toHaveCount(0);
  expect(new URL(page.url()).hash).toBe(`#/w/read-${W1}/element/${EDMOND}`);

  // The sidebar names it, with no door beside it that could only refuse.
  await page.locator('[data-action="mode-worlds"]').click();
  await expect(page.locator(`.atlas-list [data-world-id="read-${W1}"]`).first()).toContainText('Monte Cristo');
  await expect(page.locator('.atlas-worlds-header [data-action]')).toHaveCount(0);

  // Its Map, picture and all.
  await go(page, `#/w/read-${W1}/map/${MAP}`);
  await expect(page.locator('.leaflet-image-layer').first()).toBeVisible();

  // Home and Settings say what it is; the one way to keep it is its download.
  await go(page, `#/w/read-${W1}`);
  await expect(page.locator('[data-role="copy-note"]')).toHaveText(READ_LINE);
  await expect(page.locator('.atlas-sync-pill')).toHaveAttribute('title', READ_LINE);
  await go(page, `#/w/read-${W1}/settings/world`);
  await expect(page.locator('[data-role="stored-in"]')).toHaveText(READ_LINE);
  for (const gone of ['delete-world', 'move-to-folder', 'delete-browser-world', 'make-online']) {
    await expect(page.locator(`.atlas-settings [data-action="${gone}"]`)).toHaveCount(0);
  }
  const file = page.waitForEvent('download');
  await page.locator('.atlas-settings [data-action="download-world"]').click();
  expect((await file).suggestedFilename()).toContain('monte-cristo');
  await nothingOfItKept(page);

  // A reload on an element's page: the same ask, one press to the same page.
  await go(page, `#/w/read-${W1}/element/${FARIA}`);
  await expect(page.locator('.atlas-element-name').first()).toContainText('Abbe Faria');
  await page.reload();
  await expect(ask(page).locator('[data-role="line"]')).toHaveText(askLine('Monte Cristo'));
  await nothingOfItKept(page);
  await ask(page).locator('[data-action="open"]').click();
  await expect(page.locator('.atlas-element-name').first()).toContainText('Abbe Faria');

  // The bare address is the front page, and the memory is let go.
  await go(page, '#/');
  await expect(page.locator('.atlas-landing-note')).toContainText('no world can be kept here');
  expect(await worldsHere(page)).toEqual({ rows: [], active: null, elements: 0 });
  await nothingOfItKept(page);
  expect(asked.every(a => a.startsWith('GET '))).toBe(true);
  expect(errors).toEqual([]);
});

test('@private another public world takes the place of the one being read', async ({ page }) => {
  const errors = faults(page);
  await playKeel(page);
  await page.goto(`/#/open/${W1}`);
  await ask(page).locator('[data-action="open"]').click();
  await expect(page.locator('[data-role="copy-note"]')).toHaveText(READ_LINE);
  await go(page, `#/w/read-${W1}/map/${MAP}`);
  await expect(page.locator('.leaflet-image-layer').first()).toBeVisible();

  // Not now leaves the first as it was, its address too.
  await go(page, `#/open/${W2}`);
  await expect(ask(page).locator('[data-role="line"]')).toHaveText(askLine('The Second World'));
  await ask(page).locator('[data-action="not-now"]').click();
  expect(new URL(page.url()).hash).toBe(`#/w/read-${W1}`);
  expect((await worldsHere(page)).active).toBe(`read-${W1}`);

  await go(page, `#/open/${W2}`);
  await ask(page).locator('[data-action="open"]').click();
  await expect(page.locator('.atlas-home-world-name')).toContainText('The Second World');
  await expect.poll(() => worldsHere(page)).toEqual({ rows: [`read-${W2}`], active: `read-${W2}`, elements: 6 });
  expect(await page.evaluate(() => (window as any).__atlasTestApi.getState().ui.rightTabs.filter((t: any) => t.kind === 'map').length)).toBe(0);

  // Back to the first: gone from memory, so its address asks again.
  await go(page, `#/w/read-${W1}/element/${EDMOND}`);
  await expect(ask(page).locator('[data-role="line"]')).toHaveText(askLine('Monte Cristo'));
  await nothingOfItKept(page);
  expect(errors).toEqual([]);
});

test('where a folder can still keep a world, the ask keeps its Sign in', async ({ page }) => {
  await playKeel(page);
  await refuseStorage(page);
  await page.goto(`/#/open/${W1}`);
  await expect(ask(page).locator('[data-role="line"]')).toHaveText(askLine('Monte Cristo'));
  await expect(ask(page).locator('[data-action="sign-in"]')).toBeVisible();
  await ask(page).locator('[data-action="open"]').click();
  await expect(page.locator('[data-role="copy-note"]')).toHaveText(READ_LINE);
  await nothingOfItKept(page);
});
