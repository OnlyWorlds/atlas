/**
 * A world made by hand, one name at a time (1.129.0): a name on the first page, a Location, then people,
 * each placed with one press; the Location says who it lists; one person left without; the stop and its
 * Undo; Another Location with a new one. At a desk and at a phone's width, in Chromium and Firefox.
 */
import { test, expect, type Page } from './engine';

const SIZES = [
  { name: 'desk', width: 1366, height: 650 },
  { name: 'phone', width: 390, height: 664 },
] as const;

/** Frames for a person's eye, only when asked for (`BY_HAND_FRAMES`, a folder). */
const shot = async (page: Page, name: string): Promise<void> => {
  if (process.env.BY_HAND_FRAMES) await page.screenshot({ path: `${process.env.BY_HAND_FRAMES}/${name}.png` });
};

async function newWorld(page: Page): Promise<void> {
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
  await expect(dialog).toBeVisible();
  const where = dialog.locator('input[name="where"][value="browser"]');
  if (await where.count()) await where.check();
  await page.fill('input[name="world-name"]', 'Lowfield');
  await dialog.locator('[data-action="pick"]').click();
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi.getState().active?.worldId));
  await page.evaluate(() => { window.location.hash = `#/w/${(window as any).__atlasTestApi.getState().active.worldId}/home`; });
  await expect(page.locator('.atlas-world-home')).toBeVisible();
}

const note = (page: Page) => page.locator('[data-role="guide-note"]');
const line = (page: Page) => note(page).locator('.atlas-guide-note-line');
const act = (page: Page, name: string) => note(page).getByRole('button', { name, exact: true });
const heading = (page: Page) => page.locator('.atlas-middle [data-role="element-name"]');
const one = (page: Page, name: string): Promise<any> => page.evaluate(n =>
  (window as any).__atlasTestApi.getState().data.elements.find((e: any) => e.name === n), name);

/** The New element dialog, as its own doors open it. */
async function make(page: Page, name: string, type: 'character' | 'location'): Promise<void> {
  await page.evaluate(async t => {
    const { ElementCreateModal } = await import('/src/ui/element-create-modal.ts' as string);
    const { toastManager } = await import('/src/ui/toast-manager.ts' as string);
    new ElementCreateModal(toastManager, { initialType: t }).open();
  }, type);
  const modal = page.locator('[data-modal="create-element"]');
  await modal.locator('input[name="element-name"]').fill(name);
  await modal.locator('[data-action="create"]').click();
  await expect(modal).toHaveCount(0);
  await expect(heading(page)).toHaveText(name);
}

