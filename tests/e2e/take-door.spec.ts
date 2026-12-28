/**
 * A world handed over in Atlas's own link (`#/take/<world file>`): a page on
 * another site, shaped as onlyworlds.com's create space, opens Atlas from a
 * click with `noopener` and the world file in base64url after the `#`. Atlas
 * takes it out of the address at once, asks one question that names the world,
 * and opens it as a new world of the person's own under a fresh id.
 * Chromium answers the where-question, each row picked explicitly: this
 * browser, and the folder with no home folder set (the question, the home-
 * folder dialog, the system picker). Firefox (no folder picker) answers the
 * card. The control, run by hand against the build before this door: Atlas
 * shows the welcome and the link stays in the address.
 */
import { test, expect, type BrowserContext, type Page } from './engine';
import { zipSync, strToU8 } from 'fflate';

const FRONT = 'https://front.example.test/create/';
const FILE_WORLD_ID = '0192a000-aaaa-7bbb-8ccc-0000000000f1';
const MIRA = '0192a000-aaaa-7bbb-8ccc-0000000000a1';
const j = (v: unknown) => JSON.stringify(v, null, 2) + '\n';
/** The world's name as the door shows it: bidi-isolated (FSI, PDI). */
const SHOWN = '\u2068Front World\u2069';

