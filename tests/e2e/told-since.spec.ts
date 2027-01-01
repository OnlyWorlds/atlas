/**
 * An Event grows after a story was made of it (1.174.0): over the story stands what came, one press puts it at the end as
 * an edit like any other, and "Leave it" puts it away until something more is told. Under a finger at 390, at a desk, and
 * in Firefox.
 */
import { test, expect, type Locator, type Page } from './engine';
import { world } from './wood-world';

const BEFORE = 'Joren left in the night.\n\nNobody heard the door.';
const TOLD = BEFORE;
const LAMP = 'He had the lamp with him.';
const DOG = 'The dog came after him at noon.';
const NAME = 'The night Joren left';

const editor = (page: Page) => page.locator('.atlas-writing-workspace-prose .ProseMirror');
const since = (page: Page) => page.locator('[data-role="told-since"]');
const one = (page: Page, type: string) => page.evaluate(async t => (await (window as any).__atlasTestApi.getActiveStore().listElements()).find((e: any) => e.type === t), type) as Promise<Record<string, any>>;
/** The Event tells this now, as a sync round or another program leaves it. */
const tells = (page: Page, id: string, description: string) => page.evaluate(async ({ id, description }) => {
  const api = (window as any).__atlasTestApi, store = api.getActiveStore();
  await store.updateElement(id, { description });
  api.patchData(await store.listElements());
}, { id, description });
const look = async (page: Page, name: string): Promise<void> => {
  if (!process.env.LOOK) return;
  for (const theme of ['dark', 'light']) {
    await page.evaluate(t => { document.documentElement.dataset.theme = t; }, theme);
    await page.waitForTimeout(250);
    await page.screenshot({ path: `${process.env.LOOK}/${name}-${theme}.png` });
  }
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
};

