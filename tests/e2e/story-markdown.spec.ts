/**
 * A story drawn by the standard's set (1.125.92), as a reader sees it: the
 * compiled view and the share preview draw a story with every mark, a line
 * written with Shift+Enter (stored as a bare newline), a table, a link to
 * another element and a picture. Read by `innerText`, which follows layout:
 * the kept line is a line only while the sheet's `white-space: pre-wrap`
 * holds, so a sheet that loses it goes red here (a unit test cannot see it).
 * No request goes to the picture's host; a control picture on the same host
 * is counted, so the count is known to see one. Chromium and Firefox.
 */
import { test, expect, type Page } from './engine';
import { ADD_WORLD, addWorld } from './add-world';

const PICTURE_HOST = 'example.com';

async function freshBoot(page: Page) {
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.evaluate(async () => { await (window as any).__atlasTestApi.resetAll(); });
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.waitForSelector('.atlas-shell');
}

async function setupWorld(page: Page) {
  await freshBoot(page);
  await page.evaluate(async () => {
    const api = (window as any).__atlasTestApi;
    const root = await navigator.storage.getDirectory();
    const sub = await root.getDirectoryHandle('story-markdown-root', { create: true });
    api.setNextDirectory(sub);
  });
  await page.evaluate(() => (window as any).__atlasTestApi.setupHomeFolder());
  await page.waitForSelector(ADD_WORLD);
  await addWorld(page, 'create-local');
  await page.fill('input[name="world-name"]', 'story marks');
  await page.click('[data-modal="create-world"] [data-action="pick"]');
  await expect(page.locator('[data-role="elements-search"]')).toBeVisible();
  // The writing room's tiers, as a world that has opened it holds them.
  await page.evaluate(() => {
    const api = (window as any).__atlasTestApi;
    const reg = JSON.parse(JSON.stringify(api.getState().registry));
    const worldId = window.location.hash.match(/#\/w\/([^/]+)/)?.[1];
    const entry = reg.worlds.find((w: any) => w.id === worldId);
    if (entry) {
      entry.writing_labels = { l1: 'Book', l2: 'Chapter', l3: 'Scene', l4: 'Draft' };
      entry.writing_initialized = true;
    }
    localStorage.setItem('atlas_registry_v1', JSON.stringify(reg));
    api.patchSlice('registry', reg);
  });
}

async function createElement(page: Page, type: string, data: Record<string, unknown>): Promise<string> {
  return await page.evaluate(async ({ type, data }) => {
    const api = (window as any).__atlasTestApi;
    const store = api.getActiveStore();
    const created = await store.createElement(type, data);
    api.patchData(await store.listElements());
    return created.id;
  }, { type, data });
}

async function go(page: Page, path: string) {
  await page.evaluate((p) => {
    const m = window.location.hash.match(/#\/w\/([^/]+)/);
    if (!m) throw new Error('no active world in URL');
    window.location.hash = `#/w/${m[1]}/${p}`;
  }, path);
}

const storyWith = (ada: string): string => [
  '# The coast',
  '',
  `**Bold**, *italic* and ~~struck~~, with [Ada](ow://character/${ada}).`,
  'Roses are red',
  'Violets are blue',
  '',
  '- one item',
  '  its second line',
  '- two',
  '',
  '| who | where |',
  '|---|---|',
  `| [Ada](ow://character/${ada}) | the harbour |`,
  '',
  '> a quote',
  '',
  '![the map](https://example.com/p.png)',
  '',
  '<img src="https://example.com/raw.png"> stays text.',
].join('\n');

async function readsDrawn(prose: ReturnType<Page['locator']>, chipIsElement: boolean) {
  await expect(prose.locator('h3')).toHaveText('The coast');
  // innerText follows layout only for an element being rendered: read just after a mount it can be the
  // text as stored, newlines and all, which would pass the rows below whatever the sheet says. Wait until
  // layout answers (a heading's block ends its line), then read.
  const innerText = () => prose.evaluate((el) => (el as HTMLElement).innerText);
  await expect.poll(innerText, { message: 'innerText read from layout' }).toContain('The coast\n');
  const text = await innerText();
  // The kept line, and the item's second line: layout keeps them.
  expect(text).toContain('Roses are red\nViolets are blue');
  expect(text).toContain('one item\nits second line');
  expect(text).toContain('<img src="https://example.com/raw.png"> stays text.');
  await expect(prose.locator('strong')).toHaveText('Bold');
  await expect(prose.locator('del')).toHaveText('struck');
  await expect(prose.locator('.atlas-md-table td').first()).toHaveText('Ada');
  await expect(prose.locator('blockquote p')).toHaveText('a quote');
  await expect(prose.locator('a[href="https://example.com/p.png"]')).toHaveText('the map');
  await expect(prose.locator('img')).toHaveCount(0);
  if (chipIsElement) await expect(prose.locator('.atlas-element-chip')).toHaveCount(2);
  // The sheet keeps each `#` count's look: `#` at 22px.
  expect(await prose.locator('h3').evaluate((el) => getComputedStyle(el).fontSize)).toBe('22px');
  expect(await prose.locator('p').first().evaluate((el) => getComputedStyle(el).whiteSpace)).toBe('pre-wrap');
}

async function storyDrawsEverywhere(page: Page) {
  const pictureRequests: string[] = [];
  await page.route(`https://${PICTURE_HOST}/**`, (route) => {
    pictureRequests.push(route.request().url());
    return route.fulfill({ status: 204, body: '' });
  });
  await setupWorld(page);
  const ada = await createElement(page, 'character', { name: 'Ada' });
  const book = await createElement(page, 'narrative', { name: 'The Book', supertype: 'Book', story: storyWith(ada) });
  await createElement(page, 'narrative', { name: 'One', supertype: 'Chapter', parent_narrative: book, story: 'Chapter one.' });

  // The compiled view.
  await go(page, `writing/${book}`);
  const compiled = page.locator('.atlas-writing-compiled .atlas-writing-compiled-prose').first();
  await readsDrawn(compiled, true);

  // The share preview: a page holding the same story, Ada on it by a card.
  const pageId = await createElement(page, 'narrative', {
    name: 'A page', subtype: 'page',
    atlas_page_blocks: [
      { id: 'b1', kind: 'prose', markdown: storyWith(ada) },
      { id: 'b2', kind: 'element-card', elementId: ada, variant: 'compact', fields: [] },
    ],
    atlas_page_refs: [ada],
  });
  await go(page, `share/${pageId}`);
  await page.click('.atlas-share-preview-toggle:not([data-action])');
  const preview = page.locator('.atlas-share-page-view .atlas-writing-compiled-prose').first();
  await readsDrawn(preview, true);

  // Nothing asked the picture's host; a control picture there is counted.
  expect(pictureRequests).toEqual([]);
  await page.evaluate((url) => new Promise<void>((done) => {
    const img = new Image();
    img.onload = img.onerror = () => done();
    img.src = url;
  }), `https://${PICTURE_HOST}/control.png`);
  expect(pictureRequests).toEqual([`https://${PICTURE_HOST}/control.png`]);
}

test('a story draws by the standard\'s set in the compiled view and the share preview, no picture fetched', async ({ page }) => {
  await storyDrawsEverywhere(page);
});

test('@firefox a story draws by the standard\'s set in the compiled view and the share preview, no picture fetched', async ({ page }) => {
  await storyDrawsEverywhere(page);
});
