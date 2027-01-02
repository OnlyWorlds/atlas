/**
 * The family tree, a tab beside the Web on a Character's page: moving through
 * a house without leaving the page, the first tie written from the tab, a
 * world that is only read, a phone's width, and the keyboard alone.
 */
import { test, expect, type Page } from '@playwright/test';
import { addWorld } from './add-world';
import { house, greatHouse, idOf, parent, person, type Row } from '../fixtures/family-house';

async function openWorld(page: Page, rows: Row[]) {
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.evaluate(async () => { await (window as any).__atlasTestApi.resetAll(); });
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.evaluate(async () => {
    const api = (window as any).__atlasTestApi;
    const root = await navigator.storage.getDirectory();
    api.setNextDirectory(await root.getDirectoryHandle('family-tree-root', { create: true }));
    await api.setupHomeFolder();
  });
  await addWorld(page, 'create-local');
  await page.fill('input[name="world-name"]', 'House Ferrow');
  await page.click('[data-modal="create-world"] [data-action="pick"]');
  await expect(page.locator('[data-role="elements-search"]')).toBeVisible();
  await page.evaluate(async (all) => {
    const api = (window as any).__atlasTestApi;
    const store = api.getActiveStore();
    for (const { type, ...data } of all) await store.createElement(type, data);
    api.patchData(await store.listElements());
  }, rows);
}
async function openPage(page: Page, id: string) {
  await page.evaluate((eid) => {
    window.location.hash = `#/w/${(window as any).__atlasTestApi.getState().active.worldId}/element/${eid}`;
  }, id);
  await expect(page.locator('.atlas-detail')).toBeVisible();
}
const tab = (page: Page) => page.locator('.atlas-tab[data-tab-kind="family"]');
const card = (page: Page, name: string) => page.locator('button.atlas-family-card', { hasText: name });
const me = (page: Page) => page.locator('.atlas-family-card.is-me .atlas-family-name');
const heading = (page: Page) => page.locator('[data-role="element-name"]');
const relations = (page: Page) => page.evaluate(() =>
  (window as any).__atlasTestApi.getState().data.elements.filter((e: any) => e.type === 'relation'));

test('press a sister and the tree moves while the page stays; back; the middle opens a page', async ({ page }) => {
  await openWorld(page, [...house(), { id: idOf('hall'), type: 'location', name: 'The Hall' }]);
  await openPage(page, idOf('osmund'));
  await tab(page).click();
  await expect(tab(page)).toHaveClass(/active/);
  await expect(me(page)).toHaveText('Osmund Ferrow');
  await expect(page.locator('.atlas-family-union')).toHaveCount(3);
  await expect(page.locator('.atlas-family-lines .is-half')).toHaveCount(1);
  const address = page.url();

  await card(page, 'Ysolde Ferrow').click();
  await expect(me(page)).toHaveText('Ysolde Ferrow');
  await expect(page.locator('.atlas-family-said')).toHaveText('The family of Ysolde Ferrow: 2 parents, 2 brothers and sisters.');
  expect(page.url()).toBe(address);
  await expect(heading(page)).toHaveText('Osmund Ferrow');

  // The Web and back: the place in the house is kept while the page is the same.
  await page.click('.atlas-tab[data-tab-kind="context"]');
  await expect(page.locator('.atlas-context-pane')).toBeVisible();
  await tab(page).click();
  await expect(me(page)).toHaveText('Ysolde Ferrow');
  await page.click('.atlas-family-back');
  await expect(me(page)).toHaveText('Osmund Ferrow');
  await expect(page.locator('.atlas-family-back')).toBeHidden();

  await card(page, 'Rowan Ferrow').click();
  await page.locator('.atlas-family-card.is-me').click();
  await expect(heading(page)).toHaveText('Rowan Ferrow');
  await expect(me(page)).toHaveText('Rowan Ferrow');
  await expect(page.locator('.atlas-family-back')).toBeHidden();

  // A page that is no Character's has no such tab: the Web stands in, and the next Character brings the tree back.
  await openPage(page, idOf('hall'));
  await expect(tab(page)).toHaveCount(0);
  await expect(page.locator('.atlas-tab.active')).toHaveAttribute('data-tab-kind', 'context');
  await expect(page.locator('.atlas-context-pane')).toBeVisible();
  await openPage(page, idOf('tess'));
  await expect(me(page)).toHaveText('Tess Ferrow');
});

