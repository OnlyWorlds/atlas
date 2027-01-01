/**
 * A story is written before anything is asked of it (1.169.0): the door, three lines, Create, and its first line is its
 * name, the text to the last space as it was typed; a page loaded again halfway keeps it. And what no key takes away:
 * Escape leaves the field, Ctrl+Enter creates, and a text whose card is not in sight says that it waits. The box grows
 * with what is in it, up to 60% of the window; on a phone it stands right under the room bar.
 */
import { test, expect, type Page } from './engine';
import { expectDoorsShut, openDoor } from './strand-door';

const card = (page: Page) => page.locator('[data-role="strand-card"][data-card-slot="opener"]');
const text = (page: Page) => card(page).locator('[data-field="text"]');
const name = (page: Page) => card(page).locator('[data-field="name"]');
const waits = (page: Page) => page.locator('[data-role="strand-story-waits"]');
const go = (page: Page, hash: string) => page.evaluate(h => { window.location.hash = h; }, hash);
const worldOpen = (page: Page) => page.waitForFunction(() => {
  const s = (window as any).__atlasTestApi?.getState();
  return !!s?.active?.worldId && !s.data.loading;
});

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
  await worldOpen(page);
  const wid = await page.evaluate(() => (window as any).__atlasTestApi.getState().active.worldId as string);
  await home(page, wid);
  return wid;
}
async function home(page: Page, wid: string): Promise<void> {
  await go(page, `#/w/${wid}/home`);
  await expect(page.locator('.atlas-world-home')).toBeVisible();
}
/** What the world's files hold, once no write runs. */
async function onDisk(page: Page): Promise<{ mark: any; all: any[] }> {
  await expect.poll(() => page.evaluate(async () => ((await import('/src/middle/home-strand-model.ts' as string)) as any).memory.inFlight.size)).toBe(0);
  return page.evaluate(async () => {
    const store = (window as any).__atlasTestApi.getActiveStore();
    return { mark: (await store.readWorldMeta()).x_strand ?? null, all: await store.listElements() };
  });
}

const LINES = ['"The ferry did not come back."', '  Nobody said so, not that night.', 'Mara lit the lamp, and then the other one. '];
const WRITTEN = LINES.join('\n');

for (const size of [{ n: 'desk', width: 1366, height: 768 }, { n: 'phone', width: 390, height: 844 }]) for (const tag of ['', ' @firefox']) {
  test(`the door, three lines, a reload halfway, Create: the first line is its name, ${size.n}${tag}`, async ({ page }, info) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    const wid = await setup(page);
    await expectDoorsShut(page);
    await openDoor(page, 'opener');
    await expect(card(page).locator('label')).toHaveText(['What happened?', 'Name, if it has one']);
    await expect(page.getByRole('heading', { name: 'What happened?' })).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'What happened?' })).toBeFocused();
    await expect(card(page).locator('input[type="radio"], [data-field="when"]')).toHaveCount(0);
    await page.keyboard.type(LINES[0]);
    await page.keyboard.press('Enter');
    await page.keyboard.type(LINES[1]);
    await expect(name(page)).toHaveAttribute('placeholder', 'The ferry did not come back');
    await expect(name(page)).toHaveValue('');

    await page.reload();
    await worldOpen(page);
    await home(page, wid);
    // Nobody pressed anything: the card stands open with the text, and has neither the caret nor the page.
    await expect(card(page)).toBeVisible();
    await expect(text(page)).not.toBeFocused();
    expect(await page.locator('.atlas-world-home').evaluate(h => h.scrollTop)).toBe(0);
    await expect(text(page)).toHaveValue(`${LINES[0]}\n${LINES[1]}`);
    await expect(name(page)).toHaveAttribute('placeholder', 'The ferry did not come back');
    await text(page).focus();
    await page.keyboard.press('Control+End');
    await page.keyboard.press('Enter');
    await page.keyboard.type(LINES[2]);
    await page.screenshot({ path: info.outputPath(`written-${size.n}.png`) });
    await card(page).locator('[data-act="make"]').click();
    await expect(page.locator('[data-box="narrative"] .atlas-home-strand-name')).toHaveText('The ferry did not come back');
    const { mark, all } = await onDisk(page);
    expect(all.map(e => [e.type, e.name, e.story])).toEqual([['narrative', 'The ferry did not come back', WRITTEN]]);
    expect(mark).toEqual({ narrative: all[0].id, character: null, location: null });
    expect(await page.evaluate(() => Object.keys(sessionStorage).filter(k => k.startsWith('atlas_story_')))).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
}

