/**
 * A world's strand in three (Atlas 1.144.0): a story or something that happened, a Character and a Location,
 * begun with any of them. Each start to the end with every field read back from disk, at a desk and at 390;
 * the same by the keyboard alone; a pick that writes nothing before Use, and a link that is taken only after
 * it was said; a box's own ticks; what is typed and ticked through a pull; a small world with no mark offered
 * what it holds; a strand of five, half and whole; and a view-only world begun with an Event.
 */
import { test, expect, type Page } from './engine';
import { ADD_WORLD, addWorld } from './add-world';
import { doors, expectDoorsShut, openDoor } from './strand-door';

const AT = '2026-12-26T00:00:00.000Z';
const S = '0192a000-0000-7000-8000-000000a00001';
const E = '0192a000-0000-7000-8000-000000a00011';
const L = '0192a000-0000-7000-8000-000000a00021';
const O = '0192a000-0000-7000-8000-000000a00022';
const C = '0192a000-0000-7000-8000-000000a00031';
const LONG = 'The Long Harbour Under the Seven Grey Lighthouses of Saltmere-on-the-Outermost-Shoal';

const go = (page: Page, hash: string) => page.evaluate(h => { window.location.hash = h; }, hash);

/** A new browser world, on its Home. */
async function setupWorld(page: Page): Promise<string> {
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.evaluate(async () => { await (window as any).__atlasTestApi.resetAll(); });
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.waitForSelector('.atlas-shell');
  await page.evaluate(async () => {
    const api = (window as any).__atlasTestApi;
    const root = await navigator.storage.getDirectory();
    api.setNextDirectory(await root.getDirectoryHandle('strand-three-root', { create: true }));
  });
  await page.evaluate(() => (window as any).__atlasTestApi.setupHomeFolder());
  await page.waitForSelector(ADD_WORLD);
  await addWorld(page, 'create-local');
  const dialog = page.locator('[data-modal="create-world"]');
  await page.locator('input[name="world-name"]').waitFor();
  // Firefox has no folder mode, so its dialog draws no choice: a browser world is the only kind there.
  const where = dialog.locator('input[name="where"][value="browser"]');
  if (await where.count()) await where.check();
  await page.fill('input[name="world-name"]', 'Grey Shoal');
  await dialog.locator('[data-action="pick"]').click();
  await page.waitForFunction(() => {
    const s = (window as any).__atlasTestApi.getState();
    return !!s.active?.worldId && !s.data.loading;
  });
  const wid = await page.evaluate(() => (window as any).__atlasTestApi.getState().active.worldId as string);
  await go(page, `#/w/${wid}/home`);
  await expect(page.locator('.atlas-world-home')).toBeVisible();
  return wid;
}

/** Home opened again: another room, then back. */
async function reopenHome(page: Page, wid: string): Promise<void> {
  await go(page, `#/w/${wid}/settings`);
  await expect(page.locator('.atlas-world-home')).toHaveCount(0);
  await go(page, `#/w/${wid}`);
  await expect(page.locator('.atlas-world-home')).toBeVisible();
}

async function put(page: Page, type: string, id: string, name: string, extra: Record<string, unknown> = {}): Promise<void> {
  await page.evaluate(async ({ type, id, name, extra, at }) => {
    const api = (window as any).__atlasTestApi;
    const store = api.getActiveStore();
    await store.createElementVerbatim(type, { id, type, name, local_updated_at: at, ...extra });
    api.patchData(await store.listElements());
  }, { type, id, name, extra, at: AT });
}
async function setMark(page: Page, mark: unknown): Promise<void> {
  await page.evaluate(async m => {
    const api = (window as any).__atlasTestApi;
    await api.getActiveStore().writeWorldMeta({ x_strand: m });
    const { getState, patchActiveMeta } = await import('/src/core/state.ts');
    patchActiveMeta(getState().active!.worldId, { x_strand: m } as never);
  }, mark);
}
/** The world built one element at a time under a mounted Home is opened as a person opens it: the tab memory forgotten. */
async function openFresh(page: Page, wid: string): Promise<void> {
  await page.evaluate(async () => { ((await import('/src/middle/home-strand.ts')) as any).resetStrandTabForTests(); });
  await reopenHome(page, wid);
}
/** A press writes the mark first and the ties after it, and the box shows between the two: the disk is read once no write runs.
 *  Polled from here: `waitForFunction` takes an async predicate's promise for a yes and never waits. */
const written = (page: Page): Promise<void> =>
  expect.poll(() => page.evaluate(async () => ((await import('/src/middle/home-strand-model.ts')) as any).memory.inFlight.size)).toBe(0);
const markOnDisk = async (page: Page): Promise<unknown> => {
  await written(page);
  return page.evaluate(async () => ((await (window as any).__atlasTestApi.getActiveStore().readWorldMeta()).x_strand ?? null));
};
const onDisk = async (page: Page, id: string): Promise<Record<string, unknown>> => {
  await written(page);
  return page.evaluate(async i => (await (window as any).__atlasTestApi.getActiveStore().listElements()).find((e: any) => e.id === i) ?? {}, id);
};
const idByName = (page: Page, name: string): Promise<string> =>
  page.evaluate(async n => (await (window as any).__atlasTestApi.getActiveStore().listElements()).find((e: any) => e.name === n)?.id ?? '', name);