for (const face of [
  { name: 'a phone', width: 390, height: 780, touch: true, tag: '' },
  { name: 'a desk', width: 1440, height: 900, touch: false, tag: '' },
  { name: 'a desk, the other engines', width: 1440, height: 900, touch: false, tag: ' @firefox' },
]) test.describe(face.name, () => {
  test.use({ viewport: { width: face.width, height: face.height }, hasTouch: face.touch });
  const press = (l: Locator): Promise<void> => (face.touch ? l.tap() : l.click());

  /** A story made of the Event by its own press, left again, and the Event's text as it is later. */
  async function storyOf(page: Page, later: (joren: string) => string, TOLD = BEFORE): Promise<{ w: string; night: string; joren: string; story: string; text: string }> {
    const { w } = await world(page);
    const [night, joren] = await page.evaluate(async ({ TOLD, NAME }) => {
      const api = (window as any).__atlasTestApi, store = api.getActiveStore();
      const joren = await store.createElement('character', { name: 'Joren' });
      const night = await store.createElement('event', { name: NAME, description: TOLD });
      api.patchData(await store.listElements());
      return [night.id, joren.id] as string[];
    }, { TOLD, NAME });
    await page.evaluate(h => { window.location.hash = h; }, `#/w/${w}/element/${night}`);
    await press(page.locator('[data-action="told-go-on"]'));
    await expect(editor(page)).toContainText('Nobody heard the door.');
    const story = (await one(page, 'narrative')).id as string;
    await expect(since(page)).toHaveCount(0);
    await page.evaluate(h => { window.location.hash = h; }, `#/w/${w}/element/${night}`);
    await expect(editor(page)).toHaveCount(0);
    const text = later(joren);
    await tells(page, night, text);
    await page.evaluate(h => { window.location.hash = h; }, `#/w/${w}/writing/${story}`);
    await expect(editor(page)).toContainText('Nobody heard the door.');
    return { w, night, joren, story, text };
  }

  test(`what came is added at the end, undone in one step, saved, and not offered again${face.tag}`, async ({ page }) => {
    const { night, joren, text } = await storyOf(page, j => `${TOLD}\n\n[Joren](ow://character/${j}) came back in the morning.\n\n${LAMP}`);
    await expect(since(page).locator('.atlas-writing-notice-line')).toHaveText('The Event has more in it now than when this story was made from it.');
    await expect(since(page)).toContainText('Joren came back in the morning. He had the lamp with him.');
    // The name stands whole over the bar, and not as one letter in it.
    if (page.viewportSize()!.width < 560) await expect(page.locator('.atlas-writing-workspace-crumb-seg.is-current')).toBeHidden();
    await expect(since(page).getByRole('link', { name: 'The Event' })).toHaveAttribute('href', new RegExp(`/element/${night}$`));
    const add = page.getByRole('button', { name: 'Add it at the end' });
    for (const b of [add, page.getByRole('button', { name: 'Leave it' })]) {
      await expect(b).toBeInViewport({ ratio: 1 });
      if (face.touch) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    // It covers no line of the text.
    const [line, first] = [(await since(page).boundingBox())!, (await editor(page).locator('p').first().boundingBox())!];
    expect(line.y + line.height).toBeLessThanOrEqual(first.y);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    await look(page, `line-${face.width}`);

    await press(add);
    await expect(since(page)).toHaveCount(0);
    await expect(editor(page).locator('p')).toHaveText(['Joren left in the night.', 'Nobody heard the door.', 'Joren came back in the morning.', LAMP]);
    await expect(editor(page).locator('p').last()).toBeInViewport({ ratio: 1 });
    await expect(page.locator('.atlas-writing-workspace-wc-corner')).toContainText('Saved');
    await expect.poll(async () => (await one(page, 'narrative')).story).toBe(text);
    expect(await one(page, 'narrative')).toMatchObject({ characters: [joren], events: [night], atlas_told: { event: night, length: text.length } });
    expect((await one(page, 'event')).description).toBe(text);
    await look(page, `added-${face.width}`);

    await press(editor(page).locator('p').last());
    await page.keyboard.press('ControlOrMeta+z');
    await expect(editor(page).locator('p')).toHaveText(['Joren left in the night.', 'Nobody heard the door.']);
    await expect.poll(async () => (await one(page, 'narrative')).story).toBe(TOLD);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect.poll(async () => (await one(page, 'narrative')).story).toBe(text);
    await page.reload();
    await expect(editor(page).locator('p').last()).toHaveText(LAMP);
    await expect(since(page)).toHaveCount(0);
  });

  test(`left, and then only what is told after that is offered${face.tag}`, async ({ page }) => {
    const { night, text } = await storyOf(page, () => `${TOLD}\n\n${LAMP}`);
    await expect(since(page)).toContainText(LAMP);
    await press(page.getByRole('button', { name: 'Leave it' }));
    await expect(since(page)).toHaveCount(0);
    await expect.poll(async () => (await one(page, 'narrative')).atlas_told.length).toBe(text.length);
    expect((await one(page, 'narrative')).story).toBe(TOLD);
    await page.reload();
    await expect(editor(page)).toContainText('Nobody heard the door.');
    await expect(since(page)).toHaveCount(0);
    await tells(page, night, `${text}\n\n${DOG}`);
    await expect(since(page).locator('.atlas-writing-told-since-words')).toHaveText(DOG);
  });

  test(`over a long story it moves no line, and what was added is in sight${face.tag}`, async ({ page }) => {
    const long = [...Array.from({ length: 60 }, (_, i) => `He walked on, hour ${i}.`), 'Nobody heard the door.'].join('\n\n');
    const { night } = await storyOf(page, () => long, long);
    await expect(since(page)).toHaveCount(0);
    const mid = editor(page).locator('p').nth(30);
    await mid.evaluate(p => p.scrollIntoView({ block: 'center' }));
    const was = (await mid.boundingBox())!.y;
    await tells(page, night, `${long}\n\n${LAMP}`);
    await expect(since(page)).toBeVisible();
    expect(Math.abs((await mid.boundingBox())!.y - was)).toBeLessThan(2);
    await press(page.getByRole('button', { name: 'Add it at the end' }));
    const last = editor(page).locator('p').last();
    await expect(last).toHaveText(LAMP);
    await expect(last).toBeInViewport({ ratio: 1 });
    const [line, corner] = [(await last.boundingBox())!, (await page.locator('.atlas-writing-workspace-wc-corner').boundingBox())!];
    expect(line.y + line.height).toBeLessThanOrEqual(corner.y + 1);
    // A finger gets no keyboard over it; at a desk one writes on.
    expect(await editor(page).evaluate(e => e.contains(document.activeElement))).toBe(!face.touch);
  });
});
