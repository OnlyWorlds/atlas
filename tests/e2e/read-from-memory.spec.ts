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
const [EDMOND, FARIA, CHATEAU, MAP, PIN, CHAPTER, UNSIZED] = [1, 2, 3, 4, 5, 6, 7].map(id);
const LATE_PICTURE = 'https://media.onlyworlds.com/e2e-read-from-memory-late.svg';
const TOKEN = 'ow_a_e2e0read00token0000000000000000000000000';
const PICTURE = 'https://media.onlyworlds.com/e2e-read-from-memory.svg';
const at = { created_at: T, updated_at: T };
const LISTS: Record<string, Array<Record<string, unknown> & { id: string }>> = {
  character: [
    { id: EDMOND, type: 'character', name: 'Edmond Dantes', description: 'A sailor of nineteen.', location: CHATEAU, friends: [FARIA], ...at },
    { id: FARIA, type: 'character', name: 'Abbe Faria', description: 'He digs.', location: CHATEAU, ...at },
  ],
  location: [{ id: CHATEAU, type: 'location', name: 'Chateau d If', ...at }],
  map: [
    { id: MAP, type: 'map', name: 'The bay of Marseille', image_url: PICTURE, width: 800, height: 600, ...at },
    { id: UNSIZED, type: 'map', name: 'No size written', image_url: LATE_PICTURE, ...at },
  ],
  pin: [{ id: PIN, type: 'pin', name: 'If', map: MAP, element_type: 'location', element_id: CHATEAU, x: 300, y: 200, ...at }],
  narrative: [{ id: CHAPTER, type: 'narrative', name: 'Chapter 1', supertype: 'Chapter', story: 'The Pharaon came in.', ...at }],
};
const READ_LINE = 'Open to read. Nothing is kept in this window.';
const askLine = (name: string) => `Open "${name}" to read? This window keeps nothing, so it is gone when you close the tab.`;