const panel = (page: Page) => page.locator('[data-role="home-strand"]');
const card = (page: Page) => page.locator('[data-role="strand-card"][data-mode="make"]');
const title = (page: Page) => card(page).locator('.atlas-home-strand-card-title > span:last-child');
const field = (page: Page, f: 'name' | 'text' | 'when') => card(page).locator(`[data-field="${f}"]`);
const tick = (page: Page, key: string) => card(page).locator(`[data-tie="${key}"]`);
const lines = (page: Page) => card(page).locator('[data-ties] .atlas-home-strand-way-words');
const box = (page: Page, type: string) => panel(page).locator(`[data-box="${type}"]`);
const boxName = (page: Page, type: string) => box(page, type).locator('.atlas-home-strand-name');
const belongs = (page: Page, type: string) => box(page, type).locator('[data-act="ties"] > span:first-child');
const slots = (page: Page) => panel(page).locator('[data-slot]').evaluateAll(els => els.map(e => e.getAttribute('data-slot')));
const promise = (page: Page) => panel(page).locator('[data-role="strand-promise"]');

async function answer(page: Page, slot: string, type: string, name: string): Promise<string> {
  await expect(card(page)).toHaveAttribute('data-card-slot', slot);
  await field(page, 'name').fill(name);
  await card(page).locator('[data-act="make"]').click();
  await expect(boxName(page, type)).toHaveText(name);
  return idByName(page, name);
}

// Another page of OnlyWorlds quotes these two, letter for letter (tests/unit/quoted-words.test.ts says why).
test('the words another page quotes: Create a world, Character', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.evaluate(async () => { await (window as any).__atlasTestApi.resetAll(); });
  await page.goto('/');
  await expect(page.locator('.atlas-landing-btn[data-action="start-world"]')).toHaveText('Create a world');
  await setupWorld(page);
  await expect(doors(page).first().locator('.atlas-home-door-title')).toHaveText('Character');
  await doors(page).first().click();
  await expect(card(page)).toHaveAttribute('data-card-slot', 'character');
});

const SIZES = [{ name: 'desk', width: 1366, height: 768 }, { name: 'phone', width: 390, height: 844 }] as const;

for (const size of SIZES) {
  for (const tag of ['', ' @firefox']) {
    test(`begun with a story, ${size.name}: each question, each tie, read back from disk${tag}`, async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      const wid = await setupWorld(page);
      await expect(page.locator('[data-role="home-tabs"]')).toHaveCount(0);
      await expectDoorsShut(page);
      await openDoor(page, 'opener');
      await expect(title(page)).toHaveText('What happened?');
      await expect(card(page).locator('[data-act="skip"]')).toHaveCount(0);
      const story = await answer(page, 'opener', 'narrative', 'The salt winter');
      expect(await markOnDisk(page)).toEqual({ narrative: story, character: null, location: null });

      await expect(title(page)).toHaveText('Create a Character who was involved.');
      await expect(field(page, 'name')).toBeFocused();
      await expect(lines(page)).toHaveText(['They take the lead.', 'They play a part.']);
      await field(page, 'name').pressSequentially('Mara');
      await expect(lines(page)).toHaveText(['Mara takes the lead.', 'Mara plays a part.']);
      await expect(field(page, 'name')).toBeFocused();
      const mara = await answer(page, 'character', 'character', 'Mara');
      expect(await markOnDisk(page)).toEqual({ narrative: story, character: mara, location: null });
      expect((await onDisk(page, story)).protagonist).toBe(mara);
      await expect(belongs(page, 'character')).toHaveText('takes the lead');

      await expect(title(page)).toHaveText('Create a Location.');
      await expect(tick(page, 'here')).toBeChecked();
      await expect(tick(page, 'born')).not.toBeChecked();
      await expect(tick(page, 'placed')).toBeChecked();
      // The whole row is pressable, not the box alone.
      await card(page).locator('.atlas-home-strand-way', { hasText: 'was born here' }).click();
      await expect(tick(page, 'born')).toBeChecked();
      const harbour = await answer(page, 'location', 'location', 'Grey Harbour');
      expect(await markOnDisk(page)).toEqual({ narrative: story, character: mara, location: harbour });
      expect(await onDisk(page, mara)).toMatchObject({ location: harbour, birthplace: harbour });
      expect((await onDisk(page, story)).locations).toEqual([harbour]);
      await expect(belongs(page, 'location')).toHaveText('Mara is here now, Mara was born here, The salt winter involves it');
      await expect(page.locator('[data-role="strand-whole"]')).toContainText('Your world has its first three. Everything else grows from here.');
      await expect(panel(page).locator('[data-role="strand-lines"], [data-role="strand-join"]')).toHaveCount(0);

      // Home opened again: both tabs, the Strand first, and on the Picture the three in the block's first cells.
      await reopenHome(page, wid);
      await expect(page.locator('[data-role="home-tabs"] [data-tab="strand"]')).toHaveAttribute('aria-selected', 'true');
      await page.locator('[data-role="home-tabs"] [data-tab="picture"]').click();
      const at = async (id: string) => {
        const c = page.locator(`[data-role="home-grid"] [data-grid-id="${id}"]`);
        await expect(c).toBeVisible();
        return [await c.getAttribute('data-line'), await c.getAttribute('data-pos'), await c.getAttribute('data-row')];
      };
      expect(await at(story)).toEqual(['0', '0', '0']);
      expect(await at(mara)).toEqual(['0', '0', '1']);
      expect(await at(harbour)).toEqual(['0', '1', '1']);
    });

    test(`begun with a Character, then an Event from the world, ${size.name}: each card keeps what was typed on it, no filled box moves${tag}`, async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      const wid = await setupWorld(page);
      await openDoor(page, 'character');
      await expect(title(page)).toHaveText('Name someone in your world: a Character.');
      await expect(field(page, 'when')).toHaveCount(0);
      await field(page, 'name').fill('Mara');
      await field(page, 'text').fill('Keeps the light.');
      await openDoor(page, 'location');
      await expect(field(page, 'name')).toHaveValue('');
      await openDoor(page, 'character');
      await expect(field(page, 'name')).toHaveValue('Mara');
      await expect(field(page, 'text')).toHaveValue('Keeps the light.');
      await expect(field(page, 'name')).toBeFocused();
      await put(page, 'event', E, 'The Founding', { start_date: 12 });
      await card(page).locator('[data-act="make"]').click();
      await expect(boxName(page, 'character')).toHaveText('Mara');
      const mara = await idByName(page, 'Mara');
      expect(await markOnDisk(page)).toEqual({ character: mara, location: null });
      expect((await onDisk(page, mara)).description).toBe('Keeps the light.');

      await expect(title(page)).toHaveText('Create a story, or something that happened with Mara.');
      await expect(card(page)).toHaveAttribute('data-kind', 'narrative');
      await expect(card(page).locator('input[type="radio"]')).toHaveCount(0);
      await expect(lines(page)).toHaveText(['Mara takes the lead.', 'Mara plays a part.']);
      await card(page).locator('[data-role="strand-have"]').getByRole('button', { name: 'The Founding' }).click();
      await expect(card(page)).toHaveAttribute('data-kind', 'event');
      await expect(lines(page)).toHaveText(['Mara was involved.']);
      await card(page).locator('[data-act="use"]').click();
      await expect(boxName(page, 'event')).toHaveText('The Founding');
      expect(await onDisk(page, E)).toMatchObject({ type: 'event', start_date: 12, characters: [mara] });
      expect(await markOnDisk(page)).toEqual({ event: E, character: mara, location: null });
      expect(await slots(page)).toEqual(['character', 'opener', 'location']);
      await expect(title(page)).toHaveText('Create a Location for Mara.');
      await answer(page, 'location', 'location', 'Grey Harbour');
      expect(await slots(page)).toEqual(['character', 'opener', 'location']);
      await reopenHome(page, wid);
      expect(await slots(page)).toEqual(['opener', 'character', 'location']);
      await expect(belongs(page, 'character')).toHaveText('was involved');
    });
  }
}

