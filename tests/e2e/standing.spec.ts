/**
 * Whoever is in Gela stands in Gela (1.156.0): a tick on somebody's page, and they stand by the Location's Pin on the
 * open map, at once and by that alone; nothing is written, and no Pin, name or press of the map is taken for it.
 */
import { test, expect, type Page } from './engine';

type Person = [name: string, at: number | null, type?: string];
interface World { w: string; map: string; loc: string[]; who: Record<string, string> }

/** A new browser world: an island of seventeen Markers, three Locations close together with their Pins, these people, and the map open. */
async function island(page: Page, people: Person[], things = 0): Promise<World> {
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
  await page.fill('input[name="world-name"]', 'Sikelia');
  await dialog.locator('[data-action="pick"]').click();
  await page.waitForFunction(() => { const s = (window as any).__atlasTestApi.getState(); return !!s.active?.worldId && !s.data.loading; });
  const world = await page.evaluate(async ({ people, things }) => {
    const api = (window as any).__atlasTestApi; const store = api.getActiveStore();
    const map = await store.createElement('map', { name: 'Sikelia', width: 2000, height: 1600 });
    const coast = await store.createZone({ name: 'Sikelia', supertype: 'Polygon' });
    for (let i = 0; i < 17; i++) {
      const a = (Math.PI * 2 * i) / 17;
      await store.createMarker({ map_id: map.id, zone_id: coast.id, x: Math.round(1000 + 700 * Math.cos(a)), y: Math.round(800 + 420 * Math.sin(a)), order: i });
    }
    const loc: string[] = [];
    for (const [name, x, y] of [['Gela', 1180, 620], ['Akragas', 940, 700], ['Kamarina', 1330, 520]] as const) {
      const l = await store.createElement('location', { name });
      await store.createPin({ map_id: map.id, element_id: l.id, element_type: 'location', x, y });
      loc.push(l.id);
    }
    for (let i = 0; i < things; i++) await store.createElement('object', { name: `Thing ${i}` });
    const who: Record<string, string> = {};
    for (const [name, at, type] of people) who[name] = (await store.createElement(type ?? 'character', { name, ...(at === null ? {} : { location: loc[at] }) })).id;
    api.patchData(await store.listElements());
    const w = api.getState().active.worldId as string;
    window.location.hash = `#/w/${w}/map/${map.id}`;
    return { w, map: map.id as string, loc, who };
  }, { people, things });
  await expect(page.locator('.atlas-map-canvas-container img.leaflet-marker-icon')).toHaveCount(3);
  return world;
}
const go = (page: Page, hash: string) => page.evaluate(h => { window.location.hash = h; }, hash);
const change = (page: Page, id: string, patch: Record<string, unknown>) => page.evaluate(async ({ id, patch }) => {
  const api = (window as any).__atlasTestApi; const store = api.getActiveStore();
  await store.updateElement(id, patch); api.patchData(await store.listElements());
}, { id, patch });
const stands = (page: Page, id: string) => page.locator(`[data-standing="${id}"]`);
const pinsHeld = (page: Page) => page.evaluate(async () => (await (window as any).__atlasTestApi.getActiveStore().listElements()).filter((e: any) => e.type === 'pin').length as number);
/** Every Pin's name with where it stands. */
const names = (page: Page) => page.locator('.pin-label-text').evaluateAll(all => all.map(e => { const r = e.getBoundingClientRect(); return `${e.textContent} ${Math.round(r.x)} ${Math.round(r.y)}`; }).sort());
/** What of the map they lie over: a Pin or the name of one, by its words. */
const covers = (page: Page) => page.evaluate(() => {
  const hit = (a: DOMRect, b: DOMRect): boolean => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
  const map = [...document.querySelectorAll<HTMLElement>('.leaflet-marker-pane img.leaflet-marker-icon:not(.atlas-ghost-pin-icon), .pin-label-text')].filter(e => e.getBoundingClientRect().width > 0);
  return [...document.querySelectorAll<HTMLElement>('.atlas-standing')].filter(e => e.offsetWidth > 0)
    .flatMap(s => map.filter(m => hit(s.getBoundingClientRect(), m.getBoundingClientRect())).map(m => `${s.textContent} over ${m.textContent || (m as HTMLImageElement).alt}`));
});