const SHEET = '0192a000-aaaa-7bbb-8ccc-0000000000b1';
/** The front's file: a world folder zipped, as the SDK's writer makes it; `map`: with one Map in it, as a drawn island has. */
function worldFile(map = false): Uint8Array {
  return zipSync({
    'front-world/world.json': strToU8(j({ id: FILE_WORLD_ID, name: 'Front World', producer: { tool: 'front', version: '1' } })),
    ...(map ? { 'front-world/elements/map/the-sheet--000000b1.json': strToU8(j({ id: SHEET, name: 'The sheet', width: 800, height: 600 })) } : {}),
    'front-world/elements/character/mira-salt--000000a1.json': strToU8(j({ id: MIRA, name: 'Mira Salt' })),
  });
}
const b64u = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** The front: one button that opens Atlas with the world in the link, `noopener`, as its Open in Atlas will. */
async function openFromFront(context: BrowserContext, baseURL: string, map = false): Promise<Page> {
  const link = `${baseURL}/#/take/${b64u(worldFile(map))}`;
  await context.route(FRONT, route => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><meta charset="utf-8"><title>Create</title>
      <button id="open">Open in Atlas</button>
      <script>document.getElementById('open').addEventListener('click', () => { window.open(${JSON.stringify(link)}, '_blank', 'noopener'); });</script>`,
  }));
  const front = await context.newPage();
  await front.goto(FRONT);
  const [atlas] = await Promise.all([context.waitForEvent('page'), front.click('#open')]);
  await atlas.waitForLoadState('domcontentloaded');
  return atlas;
}

/** What the take left: the address, the worlds, the open world's id in world.json and its elements. */
async function after(atlas: Page) {
  return atlas.evaluate(async () => {
    const api = (window as any).__atlasTestApi;
    const s = api.getState();
    const e = s.registry.worlds[0];
    return {
      hash: window.location.hash,
      n: s.registry.worlds.length,
      name: e?.name,
      key: e?.folder.handle_key as string,
      copy: e?.copy_of ?? null,
      active: s.active?.worldId === e?.id,
      metaId: s.active?.meta?.id as string,
      names: s.data.elements.map((x: { name: string }) => x.name),
    };
  });
}

test('Chromium: a click on another site opens the world in the link, this browser picked', async ({ context, baseURL }) => {
  const atlas = await openFromFront(context, baseURL!);
  const ask = atlas.locator('[data-modal="where-ask"]');
  await expect(ask).toBeVisible();
  // The link left the address before anything was asked.
  expect(new URL(atlas.url()).hash).toBe('#/');
  await expect(ask.locator('.atlas-modal-title')).toHaveText('Open a world from a link');
  await expect(ask.locator('[data-role="where-line"]')).toHaveText(`A link carries a world named "${SHOWN}". It opens as a new world of your own: choose where it lives.`);
  await ask.locator('input[name="where"][value="browser"]').check();
  await ask.locator('[data-action="go"]').click();
  await expect(atlas.locator('h1', { hasText: 'Front World' })).toBeVisible({ timeout: 15_000 });
  await expect(atlas.locator('.ow-toast', { hasText: `Opened "${SHOWN}" from the link. It lives in this browser, as a new world of your own.` })).toBeVisible();
  const got = await after(atlas);
  expect(got).toMatchObject({ n: 1, name: 'Front World', copy: null, active: true, names: ['Mira Salt'] });
  expect(got.hash).not.toContain('take');
  expect(got.metaId).not.toBe(FILE_WORLD_ID);
  expect(got.key).toBe(`world-${got.metaId}`);
  // A reload finds no link: nothing asked, one world.
  await atlas.reload();
  await atlas.waitForSelector('.atlas-shell');
  await expect(atlas.locator('[data-modal="where-ask"]')).toHaveCount(0);
  expect(await atlas.evaluate(() => (window as any).__atlasTestApi.getState().registry.worlds.length)).toBe(1);
});

test('Chromium: the folder answer with no home folder set asks for one, then the world lives there', async ({ context, baseURL }) => {
  const atlas = await openFromFront(context, baseURL!);
  const ask = atlas.locator('[data-modal="where-ask"]');
  await expect(ask).toBeVisible();
  await atlas.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await atlas.evaluate(async () => {
    (window as any).__atlasTestApi.setNextDirectory(await (await navigator.storage.getDirectory()).getDirectoryHandle('take-home', { create: true }));
  });
  await ask.locator('input[name="where"][value="folder"]').check();
  await ask.locator('[data-action="go"]').click();
  await atlas.locator('[data-modal="home-folder"] [data-action="choose"]').click();
  await expect(atlas.locator('.ow-toast', { hasText: `"${SHOWN}" now lives in a folder on your drive` })).toBeVisible({ timeout: 15_000 });
  const placed = await atlas.evaluate(async () => {
    const s = (window as any).__atlasTestApi.getState();
    const e = s.registry.worlds[0];
    const wrap = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('take-home')).getDirectoryHandle('onlyworlds-atlas');
    const meta = JSON.parse(await (await (await (await wrap.getDirectoryHandle(e.folder.folder_name)).getFileHandle('world.json')).getFile()).text());
    return { n: s.registry.worlds.length, where: e.where ?? null, metaId: meta.id, name: meta.name, names: s.data.elements.map((x: { name: string }) => x.name) };
  });
  expect(placed).toMatchObject({ n: 1, where: null, name: 'Front World', names: ['Mira Salt'] });
  expect(placed.metaId).not.toBe(FILE_WORLD_ID);
});

test('@firefox Firefox: a click on another site opens the world in the link from the card', async ({ context, baseURL }) => {
  const atlas = await openFromFront(context, baseURL!);
  const card = atlas.locator('[data-modal="take-ask"]');
  await expect(card).toBeVisible();
  expect(new URL(atlas.url()).hash).toBe('#/');
  await expect(card.locator('[data-role="line"]')).toHaveText(`A link carries a world named "${SHOWN}". It opens as a new world of your own, in this browser.`);
  await card.locator('[data-action="open"]').click();
  await expect(atlas.locator('h1', { hasText: 'Front World' })).toBeVisible({ timeout: 15_000 });
  // The name shows before the world's list is read in (a slower engine reads it first).
  await expect.poll(async () => (await after(atlas)).names).toEqual(['Mira Salt']);
  const got = await after(atlas);
  expect(got).toMatchObject({ n: 1, name: 'Front World', copy: null, active: true, names: ['Mira Salt'] });
  expect(got.metaId).not.toBe(FILE_WORLD_ID);
  expect(got.key).toBe(`world-${got.metaId}`);
});

/** The Map beside the open world's home, by the pane's own tab; the home stays the page. */
async function seesTheSheet(atlas: Page): Promise<void> {
  await expect(atlas.locator(`.atlas-tab.active[data-tab-map-id="${SHEET}"]`)).toBeVisible({ timeout: 15_000 });
  await expect(atlas.locator('h1', { hasText: 'Front World' })).toBeAttached();
}

test('Chromium: a world with exactly one Map opens with that Map beside it, on a phone too', async ({ context, baseURL }) => {
  const atlas = await openFromFront(context, baseURL!, true);
  await atlas.setViewportSize({ width: 390, height: 844 });
  const ask = atlas.locator('[data-modal="where-ask"]');
  await ask.locator('input[name="where"][value="browser"]').check();
  await ask.locator('[data-action="go"]').click();
  await seesTheSheet(atlas);
  await atlas.setViewportSize({ width: 1366, height: 768 });
  await seesTheSheet(atlas);
});

test('@firefox Firefox: a world with exactly one Map opens with that Map beside it', async ({ context, baseURL }) => {
  const atlas = await openFromFront(context, baseURL!, true);
  await atlas.locator('[data-modal="take-ask"] [data-action="open"]').click();
  await seesTheSheet(atlas);
});
