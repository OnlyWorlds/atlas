/**
 * A sea round what somebody drew, by one press in the bar after it, and the way back from the drawer that covers a
 * phone (1.161.0): what is written, how it is drawn at a desk and on a phone, and that the page beneath is as it was.
 */
import { test, expect, type Locator, type Page } from './engine';

type Pt = [x: number, y: number];
interface Area { name: string; at: Pt[]; line?: boolean; color?: string; subtype?: string }
const round = (cx: number, cy: number, r: number, n = 16): Pt[] => Array.from({ length: n }, (_, i): Pt => {
  const t = (i / n) * Math.PI * 2, k = r * (1 + 0.12 * Math.sin(3 * t));
  return [Math.round(cx + k * Math.cos(t)), Math.round(cy + k * Math.sin(t))];
});

/** A browser world holding a Location, Mara who is there, and a Map with these on it; its address opened as from Home. */
async function world(page: Page, areas: Area[] = [], sea = false): Promise<{ w: string; map: string; inn: string; mara: string }> {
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
  await page.waitForFunction(() => { const s = (window as any).__atlasTestApi.getState(); return !!s.active?.worldId && !s.data.loading; });
  return page.evaluate(async ({ areas, sea }) => {
    const api = (window as any).__atlasTestApi, store = api.getActiveStore();
    const inn = await store.createElement('location', { name: 'The Drowned Bell' });
    const mara = await store.createElement('character', { name: 'Mara', location: inn.id, description: 'She keeps the light. '.repeat(400) });
    const map = await store.createElement('map', { name: 'Saltmere', width: 2000, height: 2000, ...(sea ? { background_color: '#0c2531' } : {}) });
    for (const a of areas) {
      const zone = await store.createZone({ name: a.name, shape: a.line ? 'line' : 'polygon', ...(a.color ? { atlas_color: a.color } : {}), ...(a.subtype ? { subtype: a.subtype } : {}) });
      for (let i = 0; i < a.at.length; i++) await store.createMarker({ name: '', map_id: map.id, zone_id: zone.id, x: a.at[i][0], y: a.at[i][1], order: i });
    }
    const x_strand = { character: mara.id, location: inn.id };
    await store.writeWorldMeta({ x_strand });
    const { getState, patchActiveMeta } = await import('/src/core/state.ts' as string);
    const w = getState().active.worldId as string;
    patchActiveMeta(w, { x_strand });
    api.patchData(await store.listElements());
    return { w, map: map.id as string, inn: inn.id as string, mara: mara.id as string };
  }, { areas, sea });
}
const go = (page: Page, hash: string) => page.evaluate(h => { window.location.hash = h; }, hash);
async function openMap(page: Page, { w, map }: { w: string; map: string }): Promise<void> {
  await page.evaluate(async to => { (await import('/src/tabs/right/map-open.ts' as string)).navigateWithMap(to); }, `#/w/${w}/map/${map}`);
  await expect(canvas(page)).toBeVisible();
  await settled(page);
}
const canvas = (page: Page) => page.locator('.atlas-map-canvas-container');
const bar = (page: Page) => page.locator('[data-role="map-bar"]');
const sea = (page: Page) => bar(page).locator('[data-act="sea"]');
/** Until nothing slides any more. */
const settled = (page: Page) => page.waitForTimeout(350);
const colourOf = (page: Page, id: string): Promise<unknown> => page.evaluate(async i => (await (window as any).__atlasTestApi.getActiveStore().getElement(i)).background_color ?? null, id);
/** What the map paints, lowest first: the outlines of the sea, its bands, then each shape by its fill or its line. */
const painted = (page: Page) => canvas(page).evaluate(box => [...box.querySelectorAll('.leaflet-overlay-pane svg g > *')]
  .filter(e => e.getAttribute('stroke-opacity') !== '0')
  .map(e => (e.classList.contains('atlas-shores') ? `outlines of ${(e.getAttribute('d')!.match(/M/g) ?? []).length}` : e.tagName === 'use' ? 'band' : e.getAttribute('fill') === 'none' ? `line ${e.getAttribute('stroke')}` : e.getAttribute('fill')!)));