for (const size of SIZES) {
  test(`three doors of one size, ${size.name}: none has the focus, and the row stands where the first door stood`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    await setupWorld(page);
    await expectDoorsShut(page);
    expect(await page.evaluate(() => document.activeElement!.closest('[data-role="home-strand"]'))).toBeNull();
    const rects = () => doors(page).evaluateAll(els => els.map(e => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: Math.round(r.width), h: Math.round(r.height) }; }));
    const was = await rects();
    expect(new Set(was.map(r => r.w)).size).toBe(1);
    if (size.name === 'desk') expect(new Set(was.map(r => `${r.y} ${r.h}`)).size).toBe(1);
    else expect([new Set(was.map(r => r.x)).size, was[0].y < was[1].y && was[1].y < was[2].y]).toEqual([1, true]);
    await openDoor(page, 'location');
    const row = await rects();
    expect(new Set(row.map(r => r.y)).size).toBe(1);
    expect([row[0].x, row[0].y]).toEqual([was[0].x, was[0].y]);
    if (size.name === 'desk') expect(row.map(r => r.x)).toEqual(was.map(r => r.x));
    // Every name in the row whole.
    expect(await page.locator('.is-row .atlas-home-door-title').evaluateAll(els => els.every(e => e.getBoundingClientRect().height < 24 && e.scrollWidth <= e.parentElement!.clientWidth + 1))).toBe(true);
    await openDoor(page, 'character');
    expect((await rects()).map(r => r.y)).toEqual(row.map(r => r.y));
  });
}

test('a door double-clicked opens its card and keeps the caret in its Name', async ({ page }) => {
  await setupWorld(page);
  await page.locator('[data-strand-key="start:character"]').dblclick();
  await expect(card(page)).toHaveAttribute('data-card-slot', 'character');
  await expect(field(page, 'name')).toBeFocused();
});

test('whoever was just made stays in sight with the box that asks next, on a low screen', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 650 });
  await setupWorld(page);
  /** The made one's box and the focused control, each whole inside Home but for the box's foot. */
  const inSight = (name: string) => page.evaluate(name => {
    const home = document.querySelector('.atlas-world-home')!.getBoundingClientRect();
    const made = [...document.querySelectorAll('[data-box]')].find(b => b.textContent!.includes(name))!.getBoundingClientRect();
    const focus = document.activeElement!.getBoundingClientRect();
    return { head: made.top >= home.top && made.top + 60 <= home.bottom, focus: focus.top >= home.top && focus.bottom <= home.bottom };
  }, name);
  await openDoor(page, 'character');
  await field(page, 'text').fill('Keeps the light, and has not spoken of the winter since.');
  await answer(page, 'character', 'character', 'Mara');
  await expect(field(page, 'text')).toBeFocused();
  expect(await inSight('Mara')).toEqual({ head: true, focus: true });
  await panel(page).locator('[data-strand-key="second:begin"]').click();
  await page.locator('[data-strand-key="second:name"]').fill('Joren');
  await page.locator('[data-act="second-make"]').click();
  await expect(panel(page).locator('[data-strand-key^="second:open:"]')).toBeFocused();
  expect(await inSight('Joren')).toEqual({ head: true, focus: true });
  await answer(page, 'opener', 'narrative', 'The Founding');
  await expect(card(page)).toHaveAttribute('data-card-slot', 'location');
  await expect(field(page, 'name')).toBeFocused();
  expect(await inSight('The Founding')).toEqual({ head: true, focus: true });
});

