/**
 * Where a track crosses a road or a brook is the one spot one looks for, so no name lies on it (1.168.0): a name on
 * another line slides along its own, or an area's goes over the area, and every name that showed still shows. And what
 * is typed after Ctrl+K before the search box's code has come stands in the box.
 */
import { test, expect, type Page } from './engine';
import { canvas, openMap, round, world, type Area } from './wood-world';

/** The names in sight, each with the other lines that run under it. */
const names = (page: Page) => canvas(page).evaluate(async box => {
  const { mapTabCache } = await import('/src/tabs/right/map-tab-cache.ts' as string);
  const o = [...mapTabCache.values()][0].zoneOverlay, c = box.getBoundingClientRect();
  const lines = o.getZoneIds().filter((id: string) => o.getZoneMode(id) === 'line').map((id: string) => ({ name: o.getLabelElement(id)?.textContent, at: o.getOutline(id) }));
  const out: Record<string, string[]> = {};
  for (const span of box.querySelectorAll('.atlas-zone-label:not(.atlas-label-culled) span')) {
    const r = span.getBoundingClientRect();
    out[span.textContent!] = lines.filter((l: any) => l.name !== span.textContent && l.at.slice(1).some((q: any, i: number) => {
      for (let k = 0; k <= 400; k++) {
        const x = c.x + l.at[i].x + (q.x - l.at[i].x) * k / 400, y = c.y + l.at[i].y + (q.y - l.at[i].y) * k / 400;
        if (x > r.left && x < r.right && y > r.top && y < r.bottom) return true;
      }
      return false;
    })).map((l: any) => l.name);
  }
  return out;
});

const SAND = '#d8cda6';
const maps: Record<string, Area[]> = {
  // Each crosses the other in its middle, where its name stands by itself.
  'a road and a path through a wood': [
    { name: 'The old road', at: [[100, 1500], [1900, 500]], line: true, color: SAND },
    { name: 'Goat path', at: [[150, 400], [1850, 1600]], line: true, color: SAND },
    { name: 'Old wood', at: round(1000, 1000, 480), color: '#3b5740' },
  ],
  'a track and a brook by the trees in a wood': [
    { name: 'The track', at: [[150, 800], [700, 1000], [1150, 1120], [1500, 900], [1900, 1350]], line: true, color: SAND },
    { name: 'The brook', at: [[250, 1850], [750, 1600], [950, 800], [1350, 300]], line: true },
    { name: 'The old wood', at: round(1000, 1000, 620), color: '#3b5740' },
    { name: "The trees Odo doesn't cut", at: round(1100, 1350, 230), color: '#26402c' },
  ],
};
for (const [width, height, tag] of [[390, 780, ''], [1280, 800, ''], [1280, 800, ' @firefox']] as const) {
  test(`no name lies on another's line, and every name shows, ${width} wide${tag}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    for (const [what, areas] of Object.entries(maps)) {
      await openMap(page, await world(page, areas));
      await expect.poll(() => names(page), what).toEqual(Object.fromEntries(areas.map(a => [a.name, []])));
      // And the next pass, which finds them where this one put them, puts them there again.
      const [once, again] = await page.evaluate(async () => {
        const { mapTabCache } = await import('/src/tabs/right/map-tab-cache.ts' as string);
        const { refreshLabelDensity } = await import('/src/tabs/right/map-label-density.ts' as string);
        const entry = [...mapTabCache.values()][0];
        const where = () => [...entry.container.querySelectorAll('.atlas-zone-label')].map((e: any) => [e.textContent, e.classList.contains('atlas-label-culled'), Math.round(parseFloat(e.style.marginLeft)), Math.round(parseFloat(e.style.marginTop))]);
        refreshLabelDensity(entry);
        const a = where();
        refreshLabelDensity(entry);
        return [a, where()];
      });
      expect(again, what).toEqual(once);
      await canvas(page).screenshot({ path: info.outputPath(`${what.replace(/ /g, '-')}-${width}.png`) });
    }
  });
}

test("a name that leaves a crossing never lands on a Pin's name, also where the Pins' names are always shown", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await page.addInitScript(() => localStorage.setItem('atlas_map_view_defaults', JSON.stringify({ pin_labels: 'always', zone_labels: 'auto' })));
  const ids = await world(page, maps['a road and a path through a wood']);
  await openMap(page, ids);
  const free = { 'The old road': [], 'Goat path': [], 'Old wood': [] };
  await expect.poll(() => names(page)).toEqual(free);
  // A Pin whose name, 30 px under it, falls just where the road's has gone.
  await page.evaluate(async map => {
    const { mapTabCache } = await import('/src/tabs/right/map-tab-cache.ts' as string);
    const m = [...mapTabCache.values()][0].manager.getMap(), o = m.getContainer().getBoundingClientRect();
    const r = [...m.getContainer().querySelectorAll('.atlas-zone-label span')].find((e: any) => e.textContent === 'The old road')!.getBoundingClientRect();
    const at = m.containerPointToLatLng([(r.left + r.right) / 2 - o.left, (r.top + r.bottom) / 2 - o.top - 30]);
    const api = (window as any).__atlasTestApi, store = api.getActiveStore();
    const inn = await store.createElement('location', { name: 'The inn' });
    await store.createPin({ map_id: map, element_id: inn.id, element_type: 'location', x: Math.round(at.lng), y: Math.round(at.lat) });
    api.patchData(await store.listElements());
  }, ids.map);
  await expect(canvas(page).locator('.pin-label-text')).toHaveText('The inn');
  await page.waitForTimeout(300);
  await expect.poll(() => names(page)).toEqual(free);
  expect(await canvas(page).evaluate(box => {
    const seen = [...box.querySelectorAll('.atlas-zone-label:not(.atlas-label-culled) span, .pin-label-text')].map(e => ({ name: e.textContent!, r: e.getBoundingClientRect() }));
    return [seen.length, seen.flatMap((a, i) => seen.slice(i + 1).filter(b => a.r.left < b.r.right && a.r.right > b.r.left && a.r.top < b.r.bottom && a.r.bottom > b.r.top).map(b => `${a.name} on ${b.name}`))];
  })).toEqual([4, []]);
});

for (const tag of ['', ' @firefox']) test(`letters typed at once after the first Ctrl+K stand in the box, and open no Notes${tag}`, async ({ page }) => {
  await world(page, [], true);
  let come = () => {};
  const held = new Promise<void>(r => { come = r; });
  await page.route('**/src/ui/command-palette.ts*', async route => { await held; await route.continue(); });
  await page.locator('body').click({ position: { x: 2, y: 2 } });
  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.type('Edmond n');
  await expect(page.locator('[data-modal]')).toHaveCount(0);
  come();
  const box = page.locator('[data-role="cmdk-input"]');
  await expect(box).toHaveValue('Edmond n');
  await expect(box).toBeFocused();
  await expect(page.locator('.atlas-cmdk-row').first()).toContainText('Edmond n');
  await page.keyboard.type('!');
  await expect(box).toHaveValue('Edmond n!');
  await expect(page.locator('[data-modal]')).toHaveCount(1);
});