for (const tag of ['', ' @firefox']) {
  test(`by the keyboard: Escape takes nothing, an emptied box holds nothing, Ctrl+Enter creates${tag}`, async ({ page }) => {
    await setup(page);
    await openDoor(page, 'opener');
    const long = 'The ferry did not come back that night. '.repeat(6);
    await text(page).fill(long);
    await page.keyboard.press('Escape');
    await expect(text(page)).not.toBeFocused();
    await page.keyboard.press('Escape');
    await expect(text(page)).toHaveValue(long);
    // Tab goes on inside the card, from its beginning.
    await page.keyboard.press('Tab');
    await expect(text(page)).toBeFocused();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Delete');

    await page.keyboard.press('Control+Enter');
    await expect(card(page).locator('[data-role="strand-card-note"]')).toHaveText('Write a line first');
    await expect(text(page)).toBeFocused();
    await page.keyboard.type('It snowed.');
    await page.keyboard.press('Control+Enter');
    await expect(page.locator('[data-box="narrative"] .atlas-home-strand-name')).toHaveText('It snowed');
    expect((await onDisk(page)).all.map(e => e.story)).toEqual(['It snowed.']);
  });

  test(`the box is seven rows, grows with what is in it and stops at 60% of the window${tag}`, async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await setup(page);
    await openDoor(page, 'opener');
    const at = () => text(page).evaluate(e => ({ height: e.getBoundingClientRect().height, row: parseFloat(getComputedStyle(e).lineHeight), cut: e.scrollHeight - e.clientHeight, home: document.querySelector('.atlas-world-home')!.scrollTop }));
    const empty = await at();
    expect(empty.height).toBeGreaterThanOrEqual(7 * empty.row);
    expect(empty.height).toBeLessThan(8.5 * empty.row);
    await text(page).fill(Array.from({ length: 12 }, (_, i) => `Line ${i}`).join('\n'));
    const twelve = await at();
    expect(twelve.height).toBeGreaterThanOrEqual(12 * twelve.row);
    expect(twelve.cut).toBeLessThanOrEqual(1);
    await text(page).fill(Array.from({ length: 200 }, (_, i) => `Line ${i}`).join('\n'));
    const many = await at();
    expect(Math.abs(many.height - 0.6 * 768)).toBeLessThanOrEqual(1);
    // A line more, and the page stands where it stood.
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End');
    // Safari brings the foot of the box into sight with the first keys, a little at each: from there on the page stands.
    await page.keyboard.type('.\nOne.');
    const before = await at();
    await page.keyboard.type('\nAnd one.');
    // Firefox brings its last pixel into sight at one of the first line breaks (measured at each key), and no more.
    expect(Math.abs((await at()).home - before.home)).toBeLessThanOrEqual(1);
    await text(page).fill('One line.');
    expect((await at()).height).toBe(empty.height);
  });
}

for (const tag of ['', ' @firefox']) test(`a text whose card is not in sight says that it waits, and one press has it back${tag}`, async ({ page }) => {
  const wid = await setup(page);
  await openDoor(page, 'opener');
  await text(page).fill(WRITTEN);
  await page.locator('[data-strand-key="start:character"]').click();
  await expect(waits(page)).toContainText("You were writing a story here that isn't created yet.");
  await waits(page).getByRole('button', { name: 'Go on writing' }).click();
  await expect(text(page)).toHaveValue(WRITTEN);
  await expect(text(page)).toBeFocused();
  await expect(waits(page)).toHaveCount(0);

  // Somebody else's story is the strand's meanwhile, among many other things: a reload opens Home on the Strand, and says it.
  await page.evaluate(async () => {
    const store = (window as any).__atlasTestApi.getActiveStore();
    for (let i = 0; i < 14; i++) await store.createElement('object', { name: `Thing ${i}` });
    const theirs = await store.createElement('narrative', { name: 'Theirs' });
    await store.writeWorldMeta({ x_strand: { narrative: theirs.id, character: null, location: null } });
  });
  await page.reload();
  await worldOpen(page);
  await home(page, wid);
  await expect(page.locator('[data-role="home-tabs"] [data-tab="strand"]')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('[data-slot="opener"]').locator(waits(page))).toBeVisible();
  await waits(page).getByRole('button', { name: 'Go on writing' }).click();
  await expect(card(page)).toContainText('in place of Theirs.');
  await expect(text(page)).toHaveValue(WRITTEN);
});

test.describe('under a finger', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  /** How far under the room bar the question over the text stands. */
  const under = (page: Page) => text(page).evaluate(e => Math.round((e as HTMLTextAreaElement).labels[0].getBoundingClientRect().top - document.querySelector('.atlas-world-home')!.getBoundingClientRect().top));

  test('letters no phone zooms for, every press a thumb, Create as wide as the card', async ({ page }, info) => {
    await setup(page);
    await page.locator('[data-strand-key="start:opener"]').tap();
    await text(page).fill('It snowed.');
    expect(await text(page).evaluate(e => [getComputedStyle(e).fontSize, getComputedStyle(e).resize])).toEqual(['17px', 'none']);
    expect(await name(page).evaluate(e => parseFloat(getComputedStyle(e).fontSize))).toBeGreaterThanOrEqual(16);
    const make = card(page).locator('[data-act="make"]');
    for (const b of [make, name(page)]) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(Math.abs((await make.boundingBox())!.width - (await text(page).boundingBox())!.width)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: info.outputPath('finger.png') });
  });

  test('the question and its text stand under the room bar when the caret comes and when the keyboard does, and never moves once somebody writes', async ({ page }) => {
    await setup(page);
    await page.locator('[data-strand-key="start:opener"]').tap();
    await expect.poll(() => under(page)).toBe(8);
    await page.locator('.atlas-world-home').evaluate(h => { h.scrollTop -= 60; });
    await page.setViewportSize({ width: 390, height: 460 });
    await expect.poll(() => under(page)).toBe(8);
    await page.keyboard.type('It snowed.');
    await page.locator('.atlas-world-home').evaluate(h => { h.scrollTop -= 60; });
    const at = await under(page);
    await page.setViewportSize({ width: 390, height: 420 });
    await page.waitForTimeout(300);
    expect(await under(page)).toBe(at);
  });
});