for (const size of SIZES) {
  for (const tag of ['', ' @firefox']) {
    test(`an evening's people, ${size.name}: a name on the first page, a Location, then one press a head${tag}`, async ({ page, browserName }) => {
      const pic = (n: string) => shot(page, `${size.name}-${browserName}-${n}`);
      await page.setViewportSize({ width: size.width, height: size.height });
      await newWorld(page);

      // The first page: the story's card first, then one name.
      const first = page.locator('[data-role="home-one-person"]');
      await expect(first).toContainText("Or start with somebody's name");
      await expect(page.locator('[data-role="strand-card"]')).toContainText('Start with a story');
      await pic('1-first-page');
      const name = first.getByRole('textbox', { name: "Or start with somebody's name" });
      await expect(name).toHaveAttribute('placeholder', 'A name');
      await name.fill('Ada Reed');
      await first.getByRole('button', { name: 'Create' }).click();
      await expect(heading(page)).toHaveText('Ada Reed');
      expect((await one(page, 'Ada Reed')).type).toBe('character');
      await expect(line(page)).toHaveText('Ada Reed is someone.');
      await pic('2-ada');

      // A Location for her, from the line under her name.
      await act(page, 'Add a Location').click();
      const modal = page.locator('[data-modal="create-element"]');
      await modal.locator('input[name="element-name"]').fill('Saltmarsh chapel');
      await modal.locator('[data-action="create"]').click();
      await expect(line(page)).toHaveText('Ada Reed has no Location yet.');
      await act(page, 'Place Ada Reed at Saltmarsh chapel').click();
      await expect(line(page)).toHaveText('Ada Reed is at Saltmarsh chapel, and Saltmarsh chapel lists Ada Reed.');
      await pic('3-ada-placed');

      // The mill, then three people, one press each.
      await make(page, 'Low Mill', 'location');
      await expect(note(page)).toHaveCount(0);
      const mill = (await one(page, 'Low Mill')).id;
      const says = [
        'Bram Tolley is at Low Mill, and Low Mill lists Bram Tolley.',
        'Low Mill lists Bram Tolley and Cora Tolley.',
        'Low Mill lists Bram Tolley, Cora Tolley and Dov Tolley.',
      ];
      for (const [i, who] of ['Bram Tolley', 'Cora Tolley', 'Dov Tolley'].entries()) {
        await make(page, who, 'character');
        await expect(line(page)).toHaveText(`${who} has no Location yet.`);
        if (i === 0) await pic('4-offer');
        await act(page, `Place ${who} at Low Mill`).click();
        await expect(line(page)).toHaveText(says[i]);
        expect((await one(page, who)).location).toBe(mill);
      }
      await pic('5-lists');
      // What the line said is what the Location's page shows.
      await act(page, 'Open Low Mill').click();
      await expect(heading(page)).toHaveText('Low Mill');
      const here = page.locator('.atlas-detail-here');
      await expect(here).toContainText('Located here');
      for (const who of ['Bram Tolley', 'Cora Tolley', 'Dov Tolley']) await expect(here).toContainText(who);
      // Before its fields, in the window as it opens: nobody turns a wheel to see who is in.
      await expect(here).toBeInViewport({ ratio: 1 });
      expect((await here.boundingBox())!.y).toBeLessThan((await page.locator('.atlas-detail-section[data-section="Base"]').boundingBox())!.y);

      // One person left without, and the next one is offered again.
      await make(page, 'The lodger', 'character');
      await note(page).getByRole('button', { name: 'Leave The lodger without a Location' }).click();
      await expect(note(page)).toHaveCount(0);
      expect((await one(page, 'The lodger')).location ?? null).toBeNull();
      await make(page, 'Edda Tolley', 'character');
      await expect(act(page, 'Place Edda Tolley at Low Mill')).toBeVisible();

      // Somewhere else: the picker, and a new one from it.
      await act(page, 'Another Location').click();
      const picker = page.locator('[data-modal="pick-element"]');
      await expect(picker).toContainText('Saltmarsh chapel');
      await expect(picker).not.toContainText('Low Mill');
      await pic('6-another');
      await picker.locator('[data-role="picker-search"]').fill('Ferry house');
      await picker.getByRole('button', { name: 'New Location' }).click();
      await expect(modal.locator('input[name="element-name"]')).toHaveValue('Ferry house');
      await modal.locator('[data-action="create"]').click();
      await expect(line(page)).toHaveText('Edda Tolley is at Ferry house, and Ferry house lists Edda Tolley.');
      await expect(heading(page)).toHaveText('Edda Tolley');

      // The stop, its Undo, and the switch that brings the offers back later.
      await make(page, 'Finn Tolley', 'character');
      await expect(act(page, 'Place Finn Tolley at Ferry house')).toBeVisible();
      await act(page, 'Stop offering Locations in this world').click();
      await expect(line(page)).toHaveText("Atlas won't offer Locations in this world.");
      await pic('7-stopped');
      await act(page, 'Undo').click();
      await expect(act(page, 'Place Finn Tolley at Ferry house')).toBeVisible();
      await act(page, 'Stop offering Locations in this world').click();
      await make(page, 'Greta Tolley', 'character');
      await page.waitForTimeout(400);
      expect(await note(page).count()).toBe(0);
      await page.evaluate(() => { window.location.hash = `#/w/${(window as any).__atlasTestApi.getState().active.worldId}/settings/onlyworlds`; });
      const sw = page.locator('[data-action="place-offers-switch"]');
      await expect(sw).toHaveText('Offer Locations in this world: Off');
      await sw.scrollIntoViewIfNeeded();
      await pic('8-switch');
      await sw.click();
      await expect(sw).toHaveText('Offer Locations in this world: On');
      await make(page, 'Hal Tolley', 'character');
      await expect(act(page, 'Place Hal Tolley at Ferry house')).toBeVisible();
      await pic('9-last');
    });
  }
}

