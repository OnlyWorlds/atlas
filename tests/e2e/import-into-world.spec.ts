/**
 * Part two of a story, pasted the next day by a link to the Data room with no world open (1.129.0): the
 * review offers the world part one made, the press opens it and brings the review along, and each person
 * stands there once. The press alone writes nothing.
 */
import { test, expect, type Page } from './engine';

const ONE = { Character: [{ name: 'Ada Reed', background: 'Miller at Lowfield.', friends: ['Bram Tolley'] }, { name: 'Bram Tolley' }] };
const TWO = { Character: [
  { name: 'Ada Reed', background: 'Ferrywoman.', motivations: 'Wants the mill back.', friends: ['Cora Tolley'] },
  { name: 'Cora Tolley' },
] };

const shot = async (page: Page, name: string): Promise<void> => {
  if (process.env.BY_HAND_FRAMES) await page.screenshot({ path: `${process.env.BY_HAND_FRAMES}/${name}.png` });
};
const everyone = (page: Page): Promise<any[]> => page.evaluate(async () => {
  const out: any[] = [];
  const walk = async (dir: any): Promise<void> => {
    for await (const [name, h] of dir.entries()) {
      if (h.kind === 'directory') await walk(h);
      else if (/\.json$/.test(name)) {
        const body = JSON.parse(await (await h.getFile()).text());
        if (body?.type === 'character') out.push(body);
      }
    }
  };
  await walk(await navigator.storage.getDirectory());
  return out;
});
const review = (page: Page) => page.locator('.atlas-import-review');

/** Part one, made into a world of this browser; then the tab closed, and the link the next day. */
async function theNextDay(page: Page): Promise<void> {
  await page.goto('/#/import');
  await page.fill('[data-role="paste"]', JSON.stringify(ONE));
  await page.click('[data-action="load"]');
  await expect(page.locator('[data-role="add-into"]')).toHaveCount(0);
  await page.fill('[data-role="world-name"]', 'Lowfield');
  await page.click('[data-action="import"]');
  const ask = page.locator('[data-modal="where-ask"]');
  await expect(ask.or(page.locator('.atlas-world-home')).first()).toBeVisible();
  if (await ask.isVisible()) {
    await ask.locator('input[name="where"][value="browser"]').check();
    await ask.locator('[data-action="go"]').click();
  }
  await expect(page).toHaveURL(/#\/w\/[^/]+$/);
  await expect.poll(async () => (await everyone(page)).length).toBe(2);
  await page.goto('about:blank');
  await page.goto('/#/import');
  await expect(page.locator('[data-role="paste"]')).toBeVisible();
  expect(await page.evaluate(() => (window as any).__atlasTestApi?.getState().active ?? null)).toBeNull();
}

for (const size of [{ name: 'desk', width: 1366, height: 650 }, { name: 'phone', width: 390, height: 664 }]) {
  for (const tag of ['', ' @firefox']) {
    test(`part two goes into the world part one made, ${size.name}${tag}`, async ({ page, browserName }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      await theNextDay(page);
      await page.fill('[data-role="paste"]', JSON.stringify(TWO));
      await page.click('[data-action="load"]');
      await expect(review(page).locator('input[name="imp-mode"][value="new"]')).toBeChecked();
      const into = page.locator('[data-role="add-into"]');
      await expect(into).toContainText('Or add it to a world you have');
      await into.scrollIntoViewIfNeeded();
      await shot(page, `${size.name}-${browserName}-12-into`);
      await into.getByRole('button', { name: 'Lowfield' }).click();

      await expect(page).toHaveURL(/#\/w\/[^/]+\/import$/);
      await expect(review(page).locator('input[name="imp-mode"][value="merge"]')).toBeChecked();
      await expect(page.locator('.atlas-import-preview')).toContainText('1 create');
      await expect(page.locator('.atlas-import-preview')).toContainText('1 added to');
      await expect(page.locator('[data-role="paste"]')).toHaveValue(JSON.stringify(TWO));
      await page.locator('[data-action="import"]').scrollIntoViewIfNeeded();
      await shot(page, `${size.name}-${browserName}-13-merge`);
      // The page stands where it stood, sideways too.
      expect(await page.evaluate(() => document.querySelector('.atlas-shell')!.scrollLeft)).toBe(0);
      // Nothing was imported by that press.
      expect((await everyone(page)).map(e => e.name).sort()).toEqual(['Ada Reed', 'Bram Tolley']);

      await page.click('[data-action="import"]');
      await expect(page.locator('.ow-toast', { hasText: '1 created, 1 added to' })).toBeVisible();
      const all = await everyone(page);
      expect(all.map(e => e.name).sort()).toEqual(['Ada Reed', 'Bram Tolley', 'Cora Tolley']);
      const by = (n: string) => all.find(e => e.name === n);
      expect(by('Ada Reed')).toMatchObject({ background: 'Miller at Lowfield.', motivations: 'Wants the mill back.', friends: [by('Bram Tolley').id, by('Cora Tolley').id] });
    });
  }
}

test('a world pressed for one import is not the target of the next: another world loaded there stays one of its own', async ({ page }) => {
  await theNextDay(page);
  const load = async (payload: unknown) => {
    await page.fill('[data-role="paste"]', JSON.stringify(payload));
    await page.click('[data-action="load"]');
  };
  await load(TWO);
  await page.locator('[data-role="add-into"]').getByRole('button', { name: 'Lowfield' }).click();
  await expect(page.locator('[data-action="import"]')).toHaveText('Merge into Lowfield');
  await load({ format: 'onlyworlds-world-export', world: { id: '00000000-0000-4000-8000-0000000000ee', name: 'Elsewhere' }, elements: { character: [{ id: '00000000-0000-4000-8000-000000000009', name: 'Zed' }] } });
  await expect(review(page).locator('input[name="imp-mode"][value="new"]')).toBeChecked();
  await expect(page.locator('[data-action="import"]')).toHaveText('Create world');
});

test('the same with a file, and a name typed before the press stays for a new world', async ({ page }) => {
  await theNextDay(page);
  await page.locator('[data-role="file"]').setInputFiles({ name: 'part-two.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(TWO)) });
  await page.fill('[data-role="world-name"]', 'Another name');
  await page.locator('[data-role="add-into"]').getByRole('button', { name: 'Lowfield' }).click();
  await expect(review(page).locator('input[name="imp-mode"][value="merge"]')).toBeChecked();
  await expect(page.locator('.atlas-import-preview')).toContainText('1 added to');
  await review(page).locator('input[name="imp-mode"][value="new"]').check();
  await expect(page.locator('[data-role="world-name"]')).toHaveValue('Another name');
});
