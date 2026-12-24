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
      await expect(first).toContainText('Or start with one person');
      await expect(page.locator('[data-role="strand-card"]')).toContainText('Start with a story');
      await pic('1-first-page');
      const name = first.getByRole('textbox', { name: 'Or start with one person' });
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
      await expect(page.locator('.atlas-detail-refs-wrap')).toContainText('Located here');
      for (const who of ['Bram Tolley', 'Cora Tolley', 'Dov Tolley']) await expect(page.locator('.atlas-detail-refs-wrap')).toContainText(who);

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