test('one name by the keyboard: an empty one says so, Enter makes it, and the focus lands on the page it opened', async ({ page }) => {
  await newWorld(page);
  const name = page.locator('#atlas-home-one-name');
  await name.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-role="home-one-person"]')).toContainText('Type a name first');
  await page.keyboard.type('Ada Reed');
  // A redraw from elsewhere never takes what was typed.
  await page.evaluate(async () => {
    const api = (window as any).__atlasTestApi;
    api.patchData([...(await api.getActiveStore().listElements())]);
  });
  await expect(name).toHaveValue('Ada Reed');
  await page.keyboard.press('Enter');
  await expect(heading(page)).toHaveText('Ada Reed');
  await expect(heading(page)).toBeFocused();
  // The world holds something now: the first page's line is gone.
  await page.evaluate(() => { window.location.hash = `#/w/${(window as any).__atlasTestApi.getState().active.worldId}/home`; });
  await expect(page.locator('.atlas-world-home')).toBeVisible();
  await expect(page.locator('[data-role="home-one-person"]')).toHaveCount(0);
});

for (const tag of ['', ' @firefox']) {
  test(`on a phone the line covers nothing: the page's fields and Home stand clear of it, and never move under a finger${tag}`, async ({ page, browserName }) => {
    await page.setViewportSize({ width: 390, height: 664 });
    await newWorld(page);
    // The new world's own Home opened, under its name: nothing says it again over the first page.
    // (One look, never a waiting one: a toast leaves by itself.)
    expect(await page.locator('.ow-toast').allTextContents()).toEqual([]);
    await make(page, 'Low Mill', 'location');
    await make(page, 'Bram Tolley', 'character');
    await expect(act(page, 'Place Bram Tolley at Low Mill')).toBeVisible();
    await shot(page, `phone-${browserName}-20-room`);
    const box = async (sel: string) => (await page.locator(sel).first().boundingBox())!;
    const [head, said, base] = [await box('.atlas-element-header'), await box('[data-role="guide-note"]'), await box('.atlas-middle-body .atlas-detail-section')];
    expect(said.y).toBeGreaterThanOrEqual(head.y + head.height);
    expect(base.y).toBeGreaterThanOrEqual(said.y + said.height);

    // A finger on a field while the line goes (somebody else gave the Location): nothing moves until it lifts.
    const field = '.atlas-field[data-field="supertype"]';
    const was = await box(field);
    await page.mouse.move(was.x + 20, was.y + 8);
    await page.mouse.down();
    await page.evaluate(async () => {
      const api = (window as any).__atlasTestApi;
      const store = api.getActiveStore();
      const els = await store.listElements();
      const by = (n: string) => els.find((e: any) => e.name === n).id;
      await store.updateElement(by('Bram Tolley'), { location: by('Low Mill') });
      api.patchData(await store.listElements());
    });
    await page.waitForTimeout(150);
    expect((await box(field)).y).toBe(was.y);
    await page.mouse.move(was.x + 60, was.y + 8);
    await page.mouse.up();
    await expect(note(page)).toHaveCount(0);
    await expect.poll(async () => (await box(field)).y).toBeLessThan(was.y - 40);

    // The next one: Description opens with the line still standing.
    await make(page, 'Cora Tolley', 'character');
    await expect(act(page, 'Place Cora Tolley at Low Mill')).toBeVisible();
    await page.locator('.atlas-field[data-field="description"] .atlas-field-value').click({ timeout: 4000 });
    await expect(page.locator('textarea:focus')).toBeVisible();
    await expect(note(page)).toBeVisible();
    await shot(page, `phone-${browserName}-21-writing`);
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();

    // Home, where a name typed in the grid leaves the person there.
    await page.evaluate(() => { window.location.hash = `#/w/${(window as any).__atlasTestApi.getState().active.worldId}/home`; });
    await expect(page.locator('.atlas-world-home')).toBeVisible();
    await page.locator('[data-role="home-tabs"] [data-tab="picture"]').click();
    const top = async () => (await box('[data-role="home-grid"]')).y;
    const stood = await top();
    await page.evaluate(async () => { const { makeFromSquare } = await import('/src/ui/home-grid-make.ts' as string); await makeFromSquare('character', 'Dov Tolley'); });
    await expect(act(page, 'Place Dov Tolley at Low Mill')).toBeVisible();
    await shot(page, `phone-${browserName}-22-home`);
    // Right under the squares: nothing above them moved, and Home does not say the same of him again.
    expect(Math.abs(await top() - stood)).toBeLessThanOrEqual(1);
    const [squares, line] = [await box('[data-role="home-grid"]'), await box('[data-role="guide-note"]')];
    expect(line.y).toBeGreaterThanOrEqual(squares.y + squares.height);
    expect(line.y).toBeLessThan(squares.y + squares.height + 24);
    const own = page.locator('[data-role="grow-loose"]');
    await expect(own).toHaveText("Dov Tolley isn't connected to anything yet.");
    await expect(own).toBeHidden();
    await page.locator('.atlas-world-home').evaluate(h => { h.scrollTop = 260; });
    await shot(page, `phone-${browserName}-23-home-line`);

    // Home redraws under it (a sync tick, another tab): the same line, its press still in hand.
    await act(page, 'Place Dov Tolley at Low Mill').focus();
    await page.evaluate(async () => {
      const api = (window as any).__atlasTestApi;
      await api.getActiveStore().createElement('object', { name: 'A lantern' });
      api.patchData(await api.getActiveStore().listElements());
    });
    await expect(page.locator('[data-grid-id]').filter({ hasText: 'A lantern' })).toBeVisible();
    await expect(act(page, 'Place Dov Tolley at Low Mill')).toBeFocused();
    // Wider than a phone it floats at the foot again, and comes back.
    await page.setViewportSize({ width: 1366, height: 650 });
    await expect(page.locator('.atlas-guide-slot [data-role="guide-note"]')).toBeVisible();
    await page.setViewportSize({ width: 390, height: 664 });
    await expect(page.locator('.atlas-home-guide-seat [data-role="guide-note"]')).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(note(page).locator('.atlas-guide-note-line')).toHaveText('Low Mill lists Bram Tolley and Dov Tolley.');

    // Left without one: the offer goes, and Home says it.
    await page.evaluate(async () => { const { makeFromSquare } = await import('/src/ui/home-grid-make.ts' as string); await makeFromSquare('character', 'The lodger'); });
    await expect(act(page, 'Place The lodger at Low Mill')).toBeVisible();
    await expect(own).toBeHidden();
    await note(page).getByRole('button', { name: 'Leave The lodger without a Location' }).click();
    await expect(own).toBeVisible();
    await expect(own).toHaveText("The lodger isn't connected to anything yet.");
  });
}

