/**
 * What somebody would like to find out next: left at Home's foot in one visit, under the world's name in the next, with
 * the names it holds to press; "I know now", Undo and "Something else".
 */
import { test, expect, type Page } from './engine';
import { world } from './wood-world';

const top = (page: Page) => page.locator('[data-role="find-out-top"]');
const foot = (page: Page) => page.locator('[data-role="find-out-foot"]');
const box = (page: Page) => page.getByLabel('Leave yourself a question for next time');
const QUESTION = 'Who is the guest at the inn?';

/** A world with an inn in it, Home open. */
async function inn(page: Page, description?: string): Promise<string> {
  const { w } = await world(page);
  await page.evaluate(async description => {
    const api = (window as any).__atlasTestApi, store = api.getActiveStore();
    await store.createElement('location', { name: 'The inn' });
    if (description) {
      const { getState, patchSlice } = await import('/src/core/state.ts' as string);
      await store.writeWorldMeta({ description });
      patchSlice('active', { ...getState().active, meta: { ...getState().active.meta, description } });
    }
    api.patchData(await store.listElements());
  }, description);
  await page.evaluate(w => { location.hash = `#/w/${w}`; }, w);
  await expect(foot(page)).toBeVisible();
  return w;
}
/** The next evening: the page opened again, its world read. */
/** No hand goes from its last letter to a reload in less; within 50 ms of it Firefox keeps nothing more. */
const HAND_MS = 120;
async function nextEvening(page: Page): Promise<void> {
  await page.waitForTimeout(HAND_MS);
  await page.reload();
  await page.waitForFunction(() => { const s = (window as any).__atlasTestApi?.getState(); return !!s?.active?.worldId && !s.data.loading; });
  await expect(page.locator('.atlas-world-home')).toBeVisible();
}
const scrolled = (page: Page) => page.locator('.atlas-world-home').evaluate(h => h.scrollTop);