test('a tick, and Gelon stands at Gela: at once, the same after a reload, and gone with the tick', async ({ page }) => {
  await page.setViewportSize({ width: 1120, height: 630 });
  // How often one of them came in, in this load of the page.
  await page.addInitScript(() => { (window as any).__came = 0; document.addEventListener('animationstart', e => { if (e.animationName === 'atlas-standing-comes') (window as any).__came += 1; }, true); });
  const came = () => page.evaluate(() => (window as any).__came as number);
  const { w, loc, who } = await island(page, [['Gelon', null]]);
  const gelon = stands(page, who.Gelon);
  await go(page, `#/w/${w}/element/${who.Gelon}`);
  const tick = page.locator(`[data-tie="here"][data-tie-to="${loc[0]}"]`);
  await expect(gelon).toHaveCount(0);
  await tick.check();
  await expect(gelon).toBeVisible();
  await expect.poll(came).toBe(1);
  await expect(gelon.locator('.atlas-standing-name')).toHaveText('Gelon');
  await expect(gelon).toHaveAttribute('title', 'Gelon is in Gela');
  await expect.poll(() => covers(page)).toEqual([]);
  expect(await pinsHeld(page)).toBe(3);
  // The map draws again and again, and every name and Gelon stay where they are.
  const settled = async () => { await page.waitForTimeout(250); return [...await names(page), JSON.stringify(await gelon.boundingBox())]; };
  const stood = await settled();
  for (const more of ['Fought at Himera.', 'Won it.', 'Died in his bed.']) { await change(page, who.Gelon, { description: more }); expect(await settled()).toEqual(stood); }
  await page.getByRole('radio', { name: 'Somewhere else' }).check();
  await expect(gelon).toHaveCount(0);
  await tick.check();
  await expect(gelon).toBeVisible();
  await page.reload();
  await expect(gelon).toBeVisible();
  expect(await came()).toBe(0); // there when the map opened: they don't come in
  await expect.poll(() => covers(page)).toEqual([]);
});

test('they follow a new name and a move, stand nowhere beside a Pin of their own, and a name is only ever text', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { map, loc, who } = await island(page, [['Gelon', 0], ['Argos', 0, 'creature']]);
  await expect(stands(page, who.Argos)).toBeVisible();
  await change(page, who.Gelon, { name: '<img src=x onerror="window.__hit=1">', location: loc[1] });
  await expect(stands(page, who.Gelon).locator('.atlas-standing-name')).toHaveText('<img src=x onerror="window.__hit=1">');
  await expect(stands(page, who.Gelon)).toHaveAttribute('title', /is in Akragas$/);
  await expect(stands(page, who.Gelon).locator('img')).toHaveCount(0);
  await change(page, who.Gelon, { name: '' });
  await expect(stands(page, who.Gelon).locator('.atlas-standing-name')).toHaveText('The unnamed character');
  const pin = await page.evaluate(async ({ map, id }) => {
    const api = (window as any).__atlasTestApi; const store = api.getActiveStore();
    const p = await store.createPin({ map_id: map, element_id: id, element_type: 'character', x: 600, y: 900 });
    api.patchData(await store.listElements());
    return p.id as string;
  }, { map, id: who.Gelon });
  await expect(stands(page, who.Gelon)).toHaveCount(0);
  await page.evaluate(async id => { const api = (window as any).__atlasTestApi; const store = api.getActiveStore(); await store.deleteElement(id); api.patchData(await store.listElements()); }, pin);
  await expect(stands(page, who.Gelon)).toBeVisible();
  // Hidden with the Pins they stand at, and back with them; the Pin taken away is not.
  await page.waitForTimeout(300);
  const before = await names(page);
  await page.locator('[data-action="toggle-pins-visibility"]').click();
  await expect(stands(page, who.Argos)).toBeHidden();
  await page.locator('[data-action="toggle-pins-visibility"]').click();
  await expect(stands(page, who.Argos)).toBeVisible();
  await expect(page.locator('.atlas-map-canvas-container img.leaflet-marker-icon')).toHaveCount(3);
  await expect.poll(() => names(page)).toEqual(before); // every name where it had found its room
  await expect.poll(() => covers(page)).toEqual([]);
  expect(await page.evaluate(() => (window as any).__hit)).toBeUndefined();
});