test('no message says what is on the screen: silent where the page opens or the square stands, said where the person stays or it adds something', async ({ page }) => {
  await newWorld(page);
  // One look each, right after what was made is seen: a toast leaves by itself, so a waiting look would pass anyway.
  const toasts = () => page.locator('.ow-toast').allTextContents();
  const dialog = async (opts: Record<string, unknown>, name: string) => {
    await page.evaluate(async o => {
      const { ElementCreateModal } = await import('/src/ui/element-create-modal.ts' as string);
      const { toastManager } = await import('/src/ui/toast-manager.ts' as string);
      new ElementCreateModal(toastManager, o).open();
    }, opts);
    const modal = page.locator('[data-modal="create-element"]');
    await modal.locator('input[name="element-name"]').fill(name);
    await modal.locator('[data-action="create"]').click();
    await expect(modal).toHaveCount(0);
  };
  // Its own page, whatever the type; a Map through its own dialog.
  await make(page, 'Ada Reed', 'character');
  expect(await toasts()).toEqual([]);
  await dialog({ initialType: 'object' }, 'A lantern');
  await expect(heading(page)).toHaveText('A lantern');
  expect(await toasts()).toEqual([]);
  await dialog({ initialType: 'map' }, 'The fen');
  await page.locator('.atlas-modal-overlay').getByRole('button', { name: /^Create/ }).click();
  await expect(heading(page)).toHaveText('The fen');
  expect(await toasts()).toEqual([]);
  // Home, where its square appears.
  await page.evaluate(() => { window.location.hash = `#/w/${(window as any).__atlasTestApi.getState().active.worldId}/home`; });
  await page.locator('[data-role="home-tabs"] [data-tab="picture"]').click();
  await dialog({ initialType: 'location', suppressNavigate: true }, 'Low Mill');
  await expect(page.locator('[data-grid-id]').filter({ hasText: 'Low Mill' })).toBeVisible();
  expect(await toasts()).toEqual([]);
  // Whoever hears the page hears its square instead.
  await expect(page.locator('[data-grid-id]').filter({ hasText: 'Low Mill' })).toBeFocused();
  // The twins: in another room the person stays there, and hears of it; and a name that stands in a story already.
  await page.evaluate(() => { window.location.hash = `#/w/${(window as any).__atlasTestApi.getState().active.worldId}/settings`; });
  await expect(page.locator('.atlas-settings')).toBeVisible();
  await dialog({ initialType: 'location', suppressNavigate: true }, 'Ferry house');
  await expect(page.locator('.ow-toast', { hasText: 'Created location: Ferry house' })).toBeVisible();
  await page.evaluate(async () => {
    const api = (window as any).__atlasTestApi;
    await api.getActiveStore().createElement('narrative', { name: 'The flood', supertype: 'Scene', story: 'Bram Tolley stood at the weir.' });
    api.patchData(await api.getActiveStore().listElements());
  });
  await make(page, 'Bram Tolley', 'character');
  await expect(page.locator('.ow-toast', { hasText: 'Created character: Bram Tolley · appears in 1 narrative, unlinked' })).toBeVisible();
});

