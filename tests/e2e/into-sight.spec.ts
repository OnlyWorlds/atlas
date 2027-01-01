/**
 * Whoever is in sight can be gone to (1.172.0), by hand and by mouse: the words of a story on Home open it with the caret
 * after the last one; the book icon opens the only story there is, in the address's place, or shows them by name.
 */
import { test, expect, type Locator, type Page } from './engine';
import { openDoor } from './strand-door';

const go = (page: Page, hash: string) => page.evaluate(h => { window.location.hash = h; }, hash);
const hash = (page: Page) => page.evaluate(() => window.location.hash);
const editor = (page: Page) => page.locator('.atlas-writing-workspace-prose .ProseMirror');
const story = (page: Page, id: string) => page.evaluate(async i => (await (window as any).__atlasTestApi.getActiveStore().getElement(i))?.story ?? null, id);
const ID = (n: number) => `0192a000-0000-7000-8000-0000005e00${String(n).padStart(2, '0')}`;

/** A new browser world, nothing in it, on its Home. */
async function setup(page: Page): Promise<string> {
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.evaluate(async () => { await (window as any).__atlasTestApi.resetAll(); });
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.evaluate(async () => {
    const { CreateWorldModal } = await import('/src/ui/create-world-modal.ts' as string);
    const { toastManager } = await import('/src/ui/toast-manager.ts' as string);
    new CreateWorldModal(toastManager).open();
  });
  const dialog = page.locator('[data-modal="create-world"]');
  await page.locator('input[name="world-name"]').waitFor();
  const where = dialog.locator('input[name="where"][value="browser"]');
  if (await where.count()) await where.check();
  await page.fill('input[name="world-name"]', 'Grey Shoal');
  await dialog.locator('[data-action="pick"]').click();
  await page.waitForFunction(() => {
    const s = (window as any).__atlasTestApi?.getState();
    return !!s?.active?.worldId && !s.data.loading;
  });
  const wid = await page.evaluate(() => (window as any).__atlasTestApi.getState().active.worldId as string);
  await home(page, wid);
  return wid;
}
async function home(page: Page, wid: string): Promise<void> {
  await go(page, `#/w/${wid}`);
  await expect(page.locator('.atlas-world-home')).toBeVisible();
}
/** Elements put in the world as another tool would. */
async function put(page: Page, els: Array<Record<string, unknown>>): Promise<void> {
  await page.evaluate(async list => {
    const api = (window as any).__atlasTestApi;
    const store = api.getActiveStore();
    for (const { type, ...el } of list) await store.createElement(type, el);
    api.patchData(await store.listElements());
  }, els);
}
const square = (page: Page, name: string) => page.locator('[data-grid-id]').filter({ has: page.locator('.atlas-home-grid-name', { hasText: new RegExp(`^${name}$`) }) });
/** Home's picture, where the world's squares stand. */
async function toPicture(page: Page, press: Press): Promise<void> {
  const tab = page.locator('[data-role="home-tabs"] [data-tab="picture"]');
  await expect(async () => {
    if (await tab.count() && (await tab.getAttribute('aria-selected')) !== 'true') await press(tab);
    await expect(page.locator('.atlas-world-home [data-role="home-grid"]').first()).toBeVisible({ timeout: 1000 });
  }).toPass();
}
const book = (page: Page) => page.locator('.atlas-room-nav-strip [data-room="writing"]');

/** One press, by the hand the test is for. */
type Press = (at: Locator) => Promise<void>;
const HANDS: Array<{ n: string; width: number; height: number; touch: boolean }> = [
  { n: 'a finger at 390', width: 390, height: 844, touch: true },
  { n: 'a mouse at 1440', width: 1440, height: 900, touch: false },
];