test('a press opens their page, by the keyboard too; a drag moves the map; while a Location is placed the press is the map\'s', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { w, map, who } = await island(page, [['Gelon', 0]]);
  const gelon = stands(page, who.Gelon);
  await expect(gelon).toBeVisible();
  await page.locator('.leaflet-control-zoom-in').click();
  await page.locator('.leaflet-control-zoom-in').click();
  await page.waitForTimeout(600);
  const from = (await gelon.boundingBox())!;
  await page.mouse.move(from.x + 20, from.y + 10);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y + 50, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => Math.round((await gelon.boundingBox())!.y - from.y)).toBeGreaterThan(20);
  expect(page.url()).toContain(`/map/${map}`);
  await gelon.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/element/${who.Gelon}`));
  await go(page, `#/w/${w}/map/${map}`);
  await page.locator('[data-action="put-location"]').click();
  // A name hears no press while something is placed: the map under it does.
  const at = (await gelon.boundingBox())!;
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  await expect(page.locator('[data-role="picker-search"], [data-modal="create-element"]').first()).toBeVisible();
  expect(page.url()).toContain(`/map/${map}`);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await gelon.click();
  await expect(page).toHaveURL(new RegExp(`/element/${who.Gelon}`));
});

test('in a larger world only who was put there while the map stood open; six and a count, which a right-click shows as well', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { loc, who } = await island(page, [['Theron', 0], ['Gelon', null]], 14);
  await page.waitForTimeout(500);
  await expect(page.locator('.atlas-standing')).toHaveCount(0);
  await change(page, who.Gelon, { location: loc[0] });
  await expect(stands(page, who.Gelon)).toBeVisible();
  await expect(stands(page, who.Theron)).toHaveCount(0);
  await page.evaluate(async at => {
    const api = (window as any).__atlasTestApi; const store = api.getActiveStore();
    for (let i = 0; i < 8; i++) { await store.createElement('character', { name: `Rower ${i}`, location: at }); api.patchData(await store.listElements()); await new Promise(r => setTimeout(r, 5)); }
  }, loc[2]);
  const more = page.locator('.atlas-standing-more:visible');
  await expect(more).toHaveText('+2');
  await expect(more).toHaveAttribute('aria-label', '2 more are in Kamarina');
  expect(await covers(page)).toEqual([]);
  const ghosts = page.locator('.atlas-ghost-pin-icon');
  await more.click();
  await expect(ghosts).toHaveCount(2);
  await expect(more).toHaveAttribute('aria-pressed', 'true');
  await more.click();
  await expect(ghosts).toHaveCount(0);
  await page.locator('img[alt="Gela"]').click({ button: 'right' });
  await expect(ghosts).toHaveCount(1); // Theron; Gelon stands there already
  await expect(page.locator('.atlas-ghost-pin-label')).toHaveCSS('display', 'flex'); // Leaflet's own block let a long name run over the next one
  await expect(stands(page, who.Gelon)).toBeVisible();
  await change(page, who.Theron, { location: null });
  await expect(ghosts).toHaveCount(0);
});

test('somebody born after the world\'s now: there by the tick, and after a reload the date bar says why not, with the way to them', async ({ page }) => {
  await page.setViewportSize({ width: 1120, height: 630 });
  const { w, loc, who } = await island(page, [['Gelon', null]]);
  await page.evaluate(async () => {
    const api = (window as any).__atlasTestApi; const active = api.getState().active;
    await api.getActiveStore().writeWorldMeta({ time_current: 500 });
    api.patchSlice('active', { ...active, meta: { ...active.meta, time_current: 500 } });
  });
  await change(page, who.Gelon, { birth_date: 600 });
  const bar = page.locator('[data-role="map-datebar"]');
  await expect(bar).toBeHidden();
  await go(page, `#/w/${w}/element/${who.Gelon}`);
  await page.locator(`[data-tie="here"][data-tie-to="${loc[0]}"]`).check();
  await expect(stands(page, who.Gelon)).toBeVisible();
  await expect(bar).toBeVisible();
  await go(page, `#/w/${w}`); // his own page would show him whatever the date
  await page.reload();
  await expect(bar).toBeVisible();
  await expect(stands(page, who.Gelon)).toHaveCount(0);
  await bar.locator('[data-action="datebar-all"]').click();
  await expect(stands(page, who.Gelon)).toBeVisible();
  await bar.locator('[data-action="datebar-now"]').click();
  await expect(stands(page, who.Gelon)).toHaveCount(0);
});