for (const tag of ['', ' @firefox']) {
  test(`after New the page's name has the focus, whatever the type, a Map too${tag}`, async ({ page }) => {
    await newWorld(page);
    const modal = page.locator('[data-modal="create-element"]');
    for (const [type, name] of [['object', 'A lantern'], ['character', 'Ada Reed'], ['map', 'The fen']]) {
      // By the keys alone, from the page itself, as somebody who hears it does.
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await page.keyboard.press('ControlOrMeta+e');
      await modal.locator(`.atlas-create-type-btn[data-type="${type}"]`).click();
      await modal.locator('input[name="element-name"]').fill(name);
      await page.keyboard.press('Enter');
      if (type === 'map') await page.locator('.atlas-modal-overlay').getByRole('button', { name: /^Create/ }).click();
      await expect(heading(page)).toHaveText(name);
      await expect(heading(page)).toBeFocused();
    }
  });
}

for (const tag of ['', ' @firefox']) {
  test(`two in a row by the keyboard from the sidebar's +: both are there, and each is said${tag}`, async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 650 });
    await newWorld(page);
    const plus = page.locator('[data-action="create-element"]');
    const modal = page.locator('[data-modal="create-element"]');
    const said = page.locator('.atlas-guide-slot [data-role="said-quietly"]');
    const names = (type: string): Promise<string[]> => page.evaluate(t =>
      (window as any).__atlasTestApi.getState().data.elements.filter((e: any) => e.type === t).map((e: any) => e.name).sort(), type);
    // Soft but for the last look at the world: a red run shows who is lost, whatever else it finds.
    const seen = async (type: string, name: string) => {
      await page.waitForTimeout(400); // drawn and settled: the focus moves a frame or two after
      expect.soft(await said.allTextContents()).toEqual([`Created ${type}: ${name}`]);
      expect.soft(await page.locator('.ow-toast').allTextContents()).toEqual([]);
      expect.soft(await plus.evaluate(b => b === document.activeElement), `the + keeps the focus after ${name}`).toBe(true);
    };
    await plus.focus();
    // Enter in the name, or on Create: the same.
    for (const [who, onCreate] of [['Dov', false], ['Edda', false], ['Finn', true], ['Greta', true]] as const) {
      await page.keyboard.press('Enter');
      await page.waitForTimeout(300);
      await page.keyboard.type(who);
      if (onCreate && await modal.count()) await modal.locator('[data-action="create"]').focus();
      await page.keyboard.press('Enter');
      await seen('character', who);
    }
    expect(await names('character')).toEqual(['Dov', 'Edda', 'Finn', 'Greta']);
    // A Map, through its own dialog.
    for (const map of ['The fen', 'The weir']) {
      await page.keyboard.press('Enter');
      await page.waitForTimeout(300);
      if (!await modal.count()) { await page.keyboard.type(map); await page.keyboard.press('Enter'); continue; }
      await modal.locator('.atlas-create-type-btn[data-type="map"]').click();
      await modal.locator('input[name="element-name"]').fill(map);
      await page.keyboard.press('Enter');
      await page.locator('.atlas-modal-overlay').getByRole('button', { name: /^Create/ }).press('Enter');
      await expect(heading(page)).toHaveText(map);
      await seen('map', map);
    }
    expect(await names('map')).toEqual(['The fen', 'The weir']);
    // The other road: from the page itself the name has the focus, and nothing is said beside it.
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await expect(said).toHaveCount(0); // it leaves by itself
    await page.keyboard.press('ControlOrMeta+e');
    await modal.locator('input[name="element-name"]').fill('A lantern');
    await page.keyboard.press('Enter');
    await expect(heading(page)).toHaveText('A lantern');
    await expect(heading(page)).toBeFocused();
    expect(await said.count()).toBe(0);
  });
}