async function playKeel(page: Page, opts: { late?: Promise<void>; own?: 'public' | 'private' } = {}): Promise<string[]> {
  const asked: string[] = [];
  const picture = { contentType: 'image/svg+xml', headers: { 'Access-Control-Allow-Origin': '*' }, body: '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="#357"/></svg>' };
  await page.route(PICTURE, r => r.fulfill(picture));
  await page.route(LATE_PICTURE, async r => { await opts.late; await r.fulfill(picture).catch(() => {}); });
  await page.route(`${V2}/**`, async (route) => {
    const url = new URL(route.request().url());
    asked.push(`${route.request().method()} ${url.pathname}`);
    const [type, one] = url.pathname.replace('/api/v2', '').split('/').filter(Boolean);
    const world = url.searchParams.get('world');
    if (type === 'account') return route.fulfill({ json: one ? { data: opts.own ? [{ id: W1, name: 'Monte Cristo', role: 'owner', public_read: opts.own === 'public', keys: [] }] : [] } : { username: 'wren' } });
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
  // Safari's engine calls a word of the page's viewport line it doesn't know an error, on every page.
  page.on('console', m => { if (m.type() === 'error' && !/^Viewport argument key /.test(m.text())) out.push(m.text()); });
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
  await expect(page.locator('.ow-toast')).toContainText('Atlas opens it in a normal window, to read.');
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
  await expect.poll(() => worldsHere(page)).toEqual({ rows: [`read-${W2}`], active: `read-${W2}`, elements: 7 });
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

test('@private notes on a world that is only read are never said to be saved', async ({ page }) => {
  const errors = faults(page);
  await playKeel(page);
  await page.goto(`/#/open/${W1}`);
  await ask(page).locator('[data-action="open"]').click();
  await expect(page.locator('[data-role="copy-note"]')).toHaveText(READ_LINE);

  // Notes may be typed, and are never said to be saved.
  await page.locator('[data-action="open-notes"]').click();
  const status = page.locator('[data-modal="notes-overlay"] [data-role="status"]');
  await expect(status).toHaveText('Not kept: this window keeps nothing. Copy what you want to keep.');
  await page.locator('.atlas-notes-textarea').fill('a thought of mine');
  await page.waitForTimeout(900); // past the notes' own save
  await expect(status).toHaveText('Not kept: this window keeps nothing. Copy what you want to keep.');
  await page.keyboard.press('Escape');

  expect(await kept(page)).not.toContain('a thought of mine');
  expect(errors).toEqual([]);
});

test('@private while a world is only read, nothing is offered that could only be refused', async ({ page }) => {
  await playKeel(page);
  await page.goto(`/#/open/${W1}`);
  await ask(page).locator('[data-action="open"]').click();
  await expect(page.locator('[data-role="copy-note"]')).toHaveText(READ_LINE);
  await page.locator('[data-action="mode-worlds"]').click();
  await expect(page.locator(`.atlas-list [data-world-id="read-${W1}"]`).first()).toBeVisible();
  await expect(page.locator('[data-role="fav-toggle"]')).toHaveCount(0);
  await go(page, `#/w/read-${W1}/settings/general`);
  await expect(page.locator('.atlas-settings-version')).toBeVisible();
  await expect(page.locator('[data-action="explore-demo"], [data-action="replay-tour"]')).toHaveCount(0);
  await go(page, `#/w/read-${W1}/import`);
  await expect(page.locator('[data-role="export"]')).toContainText("The file holds the world's elements.");
  await expect(page.locator('.atlas-room-tab[data-tab="in"]')).toBeHidden();
  await expect(page.locator('.atlas-import-room')).not.toContainText('in this browser');

  await go(page, `#/w/read-${W1}/settings/general`);
  await expect(page.locator('.atlas-settings')).toContainText('This window keeps nothing, so a public world opens here only to read.');
  await expect(page.locator('.atlas-settings')).not.toContainText('in this browser');
  await nothingOfItKept(page);
});

test('@private a link to another element of the world being read lands on it', async ({ page }) => {
  const errors = faults(page);
  await playKeel(page);
  await page.goto(`/#/open/${W1}`);
  await ask(page).locator('[data-action="open"]').click();
  await expect(page.locator('[data-role="copy-note"]')).toHaveText(READ_LINE);
  await go(page, `#/open/${W1}/element/${FARIA}`);
  await expect(page.locator('.atlas-element-name').first()).toContainText('Abbe Faria');
  await page.waitForTimeout(500);
  expect(new URL(page.url()).hash).toBe(`#/w/read-${W1}/element/${FARIA}`);
  await nothingOfItKept(page);
  expect(errors).toEqual([]);
});

test('@private a picture that arrives after one has left leaves nothing either', async ({ page }) => {
  let arrive = (): void => {};
  await playKeel(page, { late: new Promise<void>(r => { arrive = r; }) });
  await page.goto(`/#/open/${W1}`);
  await ask(page).locator('[data-action="open"]').click();
  await expect(page.locator('[data-role="copy-note"]')).toHaveText(READ_LINE);
  const wanted = page.waitForRequest(LATE_PICTURE);
  await go(page, `#/w/read-${W1}/map/${UNSIZED}`);
  await wanted;
  await go(page, '#/');
  await expect.poll(() => worldsHere(page)).toEqual({ rows: [], active: null, elements: 0 });
  const came = page.waitForResponse(LATE_PICTURE);
  arrive();
  await came;
  await page.waitForTimeout(800);
  await nothingOfItKept(page);
});

for (const own of ['public', 'private'] as const) {
  test(`@private signed in, one's own ${own} world ${own === 'public' ? 'opens to read' : 'is sent to a normal window'}`, async ({ page }) => {
    const asked = await playKeel(page, { own });
    await page.goto('/');
    await page.waitForSelector('.atlas-shell');
    await page.evaluate((token) => localStorage.setItem('atlas_worlds_registry', JSON.stringify({ version: 1, worlds: [], account_token: token, account_username: 'wren', saved_seq: Date.now() + 5 })), TOKEN);
    await page.goto('about:blank');
    await page.goto(`/#/open/${W1}`);
    if (own === 'public') {
      await expect(ask(page).locator('[data-role="line"]')).toHaveText(askLine('Monte Cristo'));
      await ask(page).locator('[data-action="open"]').click();
      await expect(page.locator('[data-role="copy-note"]')).toHaveText(READ_LINE);
      await nothingOfItKept(page);
    } else {
      await expect(page.locator('[data-modal="open-not-here"] [data-role="line"]')).toHaveText('This window keeps nothing, so this world cannot open here. Open the link in a normal window to sign in and open it.');
      await expect(page.locator('[data-modal]')).toHaveCount(1);
    }
    expect(asked.every(a => a.startsWith('GET '))).toBe(true); // no key is made
  });
}

/** `createWritable` as a browser that is full from a press on `__fill` on: `after` more writes pass, and the next waits for `__say` before it fails. */
const fillsUp = (page: Page, after: number) => page.addInitScript((n) => {
  const real = FileSystemFileHandle.prototype.createWritable;
  let left = Infinity;
  const said = new Promise<void>(r => { (window as any).__say = r; });
  (window as any).__fill = () => { left = n; };
  FileSystemFileHandle.prototype.createWritable = async function (...a: any) {
    if (left-- > 0) return real.apply(this, a);
    if (n > 0) await said;
    throw new DOMException('full', 'QuotaExceededError');
  };
}, after);

test('storage that is full at Open leaves the world open to read, and says so', async ({ page }) => {
  await playKeel(page);
  await fillsUp(page, 0);
  await page.goto(`/#/open/${W1}/element/${FARIA}`);
  await expect(ask(page).locator('[data-role="line"]')).toContainText('Open a view-only copy of "Monte Cristo" in this browser?');
  await page.evaluate(() => (window as any).__fill());
  await ask(page).locator('[data-action="open"]').click();
  await expect(page.locator('.ow-toast', { hasText: 'it is open to read. Nothing is kept' })).toBeVisible();
  await expect.poll(() => new URL(page.url()).hash).toBe(`#/w/read-${W1}/element/${FARIA}`);
  await expect(page.locator('.atlas-element-name').first()).toContainText('Abbe Faria');
  await expect(page.locator('.ow-toast', { hasText: 'storage for Atlas is full' })).toHaveCount(0);
  expect((await worldsHere(page)).rows).toEqual([`read-${W1}`]);
});

test('storage that fills up once the copy is open leaves its row, with the note typed meanwhile', async ({ page }) => {
  await playKeel(page);
  await fillsUp(page, 4);
  await page.goto(`/#/open/${W1}`);
  await ask(page).waitFor();
  await page.evaluate(() => (window as any).__fill());
  await ask(page).locator('[data-action="open"]').click();
  await expect(page.locator('[data-role="copy-note"]')).toContainText('A view-only copy');
  await page.locator('[data-action="open-notes"]').click();
  await page.locator('.atlas-notes-textarea').fill('a thought of mine');
  await page.locator('.atlas-notes-textarea').blur();
  await page.evaluate(() => (window as any).__say());
  await expect(page.locator('.ow-toast', { hasText: 'was not kept in this browser' })).toBeVisible();
  await expect(page.locator('.ow-toast', { hasText: 'open to read' })).toHaveCount(0);
  const rows = await page.evaluate(() => JSON.parse(localStorage.getItem('atlas_worlds_registry')!).worlds.map((w: any) => ({ name: w.name, notes: w.notes, cleared: !!w.cleared_at })));
  expect(rows).toEqual([{ name: 'Monte Cristo', notes: 'a thought of mine', cleared: true }]);
});

test('storage that never answers holds up neither the ask nor Open', async ({ page }) => {
  await playKeel(page);
  await page.addInitScript(() => { navigator.storage.getDirectory = () => new Promise(() => {}); });
  await page.goto(`/#/open/${W1}/element/${FARIA}`);
  await page.waitForSelector('.atlas-shell');
  await expect(ask(page).locator('[data-role="line"]')).toBeVisible({ timeout: 3_500 });
  await ask(page).locator('[data-action="open"]').click();
  await expect(page.locator('.atlas-element-name').first()).toContainText('Abbe Faria', { timeout: 15_000 });
  await expect(page.locator('.ow-toast', { hasText: 'it is open to read. Nothing is kept' })).toBeVisible();
  expect((await worldsHere(page)).rows).toEqual([`read-${W1}`]);
});

test('a world whose folder the boot finds late opens as it is, no second copy beside it', async ({ page }) => {
  await playKeel(page);
  await page.goto('/');
  await page.waitForSelector('.atlas-shell');
  // One's own world, linked, in this browser's storage; its row and the spare copy of the list are lost.
  await page.evaluate(async ({ w, person, t }) => {
    const dir = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('browser-worlds', { create: true })).getDirectoryHandle('monte-cristo-own', { create: true });
    const put = async (d: FileSystemDirectoryHandle, name: string, v: unknown) => { const f = await (await d.getFileHandle(name, { create: true })).createWritable(); await f.write(JSON.stringify(v)); await f.close(); };
    await put(await (await dir.getDirectoryHandle('elements', { create: true })).getDirectoryHandle('character', { create: true }), 'edmond.json', { id: person, type: 'character', name: 'Edmond Dantes', created_at: t, updated_at: t });
    await put(dir, 'world.json', { id: 'b1b1b1b1-1111-4111-8111-111111111111', name: 'Monte Cristo', api: { world_id: w, api_key: 'ow_r_' + 'R'.repeat(32), read_only: true } });
    localStorage.clear();
    await new Promise<void>(r => { const q = indexedDB.deleteDatabase('atlas-registry-copy'); q.onsuccess = q.onerror = q.onblocked = () => r(); });
  }, { w: W1, person: EDMOND, t: T });
  await page.addInitScript(() => {
    const real = navigator.storage.getDirectory.bind(navigator.storage);
    const open = new Promise<void>(r => { (window as any).__answer = r; });
    navigator.storage.getDirectory = async () => { await open; return real(); };
  });
  await page.goto('about:blank');
  await page.goto(`/#/open/${W1}/element/${EDMOND}`);
  await expect(ask(page).locator('[data-role="line"]')).toBeVisible();
  await ask(page).locator('[data-action="open"]').click();
  await page.waitForTimeout(2_500); // longer than the ask waits: slow storage is still waited for
  await page.evaluate(() => (window as any).__answer());
  await expect(page.locator('.atlas-element-name').first()).toContainText('Edmond Dantes');
  const rows = await page.evaluate(() => (window as any).__atlasTestApi.getState().registry.worlds.map((w: any) => ({ where: w.where, linked: w.api?.world_id, copy: !!w.copy_of })));
  expect(rows).toEqual([{ where: 'browser', linked: W1, copy: false }]);
});

test('@private a public world of one\'s own pressed on the first screen opens to read', async ({ page }) => {
  await playKeel(page, { own: 'public' });
  await page.goto('/');
  await page.waitForSelector('.atlas-shell');
  await page.evaluate((token) => localStorage.setItem('atlas_worlds_registry', JSON.stringify({ version: 1, worlds: [], account_token: token, account_username: 'wren', saved_seq: Date.now() + 5 })), TOKEN);
  await page.goto('about:blank');
  await page.goto('/');
  await page.locator(`[data-landing-world-id="${W1}"]`).click();
  await expect(ask(page).locator('[data-role="line"]')).toHaveText(askLine('Monte Cristo'));
  await ask(page).locator('[data-action="open"]').click();
  await expect(page.locator('[data-role="copy-note"]')).toHaveText(READ_LINE);
});