/** Draws an area through the drawing itself and keeps it: the bar after it is the one a person meets. */
async function keep(page: Page, name: string, at: Pt[]): Promise<void> {
  await page.locator('[data-action="draw-polygon"]').click();
  await page.evaluate(async at => { const m = await import('/src/tabs/right/zone-drawing.ts' as string); for (const [x, y] of at) m.placeMarkerAt({ x, y }, 2000, 2000); }, at);
  await page.locator('[data-zone-draft-overlay] [data-action="finish"]').click();
  await page.locator('[data-role="zone-draft-name"]').fill(name);
  await page.locator('[data-zone-draft-overlay] [data-action="keep"]').click();
  await expect(bar(page)).toBeVisible();
}
/** Presses the map at a spot of its own, and waits for the page of what lies there. */
async function pressAt(page: Page, x: number, y: number, name: string): Promise<void> {
  const { at, id } = await page.evaluate(async ([x, y, name]) => {
    const { mapTabCache } = await import('/src/tabs/right/map-tab-cache.ts' as string);
    const m = [...mapTabCache.values()][0].manager.getMap(), r = m.getContainer().getBoundingClientRect(), p = m.latLngToContainerPoint([y, x]);
    return { at: [r.x + p.x, r.y + p.y], id: (window as any).__atlasTestApi.getState().data.elements.find((e: any) => e.name === name).id as string };
  }, [x, y, name] as const);
  await page.mouse.click(at[0], at[1]);
  await expect.poll(() => page.evaluate(() => window.location.hash)).toContain(id);
}
const inside = async (of: Locator, page: Page): Promise<void> => {
  const wide = page.viewportSize()!.width;
  for (const b of await of.all()) {
    const r = (await b.boundingBox())!;
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.x + r.width).toBeLessThanOrEqual(wide);
  }
};

const WATER = 'rgb(12, 37, 49)';
const SAND = '#6f6a50';
const FACES = [
  { name: 'a phone', width: 390, height: 844, touch: true, tag: '' },
  { name: 'a desk', width: 1440, height: 900, touch: false, tag: '' },
  { name: 'a desk, the other engines', width: 1440, height: 900, touch: false, tag: ' @firefox' },
] as const;

