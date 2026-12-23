/**
 * A world brought in batch by batch (DESIGN_IMPORT.md, "Conflict UX"): the second batch speaks of people
 * who are already there. The default press puts what is new beside what was there, on the element's page
 * and in its file, and nothing goes unsaid.
 */
import { test, expect, type Page } from './engine';

const ONE = { Character: [{ name: 'Anselm Rook', background: 'Miller at Oste.', friends: ['Bette Lund'] }, { name: 'Bette Lund' }] };
const TWO = { Character: [
  { name: 'Anselm Rook', background: 'Baker at Oste.', motivations: 'Wants the mill back.', friends: ['Cass Hale'] },
  { name: 'Cass Hale', friends: ['Bette Lund'] },
] };

async function bringIn(page: Page, payload: unknown): Promise<void> {
  await page.evaluate(() => { window.location.hash = '#/import'; });
  await expect(page.locator('[data-role="paste"]')).toBeVisible();
  await page.fill('[data-role="paste"]', JSON.stringify(payload));
  await page.click('[data-action="load"]');
  await expect(page.locator('.atlas-import-review')).toBeVisible();
}

/** Every character file of this browser's worlds, by name. */
const files = (page: Page) => page.evaluate(async () => {
  const out: Record<string, any> = {};
  const walk = async (dir: any): Promise<void> => {
    for await (const [name, h] of dir.entries()) {
      if (h.kind === 'directory') await walk(h);
      else if (/\.json$/.test(name)) {
        const body = JSON.parse(await (await h.getFile()).text());
        if (body?.type === 'character') out[body.name] = body;
      }
    }
  };
  await walk(await navigator.storage.getDirectory());
  return out;
});

for (const tag of ['', ' @firefox']) {
  test(`a second batch is added to the first: the wish and the new friend come in, the old friend and the old text stay${tag}`, async ({ page }) => {
    await page.goto('/#/import');
    await bringIn(page, ONE);
    await page.click('[data-action="import"]');
    const ask = page.locator('[data-modal="where-ask"]');
    await expect(ask.or(page.locator('.atlas-home-identity, [data-edit="name"]').first())).toBeVisible();
    if (await ask.isVisible()) {
      await ask.locator('input[name="where"][value="browser"]').check();
      await ask.locator('[data-action="go"]').click();
    }
    await expect(page).toHaveURL(/#\/w\/[^/]+$/);
    const before = await files(page);

    await bringIn(page, TWO);
    // The quick press goes into the world the first batch made, and says what it will do.
    await expect(page.locator('input[name="imp-mode"]').first()).toHaveValue('merge');
    await expect(page.locator('input[name="imp-mode"][value="merge"]')).toBeChecked();
    await expect(page.locator('input[name="imp-conflict"][value="add"]')).toBeChecked();
    await expect(page.locator('.atlas-import-preview')).toContainText('1 create');
    await expect(page.locator('.atlas-import-preview')).toContainText('1 added to');
    await page.click('[data-action="left"]');
    await expect(page.locator('[data-role="left"]')).toHaveText('Anselm Rook: background');
    await page.click('[data-action="import"]');
    await expect(page.locator('.ow-toast', { hasText: '1 created, 1 added to, 1 text left as yours' })).toBeVisible();

    const after = await files(page);
    const ids = { bette: after['Bette Lund'].id, cass: after['Cass Hale'].id };
    expect(after['Anselm Rook']).toMatchObject({ background: 'Miller at Oste.', motivations: 'Wants the mill back.', friends: [ids.bette, ids.cass] });
    expect(after['Cass Hale'].friends).toEqual([ids.bette]);
    // Nothing came in for Bette: her file is as it was, its time too.
    expect(after['Bette Lund']).toEqual(before['Bette Lund']);

    await page.evaluate((id) => { window.location.hash = `${window.location.hash.replace(/\/import$/, '')}/element/${id}`; }, after['Anselm Rook'].id);
    const card = page.locator('.atlas-middle-body');
    for (const said of ['Wants the mill back.', 'Miller at Oste.', 'Bette Lund', 'Cass Hale']) await expect(card).toContainText(said);
    await expect(card).not.toContainText('Baker at Oste.');
  });
}