test('a person with no family: add a child, and the Relation is the one the standard names', async ({ page }) => {
  await openWorld(page, [person('osmund', 'Osmund Ferrow', 1180), person('rowan', 'Rowan Ferrow', 1204)]);
  await openPage(page, idOf('osmund'));
  await tab(page).click();
  await page.getByRole('button', { name: 'Add a child' }).click();
  const picker = page.locator('[data-modal="pick-element"]');
  await expect(picker.locator('.atlas-picker-row')).toHaveCount(1);
  await picker.locator('.atlas-picker-row', { hasText: 'Rowan Ferrow' }).click();
  await expect(card(page, 'Rowan Ferrow')).toHaveAttribute('aria-label', 'Rowan Ferrow, born 1204, child, other parent not named');
  await expect(page.locator('.atlas-family-card.is-me')).toBeFocused();
  const rows = await relations(page);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ supertype: 'Kinship', subtype: 'Parent', actor: idOf('osmund'), characters: [idOf('rowan')] });
});

test('under a family: add to whoever stands in the middle, named; a second parent, and then no third', async ({ page }) => {
  await openWorld(page, [person('osmund', 'Osmund Ferrow', 1180), person('rowan', 'Rowan Ferrow', 1204), person('elin', 'Elin Harrow', 1184), parent('osmund', ['rowan'])]);
  await openPage(page, idOf('osmund'));
  await tab(page).click();
  await expect(page.locator('.atlas-family-extend p')).toHaveText('Add a parent, a marriage or a child');
  await card(page, 'Rowan Ferrow').click();
  await expect(page.locator('.atlas-family-extend p')).toHaveText('Add a parent, a marriage or a child for Rowan Ferrow');
  await page.getByRole('button', { name: 'Add a parent for Rowan Ferrow' }).click();
  // Osmund holds the tie already, so only Elin is offered.
  const picker = page.locator('[data-modal="pick-element"]');
  await expect(picker.locator('.atlas-picker-row')).toHaveCount(1);
  await picker.locator('.atlas-picker-row', { hasText: 'Elin Harrow' }).click();
  await expect(page.locator('.atlas-family-parents .atlas-family-card')).toHaveCount(2);
  await expect(me(page)).toHaveText('Rowan Ferrow');
  await expect(heading(page)).toHaveText('Osmund Ferrow');
  await expect(page.locator('.atlas-family-extend p')).toHaveText('Add a marriage or a child for Rowan Ferrow');
  const added = (await relations(page)).find((r: any) => r.actor === idOf('elin'));
  expect(added).toMatchObject({ supertype: 'Kinship', subtype: 'Parent', characters: [idOf('rowan')] });
});

test('a marriage from the tab names both and no actor; with no other character, one is made', async ({ page }) => {
  await openWorld(page, [person('osmund', 'Osmund Ferrow', 1180)]);
  await openPage(page, idOf('osmund'));
  await tab(page).click();
  await page.getByRole('button', { name: 'Add a marriage' }).click();
  await page.fill('[data-modal="create-element"] input[name="element-name"]', 'Elin Harrow');
  await page.click('[data-modal="create-element"] [data-action="create"]');
  await expect(card(page, 'Elin Harrow')).toBeVisible();
  await expect(heading(page)).toHaveText('Osmund Ferrow');
  const [row] = await relations(page);
  expect(row).toMatchObject({ supertype: 'Kinship', subtype: 'Marriage' });
  expect(row.characters[0]).toBe(idOf('osmund'));
  expect(row.characters).toHaveLength(2);
  expect(row.actor ?? null).toBeNull();
});