for (const face of FACES) test.describe(face.name, () => {
  test.use({ viewport: { width: face.width, height: face.height }, hasTouch: face.touch });

  test(`Sea round it, No sea, and the inn on the island${face.tag}`, async ({ page }) => {
    test.setTimeout(90_000);
    const ids = await world(page);
    await openMap(page, ids);
    await keep(page, 'Mere Island', round(1000, 1000, 420));
    const button = sea(page);
    const says = bar(page).locator('.atlas-map-bar-says');
    await expect(button).toHaveText('Sea round it');
    const around = () => canvas(page).evaluate(e => getComputedStyle(e).backgroundColor);
    const [before, plain] = [await around(), await painted(page)];
    if (face.touch) for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await settled(page);
      const acts = bar(page).locator('.atlas-map-bar-acts > button:visible');
      await expect(acts).toHaveText(['Put The Drowned Bell on it', 'Sea round it', 'Draw more', 'more_horiz']);
      await inside(acts, page);
      for (const h of await acts.evaluateAll(all => all.map(b => b.getBoundingClientRect().height))) expect(h).toBeGreaterThanOrEqual(44);
      expect(await acts.evaluateAll(all => all.map(b => b.scrollWidth <= b.clientWidth))).toEqual([true, true, true, true]);
    }
    if (face.touch) await page.setViewportSize({ width: face.width, height: face.height });
    await settled(page);

    // By the keyboard, since Safari gives the focus to no button that is clicked: it stays on the one that turns.
    await button.press('Enter');
    await expect(button).toHaveText('No sea');
    await expect(button).toBeFocused();
    await expect(says).toHaveText('Mere Island is on the map.');
    expect(await colourOf(page, ids.map)).toBe('#0c2531');
    await expect.poll(() => painted(page)).toEqual(['outlines of 1', ...Array(6).fill('band'), SAND]);
    expect(await around()).toBe(WATER);
    // No frame parts the canvas from what lies round it.
    expect(await canvas(page).evaluate(e => getComputedStyle(e.querySelector('.leaflet-atlasBgImage-pane path, .leaflet-atlasBgImage-pane canvas') ?? e).stroke)).not.toContain('34, 211');

    await button.press('Enter');
    await expect(button).toHaveText('Sea round it');
    await expect(button).toBeFocused();
    expect(await colourOf(page, ids.map)).toBeNull();
    await expect.poll(async () => [await around(), await painted(page)]).toEqual([before, plain]);

    await button.click();
    await expect(button).toHaveText('No sea');
    await bar(page).locator('[data-act="put"]').click();
    const box = (await canvas(page).boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(says).toHaveText('The Drowned Bell is on the map. What is Mere Island?');
    await expect(page.locator(`[data-standing="${ids.mara}"]`)).toBeVisible();
    await bar(page).locator('[data-act="somewhere"]').click();
    await expect(says).toHaveText('The Drowned Bell is in Mere Island now. Mere Island is a Location.');
    // The sea was not made in this bar, so it is not this one's to take.
    await expect(bar(page).locator('.atlas-map-bar-acts > button')).toHaveText(['Draw more', 'Open its page']);
  });

  test(`two islands share one water, under all the land; a colour, a line and a wood on the island stay to be pressed${face.tag}`, async ({ page }) => {
    const ids = await world(page, [
      { name: 'Wood', at: round(850, 1000, 90) },
      { name: 'Path', at: [[600, 900], [900, 1100], [1050, 1300]], line: true },
      { name: 'Red March', at: round(800, 1300, 80), color: '#b03030' },
      { name: 'Mere Island', at: round(850, 1050, 420) },
      { name: 'Skerry', at: round(1500, 1000, 160) },
    ], true);
    await openMap(page, ids);
    await expect.poll(() => painted(page)).toEqual(['outlines of 3', ...Array(6).fill('band'), SAND, SAND, SAND, 'line #22d3ee', '#b03030']);
    // The wood drawn first lies over the island, and a press on it is its own.
    await pressAt(page, 850, 960, 'Wood');
  });

  test(`a lake is no land: its own look on the island, and the islet on it is the one pressed${face.tag}`, async ({ page }) => {
    const ids = await world(page, [
      { name: 'Islet', at: round(900, 1000, 90) },
      { name: 'Mirror Lake', at: round(900, 1000, 260), subtype: 'Lake', color: '#1040c0' },
      { name: 'Tarn', at: round(1350, 1000, 120), subtype: 'Lake' },
      { name: 'Mere Island', at: round(1000, 1000, 560) },
    ], true);
    await openMap(page, ids);
    await expect.poll(() => painted(page)).toEqual(['outlines of 2', ...Array(6).fill('band'), SAND, '#1040c0', '#22d3ee', SAND]);
    await pressAt(page, 900, 1000, 'Islet');
  });
});