for (const face of [
  { name: 'a phone', width: 390, height: 780, touch: true, tag: '' },
  { name: 'a desk', width: 1280, height: 800, touch: false, tag: ' @firefox' },
  { name: 'a desk in Chromium', width: 1280, height: 800, touch: false, tag: '' },
]) test.describe(face.name, () => {
  test.use({ viewport: { width: face.width, height: face.height }, hasTouch: face.touch });
  const press = (l: ReturnType<Page['locator']>) => (face.touch ? l.tap() : l.click());

  test(`left at the foot, it stands under the name the next time, and its name leads there${face.tag}`, async ({ page }) => {
    await inn(page);
    await press(box(page));
    await page.keyboard.type(QUESTION);
    // Nothing else is pressed: the page goes with the last letter just typed.
    await expect(top(page)).toHaveCount(0);
    await nextEvening(page);
    await expect(top(page).locator('.atlas-find-line')).toHaveText(QUESTION);
    await expect(top(page).locator('.atlas-find-said')).toHaveText(/^You left this here on \w+day\.$/);
    await expect(foot(page)).toHaveCount(0);
    await expect(page.getByText('Describe your world')).toHaveCount(0);
    expect(await scrolled(page)).toBe(0);
    // Right under the name and the line that says where the world is kept, nearly as large, and nothing wider than the window.
    const at = await page.evaluate(() => {
      const r = (s: string) => document.querySelector(s)!.getBoundingClientRect();
      const px = (s: string) => parseFloat(getComputedStyle(document.querySelector(s)!).fontSize);
      const home = document.querySelector('.atlas-world-home')!;
      return { gap: r('.atlas-find-line').top - r('.atlas-home-name-row + [data-role="where-kept"]').bottom, line: px('.atlas-find-line'), name: px('.atlas-home-world-name'), wide: home.scrollWidth - home.clientWidth, press: r('[data-find-key="know"]').height };
    });
    expect(at.gap).toBeGreaterThanOrEqual(0);
    expect(at.gap).toBeLessThan(16);
    expect([at.line, at.name]).toEqual([21, 22]);
    expect(at.wide).toBe(0);
    if (face.touch) expect(at.press).toBeGreaterThanOrEqual(44);

    await press(top(page).getByRole('link', { name: 'The inn' }));
    await expect(page.locator('[data-role="element-name"]')).toContainText('The inn');
    await page.goBack();
    await expect(top(page).locator('.atlas-find-line')).toHaveText(QUESTION);
  });

  test(`"I know now", "Not yet", and "Something else"${face.tag}`, async ({ page }) => {
    await inn(page);
    await press(box(page));
    await page.keyboard.type(QUESTION);
    await nextEvening(page);
    await press(page.getByRole('button', { name: 'I know now' }));
    await expect(top(page)).toHaveCount(0);
    await expect(box(page)).toHaveValue('');
    await expect(page.getByText('Describe your world'), 'no other task where their question stood').toHaveCount(0);
    await expect(page.getByText('Put away')).toHaveCount(0);
    await press(page.getByRole('button', { name: 'Not yet' }));
    await expect(top(page).locator('.atlas-find-line')).toHaveText(QUESTION);

    await press(page.getByRole('button', { name: 'I know now' }));
    await page.keyboard.type('My own brother');
    await expect(page.getByRole('button', { name: 'Not yet' })).toHaveCount(0);
    await press(page.getByRole('button', { name: 'Done' }));
    await expect(page.getByText('Put this with')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Done' })).toHaveCount(0);
    await press(page.locator('[data-role="find-out-known"] textarea'));
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Delete');
    await page.keyboard.press('Enter');
    await press(page.getByRole('button', { name: 'Not yet' }));
    await expect(top(page).locator('.atlas-find-line')).toHaveText(QUESTION);

    const before = await page.locator('.atlas-home-statline').boundingBox();
    await press(page.getByRole('button', { name: 'Something else' }));
    await expect(box(page)).toBeFocused();
    await expect(box(page)).toHaveValue(QUESTION);
    const during = await page.locator('.atlas-home-statline').boundingBox();
    expect(Math.abs(during!.y - before!.y), 'nothing under it moves as it opens').toBeLessThanOrEqual(1);
    // The old line is selected: the first letter begins another one. A press beside it, on nothing, keeps what was typed.
    await page.keyboard.type('Who keeps the inn?');
    const line = (await page.locator('.atlas-home-statline').boundingBox())!;
    if (face.touch) await page.touchscreen.tap(line.x + line.width / 2, line.y + line.height + 12);
    else await page.mouse.click(line.x + line.width / 2, line.y + line.height + 12);
    await expect(top(page).locator('.atlas-find-line')).toHaveText('Who keeps the inn?');
    const [know, other] = await Promise.all(['I know now', 'Something else'].map(async name => (await page.getByRole('button', { name }).boundingBox())!));
    expect(Math.abs(know.y - other.y), 'the two presses on one line').toBeLessThanOrEqual(1);
    await nextEvening(page);
    await expect(top(page).locator('.atlas-find-line')).toHaveText('Who keeps the inn?');

    // Nothing written and the page closed: it is there again. Ended with Done, it is gone, and that is said.
    await press(page.getByRole('button', { name: 'I know now' }));
    await nextEvening(page);
    await expect(top(page).locator('.atlas-find-line')).toHaveText('Who keeps the inn?');
    await press(page.getByRole('button', { name: 'I know now' }));
    await press(page.getByRole('button', { name: 'Done' }));
    await expect(page.getByText('Put away.')).toBeVisible();
    await nextEvening(page);
    await expect(foot(page)).toBeVisible();
    await expect(top(page)).toHaveCount(0);
  });

  test(`a press on something else while the line has the caret is not lost${face.tag}`, async ({ page }) => {
    await inn(page);
    await press(box(page));
    await page.keyboard.type(QUESTION);
    // A redraw waits for the line, and runs as the press ends it.
    await page.evaluate(async () => {
      const api = (window as any).__atlasTestApi, store = api.getActiveStore();
      await store.createElement('character', { name: 'Odo Marsh' });
      api.patchData(await store.listElements());
    });
    await press(page.locator('.atlas-home-continue-row', { hasText: 'The inn' }));
    await expect(page.locator('[data-role="element-name"]')).toContainText('The inn');
    await page.goBack();
    await expect(box(page)).toHaveValue(QUESTION);
  });
});

test('long and right to left: whole, inside the window, and the names beside it in their order', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await inn(page, 'A coast and its inn.');
  const long = `מי האורח בפונדק? ${'Supercalifragilistic'.repeat(6)} at the inn`;
  await box(page).fill(long);
  await nextEvening(page);
  await expect(top(page).locator('.atlas-find-line')).toHaveText(long);
  expect(await page.locator('.atlas-world-home').evaluate(h => h.scrollWidth - h.clientWidth)).toBe(0);
  await expect(page.locator('.atlas-home-world-description + [data-role="find-out-top"]')).toBeVisible();
});