for (const tag of ['', ' @firefox']) {
  test(`whoever is on the island itself, which has no Pin, stands in the middle of its shore, and goes with it${tag}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const { w, map, who } = await island(page, [['Gelon', null], ['Hieron', 0]]);
    const isle = await page.evaluate(async () => {
      const api = (window as any).__atlasTestApi; const store = api.getActiveStore();
      const coast = (await store.listElements()).find((e: any) => e.type === 'zone');
      const l = await store.createElement('location', { name: 'My Sicily', zone: coast.id });
      api.patchData(await store.listElements());
      return l.id as string;
    });
    await go(page, `#/w/${w}/element/${who.Gelon}`);
    await page.locator(`[data-tie="here"][data-tie-to="${isle}"]`).check();
    await expect(stands(page, who.Gelon)).toBeVisible();
    await expect(stands(page, who.Gelon)).toHaveAttribute('title', 'Gelon is in My Sicily');
    await expect.poll(() => covers(page)).toEqual([]);
    // Within the shore as it is drawn, by the outline's own box.
    const inside = await page.evaluate(id => {
      const s = document.querySelector(`[data-standing="${id}"]`)!.getBoundingClientRect(); const z = document.querySelector('.atlas-map-canvas-container path.leaflet-interactive')!.getBoundingClientRect();
      return s.left > z.left && s.right < z.right && s.top > z.top && s.bottom < z.bottom;
    }, who.Gelon);
    expect(inside).toBe(true);
    if (process.env.LOOK && !tag) await page.screenshot({ path: process.env.LOOK });
    // The Zones put away take them along; whoever stands at a Pin stays.
    await page.locator('[data-action="toggle-zones-visibility"]').click();
    await expect(stands(page, who.Gelon)).toBeHidden();
    await expect(stands(page, who.Hieron)).toBeVisible();
    await change(page, who.Gelon, { description: 'Seen while the Zones were away.' });
    await page.locator('[data-action="toggle-zones-visibility"]').click();
    await expect(stands(page, who.Gelon)).toBeVisible();
    // The list knows it is on this map.
    await expect(page.locator(`.atlas-row[data-element-id="${isle}"] .atlas-elements-row-onmap-badge`)).toHaveCount(1);
    // On its page the map opens at the Zone; on Home it is no Location without a map.
    await go(page, `#/w/${w}/element/${isle}`);
    await expect(page.locator(`[data-action="open-map"][data-map-id="${map}"]`)).toHaveCount(1);
    await page.reload();
    await expect(stands(page, who.Gelon)).toBeVisible();
  });
}

test('a note takes its own room beside the ticks of a page just begun, and a coast is no large world', async ({ page }) => {
  await page.setViewportSize({ width: 1120, height: 630 });
  await island(page, [['Gelon', null], ['Hieron', null], ['Theron', null], ['Damarete', null]]);
  await page.evaluate(async () => {
    const api = (window as any).__atlasTestApi; const store = api.getActiveStore();
    const other = await store.createElement('map', { name: 'The straits', width: 900, height: 900 });
    for (let i = 0; i < 40; i++) await store.createMarker({ map_id: other.id, x: i * 10, y: 5, order: i });
    api.patchData(await store.listElements());
  });
  const make = async (type: string, name: string): Promise<void> => {
    await page.evaluate(async t => {
      const { ElementCreateModal } = await import('/src/ui/element-create-modal.ts' as string);
      const { toastManager } = await import('/src/ui/toast-manager.ts' as string);
      new ElementCreateModal(toastManager, { initialType: t }).open();
    }, type);
    await page.fill('[data-modal="create-element"] input[name="element-name"]', name);
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-modal="create-element"]')).toHaveCount(0);
  };
  await make('character', 'Aenesidemus');
  await expect(page.locator('[data-role="belong"]')).toBeVisible();
  await expect(page.locator('.atlas-guide-note[data-note="lens"]')).toHaveCount(0);
  await make('event', 'The battle of Himera');
  const note = page.locator('.atlas-guide-note');
  await expect(note).toBeVisible();
  await expect(page.locator('[data-role="belong"]')).toBeVisible();
  // Whatever of the page can be seen ends where the note begins.
  await expect.poll(async () => {
    const [n, p] = [(await note.boundingBox())!, (await page.locator('.atlas-middle-content').boundingBox())!];
    return n.y - (p.y + p.height);
  }).toBeGreaterThanOrEqual(0);
});