test.describe('the way back', () => {
  const back = (page: Page) => page.locator('.atlas-tab-back');
  const drawer = (page: Page) => page.locator('.atlas-right');
  const shut = (page: Page) => expect(page.locator('body')).not.toHaveClass(/atlas-drawer-right-open/);
  const open = async (page: Page) => { await page.locator('.atlas-room-nav-drawer-btn.is-right').click(); await settled(page); };

  for (const width of [390, 560]) test(`at ${width} it covers all, and leads back to Home, to a page and to Writing as they were`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const ids = await world(page);
    await openMap(page, ids);
    for (const [hash, name, icon] of [[null, 'Back to Home', 'home'], [`#/w/${ids.w}/element/${ids.mara}`, 'Back to Mara', 'person'], [`#/w/${ids.w}/writing`, 'Back to Writing', 'menu_book'], [`#/w/${ids.w}/timeline`, 'Back to Charts', 'insights']] as const) {
      if (hash) { await go(page, hash); await shut(page); await open(page); }
      await expect(back(page)).toBeVisible();
      await expect(page.getByRole('button', { name, exact: true })).toHaveCount(1);
      await expect(back(page).locator('.material-symbols-outlined')).toHaveText(icon);
      const pane = (await drawer(page).boundingBox())!;
      expect([pane.x, pane.width]).toEqual([0, width]);
      expect((await back(page).boundingBox())!).toMatchObject({ x: 0, width: 48 });
      await inside(page.locator('.atlas-map-toolbar button:visible'), page);
      const address = await page.evaluate(() => window.location.hash);
      await back(page).click();
      await shut(page);
      await expect(page.locator('.atlas-room-nav-drawer-btn.is-right')).toBeFocused();
      expect(await page.evaluate(() => window.location.hash)).toBe(address);
    }
    // Scrolled where it was.
    await go(page, `#/w/${ids.w}/element/${ids.mara}`);
    await expect(page.locator('[data-role="element-name"]').first()).toHaveText('Mara');
    const scroll = () => page.evaluate(() => Math.max(...[...document.querySelectorAll('.atlas-middle, .atlas-middle *')].map(e => e.scrollTop)));
    await page.evaluate(() => { for (const e of document.querySelectorAll('.atlas-middle *')) if (e.scrollHeight > e.clientHeight + 400) e.scrollTop = 300; });
    const was = await scroll();
    expect(was).toBeGreaterThan(200);
    await open(page);
    await back(page).click();
    await shut(page);
    expect(await scroll()).toBe(was);
  });

  test('at 561 the drawer is what it was, and at a desk there is no way back to draw', async ({ page }) => {
    await page.setViewportSize({ width: 561, height: 844 });
    await openMap(page, await world(page));
    await expect(back(page)).toBeHidden();
    expect((await drawer(page).boundingBox())!.width).toBe(420);
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(back(page)).toBeHidden();
  });

  test('in the tour nothing of it changes', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openMap(page, await world(page));
    await page.evaluate(() => document.body.classList.add('atlas-touring', 'atlas-tour-cap-shell', 'atlas-tour-cap-rightpane'));
    await settled(page);
    await expect(back(page)).toBeHidden();
    expect(Math.round((await drawer(page).boundingBox())!.width)).toBe(343);
  });

  test('it stays in sight over a scrolled row, the open tab beside it, and keeps the focus when the row is drawn anew', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const ids = await world(page);
    await page.evaluate(async () => {
      const api = (window as any).__atlasTestApi, store = api.getActiveStore();
      const { openMapTab } = await import('/src/tabs/right/map-index-tab.ts' as string);
      for (const name of ['The northern coast', 'The southern coast', 'The harbour quarter']) {
        const m = await store.createElement('map', { name });
        api.patchData(await store.listElements());
        openMapTab(m);
      }
    });
    await openMap(page, ids);
    const row = page.locator('.atlas-tab-bar');
    const whole = async () => {
      const [b, t] = [(await back(page).boundingBox())!, (await page.locator('.atlas-tab.active').boundingBox())!];
      expect(b.x).toBe(0);
      expect(t.x).toBeGreaterThanOrEqual(b.x + b.width - 0.5);
      expect(t.x + t.width).toBeLessThanOrEqual(390.5);
    };
    await row.evaluate(e => { e.scrollLeft = 9999; });
    await whole();
    expect(await back(page).evaluate(e => { const r = e.getBoundingClientRect(); return document.elementFromPoint(r.x + 24, r.y + 20)!.closest('button') === e; })).toBe(true);
    // The Web, off to the left by now, opened from elsewhere: brought whole beside the way back, not under it.
    await page.evaluate(() => { const api = (window as any).__atlasTestApi; const { ui } = api.getState(); void import('/src/core/state.ts' as string).then(m => m.patchSlice('ui', { ...ui, rightActiveIndex: 0 })); });
    await expect(page.locator('.atlas-tab.active')).toHaveText(/Web/);
    await whole();

    await go(page, `#/w/${ids.w}/element/${ids.mara}`);
    await shut(page);
    await open(page);
    await back(page).focus();
    await page.evaluate(async id => { const api = (window as any).__atlasTestApi, store = api.getActiveStore(); await store.updateElement(id, { name: 'Mara Venn' }); api.patchData(await store.listElements()); }, ids.mara);
    await expect(back(page)).toHaveAttribute('aria-label', 'Back to Mara Venn');
    await expect(back(page)).toBeFocused();
    await page.keyboard.press('Enter');
    await shut(page);
    await expect(page.locator('.atlas-room-nav-drawer-btn.is-right')).toBeFocused();
  });
});