test('the marriage search makes somebody who is not there yet, under the name typed, and ties them', async ({ page }) => {
  await openWorld(page, [person('josiah', 'Josiah Tarn', 1861), person('walter', 'Walter Tarn', 1890)]);
  await openPage(page, idOf('josiah'));
  await tab(page).click();
  await page.getByRole('button', { name: 'Add a marriage' }).click();
  const picker = page.locator('[data-modal="pick-element"]');
  await picker.locator('[data-role="picker-search"]').fill('Ellen Tarn');
  await expect(picker.locator('.atlas-picker-list')).toContainText('“Ellen Tarn” is a new name here. Press New Character to use it.');
  await picker.getByRole('button', { name: 'New Character' }).click();
  const dialog = page.locator('[data-modal="create-element"]');
  await expect(dialog.locator('input[name="element-name"]')).toHaveValue('Ellen Tarn');
  await dialog.locator('[data-action="create"]').click();
  await expect(card(page, 'Ellen Tarn')).toBeVisible();
  await expect(heading(page)).toHaveText('Josiah Tarn');
  const rows = await relations(page);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ supertype: 'Kinship', subtype: 'Marriage' });
  expect(rows[0].characters[0]).toBe(idOf('josiah'));
  expect(rows[0].characters).toHaveLength(2);
});

test('a child with one parent written so far hangs on a plain line, by that parent', async ({ page }) => {
  await openWorld(page, [person('josiah', 'Josiah Tarn', 1861), person('ellen', 'Ellen Tarn', 1866), person('walter', 'Walter Tarn', 1890), person('edwin', 'Edwin Tarn', 1893), parent('josiah', ['walter', 'edwin']), parent('ellen', ['edwin'])]);
  await openPage(page, idOf('walter'));
  await tab(page).click();
  await expect(page.locator('.atlas-family-rest .atlas-family-word')).toHaveText("Josiah's, with Ellen");
  await expect(page.locator('.atlas-family-lines path').first()).toBeAttached();
  await expect(page.locator('.atlas-family-lines .is-half')).toHaveCount(0);
  if (process.env.TAKE_FRAMES) await page.screenshot({ path: `${process.env.TAKE_FRAMES}/tree-walter.png` });
});

test('a world that is only read says nobody is written down, and offers nothing', async ({ page }) => {
  await openWorld(page, [person('osmund', 'Osmund Ferrow'), person('rowan', 'Rowan Ferrow')]);
  await page.evaluate(async () => {
    const { getState, patchSlice } = await import('/src/core/state.ts' as string);
    const reg = await import('/src/registry/registry.ts' as string);
    const s = getState();
    const next = reg.updateWorldEntry(s.registry, s.active.worldId, { copy_of: { world_id: 'elsewhere', at: new Date().toISOString() } });
    reg.saveRegistry(next);
    patchSlice('registry', next);
  });
  await openPage(page, idOf('osmund'));
  await tab(page).click();
  await expect(page.locator('.atlas-family')).toContainText("Nobody's family is written down here.");
  await expect(page.locator('.atlas-family [data-add]')).toHaveCount(0);
});

test('at a phone\'s width: the pane slid in, nothing past its edge, and the middle person\'s page behind it', async ({ page }) => {
  await openWorld(page, greatHouse());
  await openPage(page, idOf('harald'));
  await tab(page).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(async () => { (await import('/src/layout/narrow-layout.ts' as string)).openDrawer('right'); });
  await expect(card(page, 'Isolde Vane')).toBeVisible();
  const past = await page.evaluate(() => {
    const s = document.querySelector('.atlas-family-scroll')!;
    const edge = s.getBoundingClientRect();
    return [...s.querySelectorAll('.atlas-family-card, .atlas-family-word')].filter(e => {
      const r = e.getBoundingClientRect();
      return r.left < edge.left || r.right > edge.right + 0.5;
    }).length + (s.scrollWidth > s.clientWidth ? 1 : 0);
  });
  expect(past).toBe(0);
  const small = await page.evaluate(() => [...document.querySelectorAll('.atlas-family-card')].filter(e => e.getBoundingClientRect().height < 44).length);
  expect(small).toBe(0);
  // Pressed far down the house: the one who moved is on screen.
  await card(page, 'Sibylla Brackenmoor').click();
  await expect(me(page)).toHaveText('Sibylla Brackenmoor');
  await expect(page.locator('.atlas-family-card.is-me')).toBeInViewport({ ratio: 1 });
  await page.locator('.atlas-family-card.is-me').click();
  await expect(page.locator('body')).not.toHaveClass(/atlas-drawer-right-open/);
  await expect(heading(page)).toHaveText('Sibylla Brackenmoor');
});