/** Tab, or back, until `sel` holds the focus: how many stops a person passes is the page's to say, not this spec's. */
async function tabTo(page: Page, sel: string, key: 'Tab' | 'Shift+Tab' = 'Tab'): Promise<void> {
  for (let i = 0; i < 40; i++) {
    if (await page.locator(sel).first().evaluate(e => e === document.activeElement).catch(() => false)) return;
    await page.keyboard.press(key);
  }
  await expect(page.locator(sel).first()).toBeFocused();
}

for (const tag of ['', ' @firefox']) {
  test(`begun with a Location, by the keyboard alone${tag}`, async ({ page }) => {
    await setupWorld(page);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('Tab');
    await expect(page.locator('[data-role="strand-skip"]')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(doors(page).first()).toBeFocused();
    await page.keyboard.press('Space');
    await expect(field(page, 'name')).toBeFocused();
    // Escape in a card that holds nothing closes it, and the door has the focus again.
    await page.keyboard.press('Escape');
    await expectDoorsShut(page);
    await expect(doors(page).first()).toBeFocused();
    await tabTo(page, '[data-strand-key="start:location"]');
    await page.keyboard.press('Enter');
    await expect(title(page)).toHaveText('Define a physical space in your world: a Location.');
    await expect(field(page, 'name')).toBeFocused();
    await page.keyboard.type('Grey Harbour');
    await page.keyboard.press('Enter');
    await expect(boxName(page, 'location')).toHaveText('Grey Harbour');
    const harbour = await idByName(page, 'Grey Harbour');
    expect(await markOnDisk(page)).toEqual({ character: null, location: harbour });

    // Who is there comes before what happened.
    await expect(field(page, 'name')).toBeFocused();
    await expect(title(page)).toHaveText('Create a Character at Grey Harbour.');
    await expect(card(page).locator('[data-ties="belong"] legend')).toHaveText('How do they belong? Tick all that fit.');
    await page.keyboard.type('Mara');
    await tabTo(page, '[data-tie="here"]');
    await page.keyboard.press('Space');
    await expect(tick(page, 'here')).not.toBeChecked();
    await tabTo(page, '[data-strand-key="card:character:make"]');
    await page.keyboard.press('Enter');
    await expect(boxName(page, 'character')).toHaveText('Mara');
    const mara = await idByName(page, 'Mara');
    expect((await onDisk(page, mara)).location ?? null).toBeNull();

    // A story is written: Enter is a new line in it, and Ctrl+Enter creates it under its first line.
    await expect(title(page)).toHaveText('Create a story, or something that happened at Grey Harbour.');
    await expect(field(page, 'text')).toBeFocused();
    await page.keyboard.type('The Founding');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Nobody wrote it down.');
    await page.keyboard.press('Control+Enter');
    await expect(boxName(page, 'narrative')).toHaveText('The Founding');
    const founding = await idByName(page, 'The Founding');
    expect(await onDisk(page, founding)).toMatchObject({ story: 'The Founding\nNobody wrote it down.', locations: [harbour], protagonist: mara });

    // The box's own ticks: the press, a tick, the focus still on it, Escape back to the press.
    await tabTo(page, '[data-strand-key="ties:character"]', 'Shift+Tab');
    await page.keyboard.press('Enter');
    await tabTo(page, '[data-strand-key="tie:character:here"]');
    await page.keyboard.press('Space');
    await expect(belongs(page, 'character')).toHaveText('is in Grey Harbour now');
    await expect(page.locator('[data-strand-key="tie:character:here"]')).toBeFocused();
    expect((await onDisk(page, mara)).location).toBe(harbour);
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-role="strand-ties-list"]')).toHaveCount(0);
    await expect(page.locator('[data-strand-key="ties:character"]')).toBeFocused();
  });

  test(`what is typed and ticked stays through a pull and a redraw${tag}`, async ({ page }) => {
    const wid = await setupWorld(page);
    await put(page, 'narrative', S, 'The salt winter');
    await setMark(page, { narrative: S, character: null, location: null });
    await openFresh(page, wid);
    await field(page, 'name').fill('Mara');
    await tick(page, 'lead').uncheck();
    await tick(page, 'part').check();
    await field(page, 'text').fill('Keeps the');
    await put(page, 'object', O, 'A lamp');
    await page.waitForTimeout(300);
    await field(page, 'text').pressSequentially(' light.');
    await expect(field(page, 'text')).toHaveValue('Keeps the light.');
    // The focus leaves the card, and the next pull builds it again.
    await box(page, 'narrative').locator('.atlas-home-strand-box-head').click();
    await put(page, 'object', '0192a000-0000-7000-8000-000000a00099', 'A rope');
    await page.waitForTimeout(300);
    await expect(field(page, 'name')).toHaveValue('Mara');
    await expect(tick(page, 'lead')).not.toBeChecked();
    await expect(tick(page, 'part')).toBeChecked();
    await card(page).locator('[data-act="make"]').click();
    await expect(boxName(page, 'character')).toHaveText('Mara');
    const story = await onDisk(page, S);
    expect(story.protagonist ?? null).toBeNull();
    expect(story.characters).toEqual([await idByName(page, 'Mara')]);
  });
}

const SENTENCE = 'one who still has the key to the boathouse, and says so to anybody who asks him twice about the winter the ferry did not come';
const second = (page: Page) => page.locator('[data-role="strand-card"][data-mode="second"]');
const people = (page: Page) => panel(page).locator('[data-role="strand-people"] li');
const another = (page: Page) => panel(page).getByRole('button', { name: 'Add another Character' });

