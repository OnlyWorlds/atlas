/**
 * A wood on a map with no picture (1.163.0): offered by its name, drawn among the land, the lakes and the lines, darker in
 * another wood; the sea never offered inside another area; a Pin's round, and the way to it with the area round it. At a
 * desk and on a phone.
 */
import { test, expect, type Page } from './engine';
import { canvas, openMap, round, settled, world, type Pt } from './wood-world';

const GREEN = '#3b5740';
const SAND = '#6f6a50';
const OPEN = 'wood #3b5740', DEEP = 'wood #294130';
const bar = (page: Page) => page.locator('[data-role="map-bar"]');
const act = (page: Page, a: string) => bar(page).locator(`[data-act="${a}"]`);
/** What the map paints, lowest first: a hem by how many woods it goes round, then each shape by its ground, its fill or its line. */
const painted = (page: Page) => canvas(page).evaluate(box => [...box.querySelectorAll('.leaflet-overlay-pane svg g > *')].flatMap(e => {
  if (e.classList.contains('atlas-hem')) return [`hem of ${(e.getAttribute('d')!.match(/M/g) ?? []).length}`];
  if (e.tagName === 'use' || e.classList.contains('atlas-shores') || (e.getAttribute('fill') === 'none' && e.getAttribute('stroke-opacity') === '0')) return [];
  const fill = e.getAttribute('fill')!;
  const crowns = /^url\((#atlas-ink-crowns-.*)\)$/.exec(fill)?.[1];
  return [crowns ? `wood ${box.querySelector(`${crowns} rect`)!.getAttribute('fill')}` : fill === 'none' ? `line ${e.getAttribute('stroke')}` : fill];
}));
async function keep(page: Page, name: string, at: Pt[]): Promise<void> {
  await page.locator('[data-action="draw-polygon"]').click();
  await page.evaluate(async at => { const m = await import('/src/tabs/right/zone-drawing.ts' as string); for (const [x, y] of at) m.placeMarkerAt({ x, y }, 2000, 2000); }, at);
  await page.locator('[data-zone-draft-overlay] [data-action="finish"]').click();
  await page.locator('[data-role="zone-draft-name"]').fill(name);
  await page.locator('[data-zone-draft-overlay] [data-action="keep"]').click();
  await expect(bar(page).locator('.atlas-map-bar-says')).toHaveText(`${name} is on the map.`);
}
const patch = (page: Page, id: string, more: Record<string, unknown>) => page.evaluate(async ({ id, more }) => {
  const api = (window as any).__atlasTestApi, store = api.getActiveStore();
  await store.updateElement(id, more);
  api.patchData(await store.listElements());
}, { id, more });
const spot = (page: Page, x: number, y: number) => page.evaluate(async ([x, y]) => {
  const { mapTabCache } = await import('/src/tabs/right/map-tab-cache.ts' as string);
  const m = [...mapTabCache.values()][0].manager.getMap(), r = m.getContainer().getBoundingClientRect(), p = m.latLngToContainerPoint([y, x]);
  return { x: r.x + p.x, y: r.y + p.y };
}, [x, y]);
/** Its shaping as the map shows it: the shaping's dashes, no resting dots, and how many points it has. */
const shaping = (page: Page, id: string) => page.evaluate(async id => {
  const { mapTabCache } = await import('/src/tabs/right/map-tab-cache.ts' as string);
  const e = [...mapTabCache.values()][0];
  return [e.container.classList.contains('atlas-zone-editing'), e.zoneOverlay.entries.get(id).visibleLayer.getElement().getAttribute('stroke-dasharray'), e.container.querySelectorAll('.atlas-zone-vertex-dot').length,
    (window as any).__atlasTestApi.getState().data.elements.filter((m: any) => m.type === 'marker' && m.zone_id === id).length];
}, id);

for (const face of [
  { name: 'a phone', width: 390, height: 780, touch: true, tag: '' },
  { name: 'a desk', width: 1280, height: 800, touch: false, tag: '' },
  { name: 'a desk, the other engines', width: 1280, height: 800, touch: false, tag: ' @firefox' },
]) test.describe(face.name, () => {
  test.use({ viewport: { width: face.width, height: face.height }, hasTouch: face.touch });

  test(`Make it green and No green, a wood in the wood darker, and no sea inside${face.tag}`, async ({ page }) => {
    test.setTimeout(90_000);
    const ids = await world(page);
    await openMap(page, ids);
    await keep(page, 'The old wood', round(1000, 1000, 600));
    await expect(act(page, 'green')).toHaveText('Make it green');
    await expect(act(page, 'sea')).toHaveCount(0);
    const plain = await painted(page);
    await act(page, 'green').press('Enter');
    await expect(act(page, 'green')).toHaveText('No green');
    await expect(act(page, 'green')).toBeFocused();
    await expect.poll(() => painted(page)).toEqual(['hem of 1', OPEN]);
    await act(page, 'green').press('Enter');
    await expect(act(page, 'green')).toHaveText('Make it green');
    await expect.poll(() => painted(page)).toEqual(plain);
    await act(page, 'green').click();
    await expect(act(page, 'green')).toHaveText('No green');

    await keep(page, 'The trees Odo doesn\'t cut', round(1000, 1150, 200));
    await act(page, 'green').click();
    await expect.poll(() => painted(page)).toEqual(['hem of 1', OPEN, 'hem of 1', DEEP]);
    await keep(page, 'Pond', round(1000, 750, 120));
    await expect(bar(page).locator('.atlas-map-bar-acts > button')).toHaveText(['Draw more', 'Open its page']);
    expect(await page.evaluate(() => (window as any).__atlasTestApi.getState().data.elements.filter((e: any) => e.type === 'zone').map((z: any) => [z.name, z.atlas_color ?? null]).sort()))
      .toEqual([['Pond', null], ['The old wood', GREEN], ['The trees Odo doesn\'t cut', GREEN]]);
  });

  test(`on the island: the sand under it, the track and the tarn over it, each pressed for itself; right again when the wood round it goes${face.tag}`, async ({ page }) => {
    const ids = await world(page, [
      { name: 'River', at: [[1180, 200], [1230, 200], [1230, 1800], [1180, 1800]], color: '#2f6fb0' },
      { name: 'Track', at: [[300, 900], [900, 1000], [1600, 1100]], line: true },
      { name: 'Alder grove', at: round(1000, 1250, 100), color: GREEN },
      { name: 'Tarn', at: round(850, 800, 80), subtype: 'Lake', color: '#1040c0' },
      { name: 'Old wood', at: round(1000, 1000, 420), color: '#3B5740' },
      { name: 'Mere Island', at: round(1000, 1000, 720) },
    ], true);
    await openMap(page, ids);
    await expect.poll(() => painted(page)).toEqual([SAND, 'hem of 1', OPEN, '#1040c0', '#2f6fb0', 'hem of 1', DEEP, 'line #22d3ee']);
    for (const [x, y, name] of [[1000, 1250, 'Alder grove'], [850, 800, 'Tarn'], [1205, 900, 'River'], [1100, 900, 'Old wood'], [1000, 450, 'Mere Island']] as const) {
      const at = await spot(page, x, y);
      const under = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)!.getAttribute('fill'), [at.x, at.y]);
      expect([name, under]).toEqual([name, { 'Alder grove': 'url(#atlas-ink-crowns-3f5f48-on-294130)', Tarn: '#1040c0', River: '#2f6fb0', 'Old wood': 'url(#atlas-ink-crowns-54755a-on-3b5740)', 'Mere Island': SAND }[name]]);
    }
    await patch(page, ids.zones['Old wood'], { atlas_color: null });
    await expect.poll(() => painted(page)).toEqual([SAND, SAND, '#1040c0', '#2f6fb0', 'hem of 1', OPEN, 'line #22d3ee']);
    // Under a picture the same green is a colour like any other.
    await patch(page, ids.map, { image_url: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7' });
    await expect.poll(async () => (await painted(page)).filter(p => /hem|wood/.test(p) || p === GREEN)).toEqual([GREEN]);
  });

  test(`a Pin has a dark round, and the way to it shows the area it lies in, clear of what is over the map${face.tag}`, async ({ page }) => {
    const ids = await world(page, [{ name: 'Mere Island', at: round(700, 1200, 500) }, { name: 'Old wood', at: round(600, 1300, 260), color: GREEN }], false, [[640, 1250, 'location'], [1850, 150, 'character']]);
    await openMap(page, ids);
    /** The sign's ground: right under it, of its size, under every sign, and nothing cut from the sign. */
    const rounds = () => canvas(page).evaluate(box => {
      const at = (e: Element) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round).join(' '); };
      const signs = [...box.querySelectorAll('.leaflet-marker-pane img.leaflet-marker-icon')], under = [...box.querySelectorAll('.atlas-pin-round')];
      const z = (e: Element) => Number(getComputedStyle(e.parentElement!).zIndex);
      return under.length === 0 ? 'none' : JSON.stringify([signs.map(at).sort().join() === under.map(at).sort().join(), z(under[0]) < z(signs[0]), getComputedStyle(signs[0]).borderRadius, getComputedStyle(under[0]).backgroundColor]);
    });
    const ROUNDS = JSON.stringify([true, true, '0px', 'rgba(0, 0, 0, 0.7)']);
    expect(await rounds()).toBe(ROUNDS);
    const wayTo = async (id: string) => {
      await page.evaluate(h => { window.location.hash = h; }, `#/w/${ids.w}/element/${id}`);
      await settled(page);
      await page.locator('[data-action="goto-pin"]').first().click();
      await page.waitForTimeout(900);
    };
    await wayTo(ids.pinned[0]);
    const [nw, se] = [await spot(page, 340, 1560), await spot(page, 860, 1040)];
    const pane = (await canvas(page).boundingBox())!;
    const zooms = (await page.locator('.leaflet-control-zoom').boundingBox())!;
    const chips = (await page.locator('.atlas-pin-filter-strip').boundingBox())!;
    expect([nw.x >= pane.x, nw.y >= chips.y + chips.height, se.x <= pane.x + pane.width, se.y <= zooms.y || se.x <= zooms.x]).toEqual([true, true, true, true]);
    expect(await rounds()).toBe(ROUNDS);
    // As large as that lets it.
    expect(Math.max((se.x - nw.x) / pane.width, (se.y - nw.y) / pane.height)).toBeGreaterThan(0.6);
    await wayTo(ids.pinned[1]);
    expect(await page.evaluate(async () => { const { mapTabCache } = await import('/src/tabs/right/map-tab-cache.ts' as string); return [...mapTabCache.values()][0].manager.getMap().getZoom(); })).toBe(1);
    await patch(page, ids.map, { atlas_map_style: 'ink' });
    await expect.poll(rounds).toBe('none');
    await patch(page, ids.map, { atlas_map_style: null });
    await expect.poll(rounds).toBe(ROUNDS);
    await patch(page, ids.map, { image_url: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7' });
    await expect.poll(rounds).toBe('none');
  });
});

test.describe('shaping a wood', () => {
  test.use({ viewport: { width: 1400, height: 850 } });
  for (const [what, from, to] of [['a wood given another color', GREEN, '#8a5a3b'], ['an area made a wood', '#8a5a3b', GREEN]] as const) test(`goes on for ${what} meanwhile: a press on a side adds a point`, async ({ page }) => {
    const ids = await world(page, [{ name: 'Old wood', at: [[500, 500], [1500, 500], [1500, 1500], [500, 1500]], color: from }]);
    await openMap(page, ids);
    const id = ids.zones['Old wood'], at = await spot(page, 800, 1200);
    await page.mouse.dblclick(at.x, at.y);
    await expect.poll(() => shaping(page, id)).toEqual([true, '5, 5', 0, 4]);
    await patch(page, id, { atlas_color: to });
    await expect.poll(() => shaping(page, id)).toEqual([true, '5, 5', 0, 4]);
    const side = await spot(page, 1000, 500);
    await page.mouse.click(side.x, side.y);
    await expect.poll(() => shaping(page, id)).toEqual([true, '5, 5', 0, 5]);
  });
});