for (const hand of HANDS) for (const tag of ['', ' @firefox']) test.describe(`${hand.n}${tag}`, () => {
  // Firefox has no mobile emulation: there the touch alone is a finger's.
  test.use({ viewport: { width: hand.width, height: hand.height }, hasTouch: hand.touch, ...(hand.touch && !tag ? { isMobile: true } : {}) });
  const press: Press = at => (hand.touch ? at.tap() : at.click());

  test(`a story written on Home, its words pressed: what is typed stands after the last of them${tag}`, async ({ page }) => {
    const wid = await setup(page);
    await openDoor(page, 'opener');
    const written = Array.from({ length: 40 }, (_, i) => `Line ${i}, and the ferry did not come back that night either.`).join('\n\n');
    const card = page.locator('[data-role="strand-card"][data-card-slot="opener"]');
    await card.locator('[data-field="text"]').fill(written);
    await card.locator('[data-act="make"]').click();
    const words = page.locator('[data-box="narrative"] .atlas-home-strand-box-text');
    await expect(words).toBeVisible();
    await press(words);
    await expect(editor(page)).toBeFocused();
    const id = (await hash(page)).split('/').pop()!;
    // The line of the caret stands in sight, above the corner with the word count.
    const at = await page.evaluate(() => {
      const r = window.getSelection()!.getRangeAt(0).getBoundingClientRect();
      const corner = document.querySelector('.atlas-writing-workspace-wc-corner')!.getBoundingClientRect();
      return { bottom: r.bottom, corner: corner.top, top: r.top };
    });
    expect(at.top).toBeGreaterThan(0);
    expect(at.bottom).toBeLessThanOrEqual(at.corner);
    await page.keyboard.type(' Then it did.');
    await expect.poll(() => story(page, id)).toBe(`${written} Then it did.`);

    // Come to again by the book icon: the story, and no caret.
    await home(page, wid);
    await press(book(page));
    await expect(editor(page)).toBeVisible();
    await expect(editor(page)).not.toBeFocused();
  });

  test(`the book icon with no story, with one and with two${tag}`, async ({ page }) => {
    const wid = await setup(page);
    await press(book(page));
    await expect(page.locator('.atlas-writing-editor-empty-actions button')).toHaveCount(2);
    await put(page, [{ type: 'narrative', id: ID(1), name: 'The crossing', supertype: 'Book', story: 'The ferry left.', order: 0 }]);
    await home(page, wid);
    await press(book(page));
    await expect(editor(page)).toHaveText('The ferry left.');
    await expect(editor(page)).not.toBeFocused();
    await page.goBack();
    await expect(page.locator('.atlas-world-home')).toBeVisible();
    expect(await hash(page)).toBe(`#/w/${wid}`);

    await put(page, [{ type: 'narrative', id: ID(2), name: 'Night', supertype: 'Book', story: 'Dark, and no wind at all.', order: 1 }]);
    await go(page, `#/w/${wid}/writing`);
    const rows = page.locator('[data-story-id]');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(1)).toHaveText('Night Dark, and no wind at all.');
    const box = (await rows.nth(1).boundingBox())!;
    const room = (await page.locator('.atlas-writing-stories').boundingBox())!;
    if (hand.touch) expect(box.width).toBeGreaterThan(room.width - 60);
    if (hand.touch && !tag) expect(box.height).toBeGreaterThanOrEqual(44);
    if (!tag) await page.screenshot({ path: test.info().outputPath(`stories-${hand.width}.png`) });
    await press(rows.nth(1));
    await expect(editor(page)).toHaveText('Dark, and no wind at all.');
    expect(await hash(page)).toBe(`#/w/${wid}/writing/${ID(2)}`);
  });

  test(`"+ add", a story, a name: a white page to type on${tag}`, async ({ page }) => {
    const wid = await setup(page);
    await put(page, [{ type: 'character', id: ID(1), name: 'Anders' }, { type: 'character', id: ID(2), name: 'Oda' }]);
    await go(page, `#/w/${wid}/timeline`);
    await home(page, wid);
    await toPicture(page, press);
    await press(page.locator('[data-grid-plus]'));
    await press(page.getByRole('menuitem', { name: 'a story' }));
    await page.keyboard.type('The ferry');
    await page.keyboard.press('Enter');
    await expect(editor(page)).toBeFocused();
    await expect(page.locator('[data-role="writing-empty-book"], .atlas-guide-note')).toHaveCount(0);
    await page.keyboard.type('It left at dawn.');
    const id = (await hash(page)).split('/').pop()!;
    await expect.poll(() => story(page, id)).toBe('It left at dawn.');
  });

  test(`a name in the text: ${hand.touch ? 'a card says who that is, and nothing is linked by the press' : 'a click links it, as it did'}${tag}`, async ({ page }) => {
    const wid = await setup(page);
    const before = Array.from({ length: 12 }, (_, i) => `Line ${i} of the night, and the wind had gone round to the north by then.`).join('\n\n');
    const text = `${before}\n\nOda rows. Nobody knows when Anders went out to the light, or whether Oda had seen him go.`;
    await put(page, [
      { type: 'character', id: ID(1), name: 'Anders', description: 'He keeps the light, and has a brother nobody in the village speaks of any more.' },
      { type: 'character', id: ID(2), name: 'Oda' },
      { type: 'narrative', id: ID(3), name: 'The light', supertype: 'Book', story: text },
    ]);
    await go(page, `#/w/${wid}/writing/${ID(3)}`);
    const dotted = editor(page).locator('.atlas-autolink-hint', { hasText: 'Anders' });
    const chip = editor(page).locator('.atlas-element-chip', { hasText: 'Anders' });
    const card = page.locator('.atlas-chip-preview[data-state="shown"]');
    await dotted.scrollIntoViewIfNeeded();
    if (!hand.touch) {
      await dotted.click();
      await expect(chip).toHaveCount(1);
      await expect(card).toHaveCount(0);
      // With no right pane in sight the card answers a click on the link.
      await page.setViewportSize({ width: 900, height: 900 });
      await chip.click();
      await expect(card.locator('.atlas-chip-preview-open')).toHaveText('Open Anders');
      return;
    }
    await dotted.tap();
    await expect(card).toBeVisible();
    await expect(chip).toHaveCount(0);
    await expect(editor(page)).toBeFocused();
    /** The card whole in what is seen, off the line the name is in, its presses a finger high. */
    const stands = () => page.evaluate(() => {
      const c = document.querySelector('.atlas-chip-preview[data-state="shown"]')!;
      const r = c.getBoundingClientRect();
      const n = [...document.querySelectorAll('.atlas-autolink-hint')].find(h => h.textContent === 'Anders')!.getBoundingClientRect();
      const vv = window.visualViewport!;
      const acts = [...c.querySelectorAll('.atlas-chip-preview-acts > *')].map(a => a.getBoundingClientRect());
      return {
        inside: r.top >= vv.offsetTop && r.bottom <= vv.offsetTop + vv.height && r.left >= 0 && r.right <= vv.width,
        offTheLine: r.bottom <= n.top || r.top >= n.bottom,
        presses: acts.every(a => a.height >= 44 && a.top >= r.top && a.bottom <= r.bottom),
        seen: n.top >= vv.offsetTop && n.bottom <= vv.offsetTop + vv.height,
      };
    });
    const good = { inside: true, offTheLine: true, presses: true, seen: true };
    await expect.poll(stands).toEqual(good);
    if (!tag) await page.waitForTimeout(200);
    if (!tag) await page.screenshot({ path: test.info().outputPath('card-390.png') });
    // The keyboard comes up: what is seen is a good deal lower.
    await page.setViewportSize({ width: hand.width, height: 460 });
    await dotted.evaluate(d => d.scrollIntoView({ block: 'center' }));
    await expect.poll(stands).toEqual(good);
    if (!tag) await page.screenshot({ path: test.info().outputPath('card-keyboard-390.png') });
    await card.locator('.atlas-chip-preview-link').tap();
    await expect(chip).toHaveCount(1);
    await expect(card).toHaveCount(0);
    await expect(editor(page)).toBeFocused();
    await expect.poll(async () => (await story(page, ID(3)))!.includes(`[Anders](ow://character/${ID(1)})`)).toBe(true);
    // Somebody nothing is written about, pressed where they stand first: who they are, and no word on what is missing.
    await page.setViewportSize({ width: hand.width, height: hand.height });
    await editor(page).locator('.atlas-autolink-hint', { hasText: 'Oda' }).tap();
    await expect(card.locator('.atlas-chip-preview-desc')).toHaveCount(0);
    await card.locator('.atlas-chip-preview-open').tap();
    await expect(page).toHaveURL(new RegExp(`/element/${ID(2)}$`));
    await expect(card).toHaveCount(0);
  });
});