test('whoever knows now writes it under their question, and a press puts it at the end of somebody\'s text', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await inn(page);
  await page.evaluate(async () => {
    const api = (window as any).__atlasTestApi, store = api.getActiveStore();
    await store.createElement('character', { name: 'Aagje Dorn', description: 'She keeps the light.' });
    api.patchData(await store.listElements());
  });
  await box(page).fill('Who was the fourth one in the boat?');
  await nextEvening(page);
  await page.getByRole('button', { name: 'I know now' }).click();
  const known = page.locator('[data-role="find-out-known"]');
  await expect(known.locator('textarea')).toBeFocused();
  await page.keyboard.type("Aagje's own brother");
  await page.keyboard.press('Enter');
  await expect(known.locator('.atlas-find-press')).toHaveText(['Aagje Dorn', 'Somebody new']);

  // The next evening both lines stand there, and her name leads to her text with the answer at its end.
  await nextEvening(page);
  const found = page.locator('[data-role="find-out-found"]');
  await expect(found).toContainText('Who was the fourth one in the boat?');
  await found.getByRole('button', { name: 'Aagje Dorn' }).click();
  const text = page.locator('.atlas-edit-popover textarea, .atlas-field-inline-textarea');
  await expect(text).toHaveValue("She keeps the light.\n\nAagje's own brother");
  await page.goBack();
  await expect(text, 'the page is left, and its editor with it').toHaveCount(0);
  await expect(found, 'nothing is gone before it is kept there').toContainText("Aagje's own brother");
  await found.getByRole('button', { name: 'Aagje Dorn' }).click();
  await expect(text).toBeVisible();
  await text.press('Control+Enter');
  await expect(page.locator('.atlas-field[data-field="description"]')).toContainText("Aagje's own brother");
  await page.goBack();
  await expect(page.locator('.atlas-world-home')).toBeVisible();
  await expect(found).toHaveCount(0);
});

test('somebody new in the answer is made with it as their text', async ({ page }) => {
  await inn(page);
  await box(page).fill('Who was the fourth one in the boat?');
  await nextEvening(page);
  await page.getByRole('button', { name: 'I know now' }).click();
  await page.keyboard.type('a brother nobody spoke of');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Somebody new' }).click();
  const card = page.locator('[data-role="find-out-new"]');
  await expect(card.getByLabel('Name')).toBeFocused();
  await expect(card.getByLabel('About them')).toHaveValue('a brother nobody spoke of');
  await expect(card.locator('.atlas-tie-line'), 'nobody is named, so nobody is asked about').toHaveCount(0);
  await page.keyboard.type('Wim');
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-role="find-out-found"]')).toContainText('is in your world now.');
  await page.locator('[data-role="find-out-found"]').getByRole('link', { name: 'Wim' }).click();
  await expect(page.locator('.atlas-field[data-field="description"]')).toContainText('a brother nobody spoke of');
  await page.goBack();
  await expect(page.locator('.atlas-world-home')).toBeVisible();
  await expect(page.locator('[data-role="find-out-found"]')).toHaveCount(0);
});

for (const how of ['as it comes', 'with empty fields hidden and fields edited in their row']) test(`somebody with no text yet gets the answer as their first, ${how}`, async ({ page }) => {
  await inn(page);
  await page.evaluate(async set => {
    const api = (window as any).__atlasTestApi, store = api.getActiveStore();
    await store.createElement('character', { name: 'Aagje Dorn' });
    api.patchData(await store.listElements());
    if (!set) return;
    const { getState, patchSlice } = await import('/src/core/state.ts' as string), { saveRegistry } = await import('/src/registry/registry.ts' as string);
    const reg = { ...getState().registry, editor_settings: { ...getState().registry.editor_settings, hide_empty_fields: true, field_edit_mode: 'inline-single' } };
    saveRegistry(reg); patchSlice('registry', reg);
  }, how !== 'as it comes');
  await box(page).fill('Who was the fourth one in the boat?');
  await nextEvening(page);
  await page.getByRole('button', { name: 'I know now' }).click();
  await page.keyboard.type("Aagje's own brother");
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-role="find-out-known"]').getByRole('button', { name: 'Aagje Dorn' })).toBeFocused();
  await page.keyboard.press('Enter');
  const text = page.locator('.atlas-edit-popover textarea');
  await expect(text).toHaveValue("Aagje's own brother");
  await text.press('Control+Enter');
  await expect(text).toHaveCount(0);
  // It is in sight on their page too, in the box or in the row.
  await expect.poll(() => page.locator('[data-field="description"]').first().evaluate(r => r.querySelector('textarea')?.value ?? r.textContent)).toContain("Aagje's own brother");
  await expect.poll(() => page.evaluate(async () => (await (window as any).__atlasTestApi.getActiveStore().listElements()).find((e: any) => e.name === 'Aagje Dorn').description)).toBe("Aagje's own brother");
  await page.goBack();
  await expect(page.locator('.atlas-world-home')).toBeVisible();
  await expect(page.locator('[data-role="find-out-found"]')).toHaveCount(0);
});
