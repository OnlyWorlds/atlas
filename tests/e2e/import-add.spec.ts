/**
 * A world brought in batch by batch (DESIGN_IMPORT.md, "Conflict UX"): the second batch speaks of people
 * who are already there. The default press puts what is new beside what was there, on the element's page
 * and in its file, and nothing goes unsaid. Six chats pasted as one file speak of one person six times:
 * they stay one, and their friend keeps naming them.
 */
import { test, expect, type Page } from './engine';

const ONE = { Character: [{ name: 'Anselm Rook', background: 'Miller at Oste.', friends: ['Bette Lund'] }, { name: 'Bette Lund' }] };
const TWO = { Character: [
  { name: 'Anselm Rook', background: 'Baker at Oste.', motivations: 'Wants the mill back.', friends: ['Cass Hale'] },
  { name: 'Cass Hale', friends: ['Bette Lund'] },
] };

/** Six chats in one list: Anselm six times, and his friend who is already there. */
const SIX = { Character: [
  { name: 'Anselm Rook', motivations: 'Wants the mill back.' },
  { name: 'Bette Lund', friends: ['Anselm Rook'] },
  { name: 'Anselm Rook', physicality: 'Tall.' },
  { name: 'Anselm Rook', reputation: 'Honest.' },
  { name: 'anselm rook', birth_date: 312 },
  { name: 'Anselm Rook', background: 'Baker at Oste.' },
  { name: 'Anselm Rook', friends: ['Cass Hale'] },
  { name: 'Cass Hale', background: 'Owes Anselm Rook a horse.', friends: ['Anselm Rook'] },
] };

async function bringIn(page: Page, payload: unknown): Promise<void> {
  await page.evaluate(() => { window.location.hash = '#/import'; });
  await expect(page.locator('[data-role="paste"]')).toBeVisible();
  await page.fill('[data-role="paste"]', JSON.stringify(payload));
  await page.click('[data-action="load"]');
  await expect(page.locator('.atlas-import-review')).toBeVisible();
}

/** Every character file of this browser's worlds. */
const everyFile = (page: Page): Promise<any[]> => page.evaluate(async () => {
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
/** The same, by name. */
const files = async (page: Page): Promise<Record<string, any>> => Object.fromEntries((await everyFile(page)).map(b => [b.name, b]));

/** The first batch, made into a world of this browser. */
async function firstWorld(page: Page): Promise<void> {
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
}

test('six chats as one paste: the person they all speak of stays one, and their friend keeps naming them', async ({ page }) => {
  await firstWorld(page);
  await bringIn(page, SIX);
  await expect(page.locator('input[name="imp-mode"][value="merge"]')).toBeChecked();
  await expect(page.locator('.atlas-import-preview')).toContainText('1 create');
  await expect(page.locator('.atlas-import-preview')).toContainText('2 added to');
  await expect(page.locator('[data-role="said"] li')).toHaveText(['Anselm Rook stands 6 times in this import']);
  // Who else speaks of him, before the press.
  await page.click('[data-open-type="character"]');
  await page.click('[data-open-name="character:0"]');
  await expect(page.locator('#imp-one-character-0 [data-role="linked-from"]')).toHaveText('Linked from: Bette Lund (Character), Cass Hale (Character)');
  await expect(page.locator('#imp-one-character-0 [data-role="named-in-text"]')).toHaveText('Named in the text of: Cass Hale (Character)');
  await page.click('[data-action="import"]');
  await expect(page.locator('.ow-toast', { hasText: '1 created, 2 added to, 1 text left as yours' })).toBeVisible();

  const all = await everyFile(page);
  expect(all.map(b => b.name).sort()).toEqual(['Anselm Rook', 'Bette Lund', 'Cass Hale']);
  const [anselm, bette, cass] = ['Anselm Rook', 'Bette Lund', 'Cass Hale'].map(name => all.find(b => b.name === name));
  expect(anselm).toMatchObject({
    background: 'Miller at Oste.', motivations: 'Wants the mill back.', physicality: 'Tall.', reputation: 'Honest.', birth_date: 312, friends: [bette.id, cass.id],
  });
  expect([bette.friends, cass.friends]).toEqual([[anselm.id], [anselm.id]]);
});

for (const tag of ['', ' @firefox']) {
  test(`a second batch is added to the first: the wish and the new friend come in, the old friend and the old text stay${tag}`, async ({ page }) => {
    await firstWorld(page);
    const before = await files(page);

    await bringIn(page, TWO);
    // The quick press goes into the world the first batch made, and says what it will do.
    await expect(page.locator('input[name="imp-mode"]').first()).toHaveValue('merge');
    await expect(page.locator('input[name="imp-mode"][value="merge"]')).toBeChecked();
    await expect(page.locator('input[name="imp-conflict"][value="add"]')).toBeChecked();
    await expect(page.locator('.atlas-import-preview')).toContainText('1 create');
    await expect(page.locator('.atlas-import-preview')).toContainText('1 added to');
    await page.click('[data-action="left"]');
    await expect(page.locator('[data-role="left"] .atlas-import-pair-head')).toHaveText('Anselm Rook: background');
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