for (const tag of ['', ' @firefox']) {
  test(`a second Character from the first one's box, by the keyboard, and the card asked for comes back${tag}`, async ({ page }) => {
    const wid = await setupWorld(page);
    await put(page, 'character', C, 'Odile Marsh');
    await setMark(page, { character: C });
    await openFresh(page, wid);
    await field(page, 'name').fill('The salt winter');
    await another(page).focus();
    await page.keyboard.press('Enter');
    await expect(card(page)).toHaveCount(0);
    await expect(second(page).locator('[data-field="name"]')).toBeFocused();
    await page.keyboard.type('Bram Tolley');
    // The world read again under somebody typing takes neither the text nor the focus, nor where in it they are.
    for (let i = 0; i < ' Tolley'.length; i++) await page.keyboard.press('ArrowLeft');
    await put(page, 'location', L, 'Hallow Quay');
    await page.waitForTimeout(300);
    await page.keyboard.type(' the younger');
    await page.keyboard.press('Tab');
    await expect(second(page).locator('.atlas-tie-word')).toBeFocused();
    await page.keyboard.type("late husband's brother");
    await page.keyboard.press('Escape');
    await expect(another(page)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(second(page).locator('[data-field="name"]')).toHaveValue('Bram the younger Tolley');
    await second(page).locator('.atlas-tie-word').focus();
    await page.keyboard.down('Enter');
    await expect(second(page)).toHaveCount(0);
    await expect(people(page)).toHaveText(["Bram the younger Tolley is Odile Marsh's late husband's brother"]);
    // The same Enter, still held as the focus comes to the new name, doesn't walk off to their page.
    const bramHere = people(page).getByRole('link', { name: 'Bram the younger Tolley', exact: true });
    await expect(bramHere).toBeFocused();
    // Its focus ring has room inside whatever cuts the line.
    const ring = await bramHere.evaluate(e => { const [r, box] = [getComputedStyle(e), getComputedStyle(e.parentElement!)]; return [parseFloat(r.outlineWidth) + parseFloat(r.outlineOffset), Math.min(...[box.paddingLeft, box.paddingTop, box.paddingBottom].map(parseFloat))]; });
    expect(ring[0]).toBeGreaterThan(0);
    expect(ring[1]).toBeGreaterThanOrEqual(ring[0]);
    for (let i = 0; i < 3; i++) await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
    await expect(bramHere).toBeFocused();
    await expect(field(page, 'name')).toHaveValue('The salt winter');
    // One of each in the folder, and the strand's mark as it was.
    const bram = await idByName(page, 'Bram the younger Tolley');
    expect(await markOnDisk(page)).toEqual({ character: C });
    const all = await page.evaluate(async () => (await (window as any).__atlasTestApi.getActiveStore().listElements()).filter((e: any) => e.type !== 'location')
      .map((e: any) => [e.type, e.subtype ?? null, e.actor ?? null, e.characters ?? null]));
    expect(all.filter((e: unknown[]) => e[0] === 'character')).toHaveLength(2);
    expect(all.filter((e: unknown[]) => e[0] === 'relation')).toEqual([['relation', "late husband's brother", bram, [C]]]);
    await page.keyboard.press('Enter');
    await expect(page.locator('.atlas-middle [data-role="element-name"]')).toHaveText('Bram the younger Tolley');
    // The words beside the name lead to the page of what is between the two.
    await go(page, `#/w/${wid}/home`);
    await people(page).getByRole('link', { name: "is Odile Marsh's late husband's brother" }).focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.atlas-middle [data-role="element-name"]')).toHaveText("Bram the younger Tolley, late husband's brother of Odile Marsh");
  });
}

test('a pick writes nothing before Use, and a Location somebody has is taken only after it was said', async ({ page }) => {
  const wid = await setupWorld(page);
  await put(page, 'narrative', S, 'The salt winter', { protagonist: C });
  await put(page, 'character', C, 'Mara', { location: O });
  await put(page, 'location', O, 'Old Quay');
  await put(page, 'location', L, 'Grey Harbour');
  await setMark(page, { narrative: S, character: C, location: null });
  await openFresh(page, wid);
  await card(page).locator('[data-act="pick"]').click();
  await card(page).locator('[data-role="strand-filter"]').fill('Grey');
  await card(page).locator('[role="option"]', { hasText: 'Grey Harbour' }).click();
  await expect(card(page).locator('[data-role="strand-picked"]')).toHaveText('Grey Harbour');
  await expect(title(page)).toHaveText('A Location from your world');
  await expect(card(page).locator('[data-act="use"]')).toBeFocused();
  expect(await markOnDisk(page)).toEqual({ narrative: S, character: C, location: null });
  await expect(tick(page, 'here')).not.toBeChecked();
  await tick(page, 'here').check();
  await card(page).locator('[data-act="use"]').click();
  await expect(promise(page)).toContainText('Mara is in Old Quay now. Grey Harbour takes its place.');
  expect((await onDisk(page, C)).location).toBe(O);
  await panel(page).locator('[data-act="confirm"]').click();
  await expect(boxName(page, 'location')).toHaveText('Grey Harbour');
  expect((await onDisk(page, C)).location).toBe(L);
  expect(await markOnDisk(page)).toEqual({ narrative: S, character: C, location: L });

  // Use another says whose place is taken; Put nothing first leaves every element and link.
  await box(page, 'location').locator('[data-act="more"]').click();
  await box(page, 'location').locator('[data-act="another"]').click();
  await expect(title(page)).toHaveText('Use another Location in place of Grey Harbour.');
  await card(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(box(page, 'location').locator('[data-act="more"]')).toBeFocused();
  await box(page, 'location').locator('[data-act="more"]').click();
  await box(page, 'location').locator('[data-act="clear"]').click();
  await expect(promise(page)).toContainText('Nothing will stand first in your world. Everything you wrote stays, with its links.');
  await panel(page).locator('[data-act="confirm"]').click();
  await expectDoorsShut(page);
  await expect(doors(page).first()).toBeFocused();
  expect(await markOnDisk(page)).toBeNull();
  expect((await onDisk(page, C)).location).toBe(L);
});

test('a small world with no mark is offered what it holds, and the press writes the mark and no link', async ({ page }) => {
  const wid = await setupWorld(page);
  await put(page, 'event', E, 'The Founding');
  await put(page, 'character', C, 'Mara');
  await put(page, 'location', L, 'Grey Harbour');
  await openFresh(page, wid);
  // Home opens on the strand the first time, where the offer stands.
  await expect(page.locator('[data-role="home-tabs"] [data-tab="strand"]')).toHaveAttribute('aria-selected', 'true');
  const offer = page.locator('[data-role="strand-first"]');
  await expect(offer).toContainText('Your world already has The Founding, Mara and Grey Harbour.');
  await offer.getByRole('button', { name: 'Make them your first' }).click();
  await expect(page.locator('[data-role="strand-whole"]')).toContainText('Your world has its first three.');
  expect(await markOnDisk(page)).toEqual({ event: E, character: C, location: L });
  expect((await onDisk(page, E)).characters ?? null).toBeNull();
  await expect(belongs(page, 'location')).toHaveText('How does Grey Harbour belong?');
});

test('a strand of five: half of one asks for a Location and no Event, a whole one asks nothing and keeps its mark', async ({ page }) => {
  const wid = await setupWorld(page);
  await put(page, 'narrative', S, 'The salt winter', { events: [], protagonist: C });
  await put(page, 'character', C, 'Mara');
  await setMark(page, { narrative: S, event: null, location: null });
  await openFresh(page, wid);
  expect(await slots(page)).toEqual(['narrative', 'event', 'location', 'character', 'now']);
  await expect(card(page)).toHaveAttribute('data-card-slot', 'now');
  await answer(page, 'now', 'now', 'Old Quay');
  expect(await markOnDisk(page)).toEqual({ narrative: S, event: null, location: null });
  await expect(page.locator('[data-role="strand-whole"]')).toContainText('The salt winter is whole.');
  await expect(card(page)).toHaveCount(0);

  await put(page, 'location', L, 'Grey Harbour');
  await put(page, 'event', E, 'The Founding', { locations: [L] });
  await page.evaluate(async ({ s, e }) => {
    const api = (window as any).__atlasTestApi;
    await api.getActiveStore().updateElement(s, { events: [e] });
    api.patchData(await api.getActiveStore().listElements());
  }, { s: S, e: E });
  await setMark(page, { narrative: S, event: E, location: L });
  await openFresh(page, wid);
  for (const [slot, name] of [['narrative', 'The salt winter'], ['event', 'The Founding'], ['location', 'Grey Harbour'], ['character', 'Mara'], ['now', 'Old Quay']]) {
    await expect(boxName(page, slot)).toHaveText(name);
  }
  await expect(panel(page).locator('[data-role="strand-lines"] p').first()).toContainText('It tells of');
  await expect(card(page)).toHaveCount(0);
});

test('a view-only world begun with an Event opens on its strand, with nothing to press but its doors', async ({ page }) => {
  const wid = await setupWorld(page);
  await put(page, 'event', E, 'The Founding', { characters: [C] });
  await put(page, 'character', C, 'Mara');
  await put(page, 'object', O, 'A lamp');
  await setMark(page, { event: E, character: C, location: null });
  await page.evaluate(async () => {
    const { getState, patchSlice } = await import('/src/core/state.ts');
    const reg = await import('/src/registry/registry.ts');
    const s = getState();
    const next = (reg as any).updateWorldEntry(s.registry, s.active!.worldId, { copy_of: { world_id: 'elsewhere' } });
    (reg as any).saveRegistry(next);
    patchSlice('registry', next);
  });
  await openFresh(page, wid);
  await expect(page.locator('[data-role="home-tabs"] [data-tab="strand"]')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('[data-role="strand-read-only"]')).toBeVisible();
  await expect(boxName(page, 'event')).toHaveText('The Founding');
  await expect(box(page, 'character').locator('[data-role="strand-ties-words"]')).toHaveText('was involved');
  await expect(card(page)).toHaveCount(0);
  await expect(panel(page).locator('[data-act="ties"], [data-act="another"], [data-act="clear"], [data-act="edit"]')).toHaveCount(0);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  /** Every control drawn in the panel, by its key, with the height a thumb gets. */
  const heights = (page: Page) => panel(page).locator('.atlas-home-strand-act, .atlas-home-strand-way, .atlas-home-strand-name, .atlas-home-strand-whole-link, [data-field]')
    .evaluateAll(els => els.filter(e => (e as HTMLElement).offsetParent !== null).map(e => [e.getAttribute('data-strand-key') ?? e.textContent, Math.round(e.getBoundingClientRect().height)] as [string, number]));
  const small = async (page: Page) => (await heights(page)).filter(([, h]) => h < 44);
  const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

  test('one column, no gap for a cell nobody asks, every press a thumb, a long name whole', async ({ page }) => {
    await setupWorld(page);
    expect(await small(page)).toEqual([]);
    await openDoor(page, 'opener');
    expect(await small(page)).toEqual([]);
    await answer(page, 'opener', 'narrative', 'The salt winter');
    const empty = await panel(page).locator('.atlas-home-strand-cell.is-empty').evaluateAll(els => els.map(e => e.getBoundingClientRect().height));
    expect(empty).toEqual([0]);
    expect(await small(page)).toEqual([]);
    await answer(page, 'character', 'character', 'Mara of the Outermost Shoal, Keeper of the Seventh Light');
    await field(page, 'name').fill(LONG);
    // The name stands whole in each line: no line is cut, none runs out of its row.
    const cut = await card(page).locator('.atlas-home-strand-way, legend').evaluateAll(els => els.filter(e => e.scrollWidth > e.clientWidth + 1).length);
    expect(cut).toBe(0);
    await answer(page, 'location', 'location', LONG);
    await box(page, 'location').locator('[data-act="ties"]').tap();
    await expect(page.locator('[data-role="strand-ties-list"]')).toBeVisible();
    expect(await small(page)).toEqual([]);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    const left = await panel(page).locator('.atlas-home-strand-cell').evaluateAll(els => els.map(e => Math.round(e.getBoundingClientRect().left)));
    expect(new Set(left).size).toBe(1);
  });

  test('a door pressed: its card\'s title and Name stand in the upper half, above where the keyboard comes, and a story\'s text right under the room bar', async ({ page }) => {
    const wid = await setupWorld(page);
    for (const height of [844, 460]) {
      await page.setViewportSize({ width: 390, height });
      for (const slot of ['character', 'opener', 'location'] as const) {
        await reopenHome(page, wid);
        await page.locator('.atlas-world-home').evaluate(h => { h.scrollTop = 0; });
        await page.waitForTimeout(450); // a tap on the same spot sooner is the last door's double tap
        await page.locator(`[data-strand-key="start:${slot}"]`).tap();
        const caret = slot === 'opener' ? 'text' : 'name';
        await expect(field(page, caret)).toBeFocused();
        const at = await page.evaluate(caret => {
          const home = document.querySelector('.atlas-world-home')!.getBoundingClientRect();
          const rect = (s: string) => document.querySelector(s)!.getBoundingClientRect();
          const box = rect(`[data-role="strand-card"] [data-field="${caret}"]`);
          return { row: rect('.atlas-home-doors-list').top - home.top, title: rect('.atlas-home-strand-card-title').top - home.top, top: box.top - home.top, field: box.bottom - home.top, half: home.height / 2 };
        }, caret);
        // A story is written: its question and its text stand right under the room bar, and the doors may leave the screen for it.
        if (slot === 'opener') {
          await expect.poll(() => field(page, 'text').evaluate(e => Math.round((e as HTMLTextAreaElement).labels[0].getBoundingClientRect().top - document.querySelector('.atlas-world-home')!.getBoundingClientRect().top)), `the question at ${height}`).toBe(8);
          continue;
        }
        expect(at.row, `${slot} at ${height}: the row in sight`).toBeGreaterThanOrEqual(0);
        expect(at.title, `${slot} at ${height}: the title in sight`).toBeGreaterThan(0);
        // On a low screen, the keyboard up already, the row is as high as it goes.
        if (height === 844) expect(at.field, `${slot}: the field in the upper half`).toBeLessThanOrEqual(at.half);
        else expect(at.row, `${slot}: the row at the top`).toBeLessThanOrEqual(13);
      }
    }
  });

  test('a finger on the new name while the word is still being written opens their page, and the word lands', async ({ page }) => {
    const wid = await setupWorld(page);
    await put(page, 'character', C, 'Odile Marsh');
    await setMark(page, { character: C });
    await openFresh(page, wid);
    // A slow folder: the Relation waits until it is let through.
    await page.evaluate(() => {
      const store = (window as any).__atlasTestApi.getActiveStore();
      const real = store.createElement.bind(store);
      store.createElement = async (type: string, fields: unknown) => {
        if (type === 'relation') await new Promise<void>(r => { (window as any).__letThrough = r; });
        return real(type, fields);
      };
    });
    await another(page).tap();
    await second(page).locator('[data-field="name"]').fill('Bram');
    await second(page).locator('.atlas-tie-word').fill('debtor');
    await second(page).locator('[data-act="second-make"]').tap();
    await expect(people(page)).toHaveText(['Bram']);
    await page.waitForFunction(() => Boolean((window as any).__letThrough));
    const name = people(page).first().locator('button');
    await name.scrollIntoViewIfNeeded();
    const at = await name.evaluate(e => { const r = e.getBoundingClientRect(); (window as any).__pressed = e; return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    const finger = await page.context().newCDPSession(page);
    await finger.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
    await page.evaluate(() => (window as any).__letThrough());
    await written(page);
    // Home waits with its redraw for the finger to lift: the name under it is the one that was pressed.
    expect(await page.evaluate(() => (window as any).__pressed.isConnected)).toBe(true);
    await finger.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(page.locator('.atlas-middle [data-role="element-name"]')).toHaveText('Bram');
    await go(page, `#/w/${wid}/home`);
    await expect(people(page)).toHaveText(["Bram is Odile Marsh's debtor"]);
    await expect(second(page)).toHaveCount(0);
    // On one line too, the name and the words are a thumb's each.
    expect((await people(page).first().locator('button, a').evaluateAll(all => all.map(e => e.getBoundingClientRect().height))).map(h => h >= 44)).toEqual([true, true]);
  });

  test('a second Character by thumb: the card in the one column, a sentence whole, the name and the words each its own press', async ({ page }) => {
    const wid = await setupWorld(page);
    await put(page, 'character', C, 'Odile Marsh');
    await put(page, 'character', '0192a000-0000-7000-8000-000000a00032', LONG);
    for (const n of [3, 4, 5]) await put(page, 'character', `0192a000-0000-7000-8000-000000a0003${n}`, `Person ${n}`);
    await setMark(page, { character: C });
    await openFresh(page, wid);
    await another(page).tap();
    await expect(second(page).locator('.atlas-tie-list')).toBeVisible();
    // Under a long box too the card comes into view whole, its Create with it.
    await expect(second(page).locator('[data-act="second-make"]')).toBeInViewport({ ratio: 1 });
    await second(page).locator('[data-field="name"]').fill('Bram');
    await second(page).locator('.atlas-tie-word').fill(SENTENCE);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    for (const at of await second(page).locator('button, input, select, textarea').all()) expect((await at.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await second(page).locator('[data-act="second-make"]').tap();
    await expect(people(page)).toHaveCount(4);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    const line = people(page).first();
    // The word lands after the Character, and Home draws once more: measured once the card is gone and nothing is written.
    await expect(second(page)).toHaveCount(0);
    await expect(line).toHaveText(`Bram is Odile Marsh's ${SENTENCE}`);
    await written(page);
    expect((await people(page).evaluateAll(all => all.map(e => e.getBoundingClientRect().height))).filter(h => h < 44)).toEqual([]);
    // What a finger meets, not what a box measures: 44 px of each name are its own, under a long sentence too.
    await line.scrollIntoViewIfNeeded();
    const met = await people(page).locator('button').evaluateAll(all => all.map(e => {
      const r = e.getBoundingClientRect();
      const x = r.x + Math.min(20, r.width / 2);
      let n = 0;
      for (let y = Math.floor(r.y) - 30; y < r.bottom + 30; y++) if (document.elementFromPoint(x, y) === e) n++;
      return n;
    }));
    expect(met.filter(n => n < 44)).toEqual([]);
    // Its last word stands inside the line, and nothing over it is cut.
    const under = await line.evaluate(e => {
      const words = e.querySelector('a')!.firstChild!;
      const last = document.createRange();
      last.setStart(words, words.textContent!.length - 4);
      last.setEnd(words, words.textContent!.length);
      return [last.getBoundingClientRect().bottom - e.firstElementChild!.getBoundingClientRect().bottom, getComputedStyle(e.firstElementChild!).overflowY];
    });
    expect(under[0]).toBeLessThanOrEqual(0);
    expect(under[1]).toBe('visible');
    // The name takes a finger at its edges, though the words run on beside it and under it; the words take the rest.
    const opened = page.locator('.atlas-middle [data-role="element-name"]');
    // Home draws again as its charts are read: a place on it is measured once it has.
    const homeAgain = async () => { await go(page, `#/w/${wid}/home`); await expect(line).toBeVisible(); await page.waitForTimeout(300); };
    const n = (await line.locator('button').boundingBox())!;
    expect(n.height).toBeGreaterThanOrEqual(44);
    await page.touchscreen.tap(n.x + n.width / 2, n.y + n.height - 2);
    await expect(opened).toHaveText('Bram');
    await homeAgain();
    await line.scrollIntoViewIfNeeded();
    const w = (await line.boundingBox())!;
    await page.touchscreen.tap(w.x + 30, w.y + w.height - 8);
    // Its page says the sentence once, under the two names; the title's tooltip is the name whole.
    await expect(opened).toHaveText('Bram and Odile Marsh');
    await expect(opened).toHaveAttribute('title', new RegExp(`^Bram to Odile Marsh: ${SENTENCE}`));
    // Somebody with no tie is pressed by the whole line, its far end too.
    await homeAgain();
    await people(page).nth(1).scrollIntoViewIfNeeded();
    const alone = (await people(page).nth(1).boundingBox())!;
    await page.touchscreen.tap(alone.x + alone.width - 6, alone.y + alone.height - 6);
    await expect(opened).toHaveText('Person 5');
  });
});

/** Own-eyes pictures, dark and light, with a long name: written only when ATLAS_SNAPS names a folder. */
test('pictures of the three at 1366 and 390, light and dark', async ({ page }) => {
  const dir = process.env.ATLAS_SNAPS;
  test.skip(!dir, 'ATLAS_SNAPS not set');
  const wid = await setupWorld(page);
  const shots = async (step: string) => {
    for (const theme of ['dark', 'light'] as const) {
      await page.evaluate(t => { if (t === 'light') document.documentElement.setAttribute('data-theme', 'light'); else document.documentElement.removeAttribute('data-theme'); }, theme);
      for (const width of [1366, 390]) {
        await page.setViewportSize({ width, height: 900 });
        await page.waitForTimeout(300);
        await page.screenshot({ path: `${dir}/strand-three-${step}-${width}-${theme}.png`, fullPage: true });
      }
    }
    await page.setViewportSize({ width: 1366, height: 900 });
  };
  await shots('1-start');
  await openDoor(page, 'opener');
  await answer(page, 'opener', 'narrative', 'The salt winter');
  await answer(page, 'character', 'character', 'Mara');
  await field(page, 'name').fill(LONG);
  await shots('2-location');
  await answer(page, 'location', 'location', LONG);
  await box(page, 'location').locator('[data-act="ties"]').click();
  await shots('3-whole');
  await reopenHome(page, wid);
  await page.locator('[data-role="home-tabs"] [data-tab="picture"]').click();
  await shots('4-picture');
});