test('on a phone, a square below the fold is not seen: the message comes', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await newWorld(page);
  await page.evaluate(async () => {
    const api = (window as any).__atlasTestApi;
    for (let i = 1; i <= 17; i++) await api.getActiveStore().createElement('object', { name: `Thing ${i}` });
    api.patchData(await api.getActiveStore().listElements());
    window.location.hash = `#/w/${api.getState().active.worldId}/settings`;
  });
  await expect(page.locator('.atlas-settings')).toBeVisible();
  await page.evaluate(() => { window.location.hash = `#/w/${(window as any).__atlasTestApi.getState().active.worldId}/home`; });
  await expect(page.locator('[data-grid-id]')).toHaveCount(17);
  await page.evaluate(async () => {
    const { ElementCreateModal } = await import('/src/ui/element-create-modal.ts' as string);
    const { toastManager } = await import('/src/ui/toast-manager.ts' as string);
    new ElementCreateModal(toastManager, { initialType: 'object', suppressNavigate: true }).open();
  });
  const modal = page.locator('[data-modal="create-element"]');
  await modal.locator('input[name="element-name"]').fill('Thing 18');
  await modal.locator('[data-action="create"]').click();
  await expect(page.locator('[data-grid-id]')).toHaveCount(18);
  expect((await page.locator('[data-grid-id]').filter({ hasText: 'Thing 18' }).boundingBox())!.y).toBeGreaterThan(664);
  await expect(page.locator('.ow-toast', { hasText: 'Created object: Thing 18' })).toBeVisible();
});

