/**
 * The first minute after a paste, with no account: a chat's list of a story, pasted on a small laptop and
 * on a phone. The press that loads it is on the page, the world is named after its story, the review
 * opens into names and what links to them or speaks of them, and the first page names whom its picture left out.
 */
import { test, expect, type Page } from './engine';

const rooms = ['Net Loft', 'Boat Shed', 'Kitchen', 'Lamp Room', 'Cold Store', 'Attic', 'Wash House', 'Front Step'];
const people = ['Ivo Strand', 'Petra Holm', 'Sune Dahl', 'Aud Berg', 'Tor Vik', 'Liv Moe', 'Maren Quist'];
/** One list, each entry saying its own type: what an assistant gives when asked for a story's world. */
const STORY = [
  { type: 'location', name: 'Kelp House', description: 'A net-maker\'s house on the point.\n'.repeat(40) },
  ...rooms.map(name => ({ type: 'location', name, parent_location: 'Kelp House' })),
  ...people.map(name => ({ type: 'character', name, location: 'Kelp House' })),
  { type: 'object', name: 'Brass Key' },
  { type: 'event', name: 'The missing brass key', characters: ['Maren Quist', 'Ivo Strand'], objects: ['Brass Key'], description: 'Aud Berg saw it last.', x_mood: 'uneasy', atlas_note: 'for a tool' },
  { type: 'relation', name: 'Maren and Ivo', characters: ['Maren Quist', 'Ivo Strand'], events: ['The missing brass key'] },
  { type: 'narrative', name: 'A Winter at Kelp House', protagonist: 'Maren Quist', characters: ['Maren Quist', 'Ivo Strand'] },
];

async function walk(page: Page, size: { width: number; height: number }): Promise<void> {
  await page.setViewportSize(size);
  await page.goto('/#/import');

  await test.step('the press stays on the page, with the text in the box', async () => {
    const box = page.locator('[data-role="paste"]');
    const height = (await box.boundingBox())!.height;
    await box.fill(JSON.stringify(STORY, null, 2));
    await expect(page.locator('.atlas-import-live')).toContainText('20 elements');
    await expect(page.locator('[data-action="load"]')).toBeInViewport({ ratio: 1 });
    expect((await box.boundingBox())!.height).toBeCloseTo(height, 1);
    expect(await box.evaluate(b => b.scrollHeight > b.clientHeight && getComputedStyle(b).overflowY === 'auto')).toBe(true);
    await page.locator('[data-action="load"]').click();
  });

  await test.step('the world gets its story\'s name', async () => {
    await expect(page.locator('[data-role="world-name"]')).toHaveValue('A Winter at Kelp House');
    await expect(page.locator('[data-action="import"]')).toBeInViewport({ ratio: 1 });
  });

  await test.step('the review opens into names, and a name into what points at it', async () => {
    const events = page.locator('[data-open-type="event"]');
    await expect(events).toContainText('1 event');
    await expect(events).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('[data-open-name]')).toHaveCount(0);
    await events.focus();
    await page.keyboard.press('Enter');
    const event = page.locator('[data-open-name]', { hasText: 'The missing brass key' });
    await event.press('Enter');
    await expect(event).toHaveAttribute('aria-expanded', 'true');
    const one = page.locator('.atlas-import-one:not([hidden])');
    await expect(one.locator('dl')).toContainText('Maren Quist, Ivo Strand');
    await expect(one.locator('[data-role="linked-from"]')).toHaveText('Linked from: Maren and Ivo (Relation)');
    // A person's own field is shown; one a tool keeps for itself is not.
    await expect(one).toContainText('uneasy');
    await expect(one).not.toContainText('for a tool');
    await page.locator('[data-open-type="character"]').click();
    await expect(page.locator('[data-open-name]')).toHaveText(people.map(n => new RegExp(n)));
    const petra = page.locator('[data-open-name]', { hasText: 'Petra Holm' });
    if (size.width < 760) expect((await petra.boundingBox())!.height).toBeGreaterThanOrEqual(40);
    await petra.click();
    // Nobody but Maren and Ivo is linked to the key, and Aud stands in its text.
    await expect(page.locator('.atlas-import-one:not([hidden]) [data-role="linked-from"]')).toHaveText('Nothing else in this import links to it.');
    await expect(page.locator('.atlas-import-one:not([hidden]) [data-role="named-in-text"]')).toHaveCount(0);
    await petra.click();
    await page.locator('[data-open-name]', { hasText: 'Aud Berg' }).click();
    await expect(page.locator('.atlas-import-one:not([hidden]) [data-role="named-in-text"]')).toHaveText('Named in the text of: The missing brass key (Event)');
  });

  await page.locator('[data-action="import"]').click();
  const ask = page.locator('[data-modal="where-ask"]');
  const picture = page.locator('.atlas-home-picture');
  await expect(ask.or(picture).first()).toBeVisible();
  if (await ask.isVisible()) {
    await ask.locator('input[name="where"][value="browser"]').check();
    await ask.locator('[data-action="go"]').click();
  }

  await test.step('whom the story is about is on the first page, and the ones left out are a press away', async () => {
    await expect(picture.locator('.atlas-context-graph-node')).toHaveCount(13);
    const drawn = picture.locator('.atlas-context-graph-node-label');
    await expect(drawn.filter({ hasText: 'Maren Quist' })).toHaveCount(1);
    const more = picture.locator('button.atlas-context-graph-legend-more');
    await expect(more).toHaveText('+3 more not shown');
    await more.click();
    const left = picture.locator('.atlas-context-graph-more-list button');
    await expect(left).toHaveCount(3);
    const name = await left.first().locator('bdi').innerText();
    expect(await drawn.allInnerTexts()).not.toContain(name);
    await left.first().click();
    await expect(page).toHaveURL(/\/element\//);
    await expect(page.locator('.atlas-middle-content')).toContainText(name);
  });
}

for (const tag of ['', ' @firefox']) {
  for (const size of [{ width: 1366, height: 650 }, { width: 390, height: 664 }]) {
    test(`a pasted story, from the box to the first page, at ${size.width} x ${size.height}${tag}`, async ({ page }) => {
      await walk(page, size);
    });
  }
}