test('with a few Pins close to one spot every name and whoever stands there keep their places as the map draws again', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { loc, who } = await island(page, [['Gelon', 0]]);
  await page.waitForTimeout(500); // the fit's own movement
  // Four Pins in a column, each on the next one's name, and the last with a name the map prints already: none is left in its first place.
  await page.evaluate(async ({ loc }) => {
    const api = (window as any).__atlasTestApi; const store = api.getActiveStore();
    const pins = (await store.listElements()).filter((e: any) => e.type === 'pin');
    for (const [i, [x, y]] of ([[1000, 800], [1000, 640], [1000, 480]] as const).entries()) await store.updateElement(pins.find((p: any) => p.element_id === loc[i]).id, { x, y });
    const l = await store.createElement('location', { name: 'Gela' });
    await store.createPin({ map_id: pins[0].map_id, element_id: l.id, element_type: 'location', x: 1000, y: 330 });
    api.patchData(await store.listElements());
  }, { loc });
  const settled = async () => { await page.waitForTimeout(300); return [...await names(page), JSON.stringify(await stands(page, who.Gelon).boundingBox())]; };
  const stood = await settled();
  for (const more of ['Fought.', 'Won.', 'Died.']) { await change(page, who.Gelon, { description: more }); expect(await settled()).toEqual(stood); }
  expect(await covers(page)).toEqual([]);
});

test('a note never comes up over what was pressed a moment ago', async ({ page }) => {
  await page.setViewportSize({ width: 1120, height: 630 });
  const { w, loc, who } = await island(page, [['Gelon', null]], 14);
  await go(page, `#/w/${w}/element/${who.Gelon}`);
  await page.locator('[data-action="show-all-fields"]').click();
  await expect(page.locator('[data-role="belong"]')).toHaveCount(0); // no ticks here: the press alone decides
  const pane = (await page.locator('.atlas-middle-content').boundingBox())!;
  const y = pane.y + pane.height - 40;
  const said = async (press: boolean): Promise<number> => {
    await page.waitForTimeout(press ? 0 : 4100);
    if (press) await page.mouse.click(pane.x + 17, y); // the page's margin, under the note's left end
    await change(page, who.Gelon, { location: loc[0] });
    await page.evaluate(async id => { ((await import('/src/ui/guide-note.ts' as string)) as any).reportGesture({ kind: 'location-set', character: id }, {}); }, who.Gelon);
    const note = page.locator('.atlas-guide-note[data-note="placed"]');
    await expect(note).toBeVisible();
    const top = (await note.boundingBox())!.y;
    const foot = await page.locator('.atlas-middle-content').boundingBox();
    await note.locator('[data-note-close]').click();
    return top - (foot!.y + foot!.height);
  };
  expect(await said(false)).toBeLessThan(0); // it floats, as ever
  await change(page, who.Gelon, { location: null });
  expect(await said(true)).toBeGreaterThanOrEqual(0);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test('the tick, then the map: Gelon stands there, 44 pixels to press, and a tap opens his page', async ({ page }) => {
    const { w, loc, who } = await island(page, [['Gelon', null], ['Theron', 1], ['Phalaris', 1]]);
    await go(page, `#/w/${w}/element/${who.Gelon}`);
    await page.locator(`[data-tie="here"][data-tie-to="${loc[0]}"]`).check();
    await page.evaluate(async () => { ((await import('/src/layout/narrow-layout.ts' as string)) as any).openDrawer('right'); });
    const gelon = stands(page, who.Gelon);
    await expect(gelon).toBeVisible();
    await page.waitForTimeout(500);
    const box = (await gelon.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(await covers(page)).toEqual([]);
    // The Pins' own names have found their room too: none lies over another.
    const apart = await page.locator('.pin-label-text').evaluateAll(all => all.map(e => e.getBoundingClientRect()).filter(r => r.width > 0)
      .every((a, i, rs) => rs.every((b, k) => k <= i || a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top)));
    expect(apart).toBe(true);
    await gelon.tap();
    await expect(page).toHaveURL(new RegExp(`/element/${who.Gelon}`));
  });
});