for (const tag of ['', ' @firefox']) {
  test(`a double press on Place, a redraw under the keyboard, a name without a break: the line holds${tag}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 664 });
    await newWorld(page);
    await make(page, 'Low Mill', 'location');
    // Pressed twice, as many people do: placed once, and the person stays on the page with the sentence.
    await make(page, 'Bram Tolley', 'character');
    await act(page, 'Place Bram Tolley at Low Mill').dblclick();
    await expect(line(page)).toHaveText('Bram Tolley is at Low Mill, and Low Mill lists Bram Tolley.');
    await page.waitForTimeout(200);
    await expect(heading(page)).toHaveText('Bram Tolley');

    // Low Mill gets another name (another tab, a sync) while the keyboard stands on a press: it stands there still.
    await make(page, 'Cora Tolley', 'character');
    await act(page, 'Place Cora Tolley at Low Mill').focus();
    const rename = (from: string, to: string) => page.evaluate(async ([f, t]) => {
      const api = (window as any).__atlasTestApi;
      const store = api.getActiveStore();
      await store.updateElement((await store.listElements()).find((e: any) => e.name === f).id, { name: t });
      api.patchData(await store.listElements());
    }, [from, to]);
    await rename('Low Mill', 'High Mill');
    await expect(act(page, 'Place Cora Tolley at High Mill')).toBeFocused();

    // Sixty letters with no break stay inside the line.
    const long = 'Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch' + 'xy';
    await rename('High Mill', long);
    const place = act(page, `Place Cora Tolley at ${long}`);
    await expect(place).toBeVisible();
    const out = async () => {
      const [b, n] = [(await place.boundingBox())!, (await note(page).boundingBox())!];
      return Math.round(b.x + b.width - (n.x + n.width));
    };
    expect(await out()).toBeLessThanOrEqual(0);
    // The look can tell: without the rule the same name runs out.
    await note(page).evaluate(n => { n.style.overflowWrap = 'normal'; });
    expect(await out()).toBeGreaterThan(0);
  });
}

for (const tag of ['', ' @firefox']) {
  test(`nothing slides the page sideways on a phone: a focus or a scroll into a drawer leaves it where it is${tag}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 664 });
    await newWorld(page);
    await make(page, 'Ada Reed', 'character');
    const at = () => page.evaluate(() => {
      const shell = document.querySelector('.atlas-shell') as HTMLElement;
      return { left: shell.scrollLeft, middle: Math.round(document.querySelector('.atlas-middle')!.getBoundingClientRect().left) };
    });
    const before = await at();
    expect(before.left).toBe(0);
    for (const pane of ['.atlas-right', '.atlas-sidebar']) {
      await page.evaluate(p => {
        const el = document.querySelector(p) as HTMLElement;
        const inside = document.createElement('button');
        inside.textContent = 'inside';
        // Visible to the program though the drawer is closed, as a control is in the frames of its slide.
        inside.style.visibility = 'visible';
        el.appendChild(inside);
        inside.focus();
        inside.scrollIntoView({ inline: 'end' });
      }, pane);
      expect(await at(), pane).toEqual(before);
    }
    // The drawers still open where they did.
    await page.locator('.atlas-room-nav-drawer-btn').last().click();
    await expect(page.locator('body')).toHaveClass(/atlas-drawer-(right|sidebar)-open/);
    await expect.poll(() => page.evaluate(() => {
      const open = document.body.classList.contains('atlas-drawer-right-open') ? '.atlas-right' : '.atlas-sidebar';
      const r = document.querySelector(open)!.getBoundingClientRect();
      return r.left >= -0.5 && r.right <= 390.5;
    })).toBe(true);
    expect(await at()).toEqual(before);
  });
}