test('side by side in a wide pane, with every line on its card, and nothing glides for who asked for no motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // Tall enough that no scrollbar comes or goes: its resize would measure the row a second time.
  await page.setViewportSize({ width: 1440, height: 1000 });
  await openWorld(page, house());
  await openPage(page, idOf('osmund'));
  await tab(page).click();
  await page.evaluate(() => {
    document.querySelector<HTMLElement>('.atlas-middle')!.style.flex = '1 1 0';
    document.querySelector<HTMLElement>('.atlas-right')!.style.flex = '0 0 700px';
  });
  await expect(page.locator('.atlas-family-unions')).toHaveClass(/is-side/);
  await expect.poll(() => page.evaluate(() => {
    const tree = document.querySelector('.atlas-family-tree')!.getBoundingClientRect();
    const ends = [...document.querySelectorAll('.atlas-family-lines path')].map(p => p.getAttribute('d')!);
    return [...document.querySelectorAll('.atlas-family-children > .atlas-family-card')].filter(c => {
      const r = c.getBoundingClientRect();
      return !ends.some(d => Math.abs(Number(d.split('H').pop()) - (r.left - tree.left)) < 1.5 && Math.abs(Number(/V([\d.]+)H/.exec(d)?.[1]) - (r.top - tree.top + r.height / 2)) < 1.5);
    }).length;
  })).toBe(0);
  await card(page, 'Rowan Ferrow').click();
  expect(await page.evaluate(() => document.querySelector('.atlas-family')!.getAnimations({ subtree: true }).filter(a => !(a instanceof CSSTransition)).length)).toBe(0);
});

test('in a pane too narrow for five in a row, the marriages begin near the middle person, not at the far edge', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await openWorld(page, greatHouse());
  await openPage(page, idOf('harald'));
  await tab(page).click();
  const reach = () => page.evaluate(() => {
    const m = document.querySelector('.atlas-family-card.is-me')!.getBoundingClientRect();
    const edge = document.querySelector('.atlas-family-tree')!.getBoundingClientRect().left;
    const p = document.querySelector('.atlas-family-partner > .atlas-family-card')!.getBoundingClientRect().left;
    return { fromMiddle: Math.round(m.left + m.width / 2 - p), fromEdge: Math.round(p - edge) };
  });
  expect((await reach()).fromEdge).toBe(26);
  await page.evaluate(() => {
    document.querySelector<HTMLElement>('.atlas-middle')!.style.flex = '1 1 0';
    document.querySelector<HTMLElement>('.atlas-right')!.style.flex = '0 0 780px';
  });
  await expect.poll(async () => (await reach()).fromMiddle).toBe(200);
  await expect(page.locator('.atlas-family-unions')).not.toHaveClass(/is-side/);
});

test('the keyboard alone: through the family in order, Enter moves, and the way back', async ({ page }) => {
  await openWorld(page, house());
  await openPage(page, idOf('osmund'));
  await tab(page).focus();
  await page.keyboard.press('Enter');
  await expect(me(page)).toHaveText('Osmund Ferrow');
  await page.locator(`[data-p="${idOf('aldric')}"]`).focus();
  const order: string[] = [];
  for (let i = 0; i < 6; i++) {
    order.push(await page.evaluate(() => document.activeElement!.getAttribute('aria-label')!));
    await page.keyboard.press('Tab');
  }
  expect(order).toEqual([
    'Aldric Ferrow, 1150 – 1201, parents, parent of Osmund Ferrow', 'Edda Marl, 1156 – 1209, parent of Osmund Ferrow',
    'Ysolde Ferrow, 1183 – 1240, brother or sister, same parents', 'Corwin Tarn, born 1172, half brother or sister, Aldric\'s, with Maud',
    'Osmund Ferrow, 1180 – 1239, their page is open', 'Elin Harrow, 1184 – 1214, married 1203 to 1214',
  ]);
  await page.keyboard.press('Enter');
  await expect(me(page)).toHaveText('Rowan Ferrow');
  await expect(page.locator('.atlas-family-card.is-me')).toBeFocused();
  await expect(heading(page)).toHaveText('Osmund Ferrow');
  await page.locator('.atlas-family-back').focus();
  await page.keyboard.press('Space');
  await expect(me(page)).toHaveText('Osmund Ferrow');
  await expect(page.locator('.atlas-family-card.is-me')).toBeFocused();
});
