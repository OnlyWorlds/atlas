/**
 * A published page's cards and pop-ups draw the Markdown their text holds
 * (1.125.93), as a visitor sees it in the share preview: a full card whose
 * description holds a heading, bold, a list, a table, a web link and a link
 * to another element (shipped as its label: no chip on a card), a short value
 * with a mark in the meta line, a `-` kept as typed, a picture's address as a
 * link, and the pop-up a collection cell opens. Read by `innerText` (layout),
 * the drawn sizes read computed. No request goes to the picture's host; a
 * control picture on the same host is counted. Chromium and Firefox.
 */
import { test, expect, type Page } from '@playwright/test';

const PICTURE_HOST = 'example.com';

async function setupWorld(page: Page) {
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.evaluate(async () => { await (window as any).__atlasTestApi.resetAll(); });
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.waitForSelector('.atlas-shell');
  await page.evaluate(async () => {
    const api = (window as any).__atlasTestApi;
    const root = await navigator.storage.getDirectory();
    api.setNextDirectory(await root.getDirectoryHandle('card-markdown-root', { create: true }));
  });
  await page.evaluate(() => (window as any).__atlasTestApi.setupHomeFolder());
  await page.waitForSelector('[data-action="create-local"]');
  await page.click('[data-action="create-local"]');
  await page.fill('input[name="world-name"]', 'card marks');
  await page.click('[data-modal="create-world"] [data-action="pick"]');
  await expect(page.locator('[data-role="elements-search"]')).toBeVisible();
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

const descriptionWith = (ada: string): string => [
  '# Kira of the coast',
  '',
  `**Bold** words, and [Ada](ow://character/${ada}) waits.`,
  '',
  '- one',
  '- two',
  '',
  '| who | where |',
  '|---|---|',
  '| Ada | the harbour |',
  '',
  'See [the site](https://example.com/about).',
  '',
  '<img src="https://example.com/raw.png"> stays text.',
].join('\n');

/** The drawn description, read from layout. */
async function readsDrawn(host: ReturnType<Page['locator']>) {
  await expect(host.locator('h3')).toHaveText('Kira of the coast');
  const innerText = () => host.evaluate((el) => (el as HTMLElement).innerText);
  await expect.poll(innerText, { message: 'innerText read from layout' }).toContain('Kira of the coast\n');
  const text = await innerText();
  expect(text).toContain('Bold words, and Ada waits.');
  expect(text).toContain('one\ntwo');
  expect(text).toContain('<img src="https://example.com/raw.png"> stays text.');
  expect(text).not.toMatch(/\*\*|ow:\/\/|\| who/);
  await expect(host.locator('strong')).toHaveText('Bold');
  await expect(host.locator('.atlas-md-table td').first()).toHaveText('Ada');
  await expect(host.locator('a[href="https://example.com/about"]')).toHaveText('the site');
  await expect(host.locator('img')).toHaveCount(0);
  // On today's wire a card's link to an element is its label: text, no chip.
  await expect(host.locator('.atlas-element-chip')).toHaveCount(0);
}

async function cardsDraw(page: Page) {
  const pictureRequests: string[] = [];
  await page.route(`https://${PICTURE_HOST}/**`, (route) => {
    pictureRequests.push(route.request().url());
    return route.fulfill({ status: 204, body: '' });
  });
  await setupWorld(page);
  const ada = await createElement(page, 'character', { name: 'Ada' });
  const kira = await createElement(page, 'character', {
    name: 'Kira', description: descriptionWith(ada), physicality: 'Tall, *scarred*', mentality: '-',
  });
  const note = await createElement(page, 'narrative', {
    name: 'The map note', description: '![the map](https://example.com/p.png) and more',
  });
  const pageId = await createElement(page, 'narrative', {
    name: 'A page', subtype: 'page',
    atlas_page_blocks: [
      { id: 'b1', kind: 'element-card', elementId: kira, variant: 'full', fields: ['description', 'physicality', 'mentality'] },
      { id: 'b2', kind: 'element-card', elementId: note, variant: 'full', fields: ['description'] },
      { id: 'b3', kind: 'element-card', elementId: ada, variant: 'compact', fields: [] },
      { id: 'b4', kind: 'collection', elementIds: [kira] },
    ],
    atlas_page_refs: [kira, note, ada, kira],
  });
  await go(page, `share/${pageId}`);
  await page.click('.atlas-share-preview-toggle:not([data-action])');
  const view = page.locator('.atlas-share-page-view');
  const kiraCard = view.locator('.atlas-share-card').first();

  // The card: the description drawn at the card's size, the meta line's mark drawn and `-` as typed.
  const drawn = kiraCard.locator('.atlas-share-card-field-plain .atlas-share-card-field-value > .atlas-writing-compiled-prose');
  await readsDrawn(drawn);
  expect(await drawn.locator('p').first().evaluate((el) => getComputedStyle(el).fontSize)).toBe('12px');
  expect(await drawn.locator('h3').evaluate((el) => getComputedStyle(el).fontSize)).toBe('13px');
  const meta = kiraCard.locator('.atlas-share-card-meta');
  await expect.poll(() => meta.evaluate((el) => (el as HTMLElement).innerText.replace(/\s+/g, ' ').trim())).toBe('Tall, scarred · -');
  await expect(meta.locator('em')).toHaveText('scarred');
  await expect(meta.locator('[title="Mentality"]')).toHaveText('-');

  // A picture's address draws as its alt text, a link to it; nothing is fetched.
  const noteCard = view.locator('.atlas-share-card').nth(1);
  await expect(noteCard.locator('a[href="https://example.com/p.png"]')).toHaveText('the map');
  await expect(noteCard.locator('.atlas-share-card-fields img')).toHaveCount(0);

  // The pop-up a collection cell opens: the description drawn in its own look, the same fields.
  await view.locator('.atlas-share-collection-cell.is-openable').first().click();
  const modal = page.locator('.atlas-share-pin-modal');
  const desc = modal.locator('.atlas-share-pin-modal-desc.atlas-writing-compiled-prose');
  await readsDrawn(desc);
  expect(await desc.locator('p').first().evaluate((el) => getComputedStyle(el).fontSize)).toBe('12.5px');
  await expect(modal.locator('.atlas-share-card-meta em')).toHaveText('scarred');
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);

  // Nothing asked the picture's host; a control picture there is counted.
  expect(pictureRequests).toEqual([]);
  await page.evaluate((url) => new Promise<void>((done) => {
    const img = new Image();
    img.onload = img.onerror = () => done();
    img.src = url;
  }), `https://${PICTURE_HOST}/control.png`);
  expect(pictureRequests).toEqual([`https://${PICTURE_HOST}/control.png`]);
}

test('a published card and its pop-up draw their Markdown in the share preview, no picture fetched', async ({ page }) => {
  await cardsDraw(page);
});

test('@firefox a published card and its pop-up draw their Markdown in the share preview, no picture fetched', async ({ page }) => {
  await cardsDraw(page);
});