for (const tag of ['', ' @firefox']) {
  test(`a name in the picture opens as its disc does, with its menu and its drag, and covers no disc${tag}`, async ({ page, browserName }) => {
    await page.setViewportSize({ width: 1366, height: 650 });
    await newWorld(page);
    const ids = await page.evaluate(async () => {
      const api = (window as any).__atlasTestApi;
      const store = api.getActiveStore();
      const mill = await store.createElement('location', { name: 'Low Mill' });
      const out: Record<string, string> = { mill: mill.id };
      for (const n of ['Ada Reed', 'Bram Tolley', 'Cora Tolley', 'Dov Tolley', 'Edda Tolley']) out[n] = (await store.createElement('character', { name: n, location: mill.id })).id;
      api.patchData(await store.listElements());
      window.location.hash = `#/w/${api.getState().active.worldId}/element/${mill.id}`;
      return out;
    });
    await expect(heading(page)).toHaveText('Low Mill');
    const graph = page.locator('.atlas-right-pane .atlas-context-pane-graph');
    const nodeOf = (id: string) => graph.locator(`[data-element-id="${id}"]`);
    await page.locator('.atlas-right .atlas-tab[data-tab-kind="context"]').click();
    const nameOf = (id: string) => nodeOf(id).locator('.atlas-context-graph-node-label');
    await expect(nodeOf(ids['Ada Reed'])).toBeVisible();
    await shot(page, `desk-${browserName}-10-picture`);
    // Every disc's middle is its own, whatever names stand near it.
    const discs = await graph.locator('.atlas-context-graph-node').evaluateAll(els => els.map(e => {
      const r = e.getBoundingClientRect();
      return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('.atlas-context-graph-node') === e;
    }));
    expect(discs.every(Boolean)).toBe(true);

    const middle = async (id: string) => { const b = (await nameOf(id).boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
    // The menu, from the name.
    const ada = await middle(ids['Ada Reed']);
    await page.mouse.click(ada.x, ada.y, { button: 'right' });
    await expect(page.locator('.atlas-context-graph-node-menu')).toContainText('Open as element');
    // Escape is the menu's: it closes, and the page behind it stays.
    await page.keyboard.press('Escape');
    await expect(page.locator('.atlas-context-graph-node-menu')).toHaveCount(0);
    await page.waitForTimeout(200);
    await expect(heading(page)).toHaveText('Low Mill');
    // A drag that starts on a name moves the picture, and opens nothing.
    const from = await middle(ids['Bram Tolley']);
    const was = (await nodeOf(ids.mill).boundingBox())!;
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 20, from.y + 12, { steps: 4 });
    await page.mouse.move(from.x + 40, from.y + 24, { steps: 4 });
    await page.mouse.up();
    await expect(heading(page)).toHaveText('Low Mill');
    expect(Math.abs((await nodeOf(ids.mill).boundingBox())!.x - was.x)).toBeGreaterThan(20);
    // The press: the same as the disc's (the picture goes to her, and so does the selection).
    const cora = await middle(ids['Cora Tolley']);
    await page.mouse.click(cora.x, cora.y);
    await expect(nodeOf(ids['Cora Tolley'])).toHaveClass(/is-center/);
  });
}

test('the Data room says what Copy JSON is for, and of a part only that part', async ({ page }) => {
  await newWorld(page);
  await make(page, 'Ada Reed', 'character');
  await make(page, 'Low Mill', 'location');
  await page.evaluate(() => { window.location.hash = `#/w/${(window as any).__atlasTestApi.getState().active.worldId}/import`; });
  const said = page.locator('[data-role="copy-for"]');
  await page.locator('.atlas-room-tab[data-tab="out"]').click();
  const newer = ' If an older chat has something newer, bring that in first.';
  await expect(said).toHaveText(`Paste it into a new chat, and it knows your world as it stands here.${newer}`);
  await said.scrollIntoViewIfNeeded();
  await shot(page, 'desk-chromium-11-copy');
  await page.locator('.atlas-import-type-row input[value="location"]').uncheck();
  await expect(said).toHaveText(`Paste it into a new chat, and it knows this part of your world as it stands here.${newer}`);
  await page.locator('.atlas-import-type-row input[value="character"]').uncheck();
  await expect(said).toBeHidden();
  await page.locator('.atlas-import-type-row input[value="character"]').check();
  await page.locator('.atlas-import-type-row input[value="location"]').check();
  await page.setViewportSize({ width: 390, height: 664 });
  await said.scrollIntoViewIfNeeded();
  await shot(page, 'phone-chromium-11-copy');
  // The older chat's news first: the tab beside this one, in the same room.
  await said.getByRole('button', { name: 'bring that in first' }).click();
  await expect(page.locator('[data-role="paste"]')).toBeVisible();
  await expect(page.locator('.atlas-room-tab[data-tab="in"]')).toBeFocused();
});