test.describe('a Pin\'s button, after the pane has changed its width', () => {
  /** Two Pins far apart; what is asked is which of the two the map shows once its flight is over. */
  const pinned = async (page: Page) => {
    const ids = await world(page);
    await page.evaluate(async ({ map, inn, mara }) => {
      const api = (window as any).__atlasTestApi, store = api.getActiveStore();
      await store.createPin({ map_id: map, element_id: inn, element_type: 'location', x: 400, y: 1500 });
      await store.createPin({ map_id: map, element_id: mara, element_type: 'character', x: 1600, y: 500 });
      api.patchData(await store.listElements());
    }, ids);
    await openMap(page, ids);
    return ids;
  };
  const view = (page: Page) => page.evaluate(async () => {
    const { mapTabCache } = await import('/src/tabs/right/map-tab-cache.ts' as string);
    const m = [...mapTabCache.values()][0].manager.getMap(), c = m.getCenter();
    return [Math.round(c.lat / 10), Math.round(c.lng / 10), m.getZoom()];
  });
  const press = (page: Page) => page.locator('[data-action="goto-pin"]').first().click();
  const [INN, MARA] = [[150, 40, 1], [50, 160, 1]];

  test('at a desk, the divider dragged while the Web was in front', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const ids = await pinned(page);
    for (const [i, [id, there]] of ([[ids.mara, MARA], [ids.inn, INN], [ids.mara, MARA], [ids.inn, INN]] as const).entries()) {
      await page.locator('.atlas-tab[data-tab-kind="context"]').click();
      const d = (await page.locator('.atlas-shell > .atlas-divider').last().boundingBox())!;
      const [x, by] = [d.x + d.width / 2, i < 2 ? 60 : -60];
      await page.mouse.move(x, 400); await page.mouse.down(); await page.mouse.move(x + by / 2, 400); await page.mouse.move(x + by, 400); await page.mouse.up();
      await go(page, `#/w/${ids.w}/element/${id}`);
      await settled(page);
      await press(page);
      await page.waitForTimeout(900); // the flight, and whatever would undo it
      expect([i, await view(page)]).toEqual([i, there]);
    }
  });

  test('on a phone turned while the Web was in front', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const ids = await pinned(page);
    await go(page, `#/w/${ids.w}/element/${ids.mara}`);
    await settled(page);
    await press(page);
    await page.waitForTimeout(900);
    expect(await view(page)).toEqual(MARA);
    await page.locator('.atlas-tab[data-tab-kind="context"]').click();
    await page.setViewportSize({ width: 844, height: 390 });
    await go(page, `#/w/${ids.w}/element/${ids.inn}`);
    await settled(page);
    await press(page);
    await page.waitForTimeout(900);
    expect(await view(page)).toEqual(INN);
  });
});
