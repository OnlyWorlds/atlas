/**
 * A wood needs no sign: a Location with its own area on the map shows its name alone, in the middle of it, and the name
 * is its Pin: pressed, held, moved, and reached by the keyboard. The villages keep their sign; so does the wood once its
 * area is out of sight. Where the names are off a dot stands for it.
 */
import { test, expect, type Page } from './engine';
import { canvas, openMap, round, settled, world, type Pt } from './wood-world';

const WOOD: Pt[] = round(700, 1250, 330);
interface Isle { w: string; map: string; zones: Record<string, string>; loc: Record<string, string>; pin: Record<string, string> }

/** An island with a wood and two villages, a Pin each, and the map open. `wood`: its own outline; `name`: the Location's. */
async function isle(page: Page, wood = WOOD, name = 'Crow Wood'): Promise<Isle> {
  const ids = await world(page, [
    { name: 'Vossholm', at: round(1000, 1000, 800) },
    { name: 'Crow Wood', at: wood, color: '#3b5740' },
  ], true);
  const more = await page.evaluate(async ({ map, trees, name }) => {
    const api = (window as any).__atlasTestApi, store = api.getActiveStore();
    const loc: Record<string, string> = {}, pin: Record<string, string> = {};
    for (const [key, called, x, y, zone] of [['wood', name, 700, 1250, trees], ['tarn', 'Upper Tarn', 1400, 1350, null], ['netterby', 'Netterby', 1000, 650, null]] as const) {
      const l = await store.createElement('location', { name: called, ...(zone ? { zone } : {}) });
      loc[key] = l.id;
      pin[key] = (await store.createPin({ map_id: map, element_id: l.id, element_type: 'location', x, y })).id;
    }
    api.patchData(await store.listElements());
    return { loc, pin };
  }, { map: ids.map, trees: ids.zones['Crow Wood'], name });
  await openMap(page, ids);
  return { ...ids, ...more };
}
const wood = (page: Page) => canvas(page).locator('.atlas-name-pin');
const signs = (page: Page) => canvas(page).locator('.leaflet-marker-pane img.leaflet-marker-icon').evaluateAll(all => all.map(e => (e as HTMLImageElement).alt).sort());
/** Every name in sight, by its words. */
const names = (page: Page) => canvas(page).evaluate(box => [...box.querySelectorAll('.pin-label-text, .atlas-zone-label span')]
  .filter(e => e.getBoundingClientRect().width > 0 && getComputedStyle(e).visibility === 'visible' && getComputedStyle(e.parentElement!).opacity !== '0').map(e => e.textContent!).sort());
/** A spot of the map, on the page. */
const spot = (page: Page, x: number, y: number) => page.evaluate(async ([x, y]) => {
  const { mapTabCache } = await import('/src/tabs/right/map-tab-cache.ts' as string);
  const m = [...mapTabCache.values()][0].manager.getMap(), r = m.getContainer().getBoundingClientRect(), p = m.latLngToContainerPoint([y, x]);
  return { x: r.x + p.x, y: r.y + p.y };
}, [x, y]);
const middle = async (page: Page, of: string) => { const b = (await wood(page).locator(of).boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
/** How far the middle of its name, or of its dot, is from the Pin's spot. */
const off = async (page: Page, of = '.pin-label-text', x = 700, y = 1250) => { const [a, b] = [await middle(page, of), await spot(page, x, y)]; return Math.hypot(a.x - b.x, a.y - b.y); };
const kept = (page: Page, id: string) => page.evaluate(async id => { const p = await (window as any).__atlasTestApi.getActiveStore().getElement(id); return [p.x, p.y] as [number, number]; }, id);
const set = (page: Page, map: string, more: Record<string, unknown>) => page.evaluate(async ({ map, more }) => {
  (await import('/src/core/map-view-prefs.ts' as string)).setMapOverride(map, more);
  const { mapTabCache } = await import('/src/tabs/right/map-tab-cache.ts' as string);
  (await import('/src/tabs/right/map-tab-pins.ts' as string)).syncPins([...mapTabCache.values()][0]);
}, { map, more });

for (const face of [
  { name: 'a phone', width: 390, height: 780, touch: true, tag: '' },
  { name: 'a desk', width: 1440, height: 900, touch: false, tag: '' },
  { name: 'a desk, the other engines', width: 1440, height: 900, touch: false, tag: ' @firefox' },
]) test.describe(face.name, () => {
  test.use({ viewport: { width: face.width, height: face.height }, hasTouch: face.touch });
  const press = (page: Page, at: { x: number; y: number }) => (face.touch ? page.touchscreen.tap(at.x, at.y) : page.mouse.click(at.x, at.y));
  /** Taken at `from` and put down `by` further: a finger holds it first. */
  const carry = async (page: Page, from: { x: number; y: number }, by: { x: number; y: number }) => {
    if (!face.touch) {
      await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(from.x + by.x, from.y + by.y, { steps: 8 }); await page.mouse.up();
      return;
    }
    const cdp = await page.context().newCDPSession(page);
    const send = (type: string, at: Array<{ x: number; y: number }>) => cdp.send('Input.dispatchTouchEvent' as never, { type, touchPoints: at.map((p, id) => ({ ...p, id })) } as never);
    await send('touchStart', [from]);
    await expect(wood(page)).toHaveClass(/is-lifted/);
    for (let i = 1; i <= 8; i++) { await send('touchMove', [{ x: from.x + by.x * i / 8, y: from.y + by.y * i / 8 }]); await page.waitForTimeout(12); }
    await send('touchEnd', []);
  };

  test(`its name in the wood, and no sign; names off, a dot; the sign again with the area hidden${face.tag}`, async ({ page }, info) => {
    const ids = await isle(page);
    const picture = (what: string) => canvas(page).screenshot({ path: info.outputPath(`${what}-${face.width}.png`) });
    await expect.poll(() => signs(page)).toEqual(['Netterby', 'Upper Tarn']);
    await expect.poll(() => names(page)).toEqual(['Crow Wood', 'Netterby', 'Upper Tarn', 'Vossholm']);
    expect(await off(page)).toBeLessThan(1.5);
    await expect(wood(page)).toHaveAttribute('role', 'button');
    await expect(wood(page)).toHaveAttribute('aria-label', 'Crow Wood');
    await picture('name');

    await set(page, ids.map, { pin_labels: 'never' });
    const dot = wood(page).locator('.atlas-name-pin-dot');
    await expect(dot).toBeVisible();
    expect(await off(page, '.atlas-name-pin-dot')).toBeLessThan(1.5);
    expect(await dot.evaluate(e => [(e as HTMLElement).offsetWidth, getComputedStyle(e).borderRadius, getComputedStyle(e).backgroundColor])).toEqual([10, '50%', 'rgb(0, 131, 0)']);
    await settled(page);
    await picture('names-off');
    await press(page, await middle(page, '.atlas-name-pin-dot'));
    await expect.poll(() => page.url()).toContain(`/element/${ids.loc.wood}`);

    await openMap(page, ids);
    await set(page, ids.map, { pin_labels: 'auto' });
    await page.locator('[data-action="toggle-zones-visibility"]').click();
    await expect.poll(() => signs(page)).toEqual(['Crow Wood', 'Netterby', 'Upper Tarn']);
    await expect(wood(page)).toHaveCount(0);
    await expect.poll(() => names(page)).toEqual(['Crow Wood', 'Netterby', 'Upper Tarn']);
    await settled(page);
    await picture('zones-hidden');
    await page.locator('[data-action="toggle-zones-visibility"]').click();
    await expect.poll(() => signs(page)).toEqual(['Netterby', 'Upper Tarn']);
    await expect.poll(() => off(page)).toBeLessThan(1.5);
  });

  test(`a press on the name opens its page, the keyboard reaches it, and carried it takes the Pin along${face.tag}`, async ({ page }) => {
    const ids = await isle(page);
    const at = await middle(page, '.pin-label-text');
    const box = (await wood(page).boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(face.touch ? 44 : 24);
    // Within the wood: the name is where it was put down, and the Pin with it.
    const unit = await page.evaluate(async () => { const { mapTabCache } = await import('/src/tabs/right/map-tab-cache.ts' as string); return 2 ** [...mapTabCache.values()][0].manager.getMap().getZoom() as number; });
    await carry(page, { x: at.x + 8, y: at.y + 2 }, { x: -14, y: 10 });
    await expect.poll(async () => (await kept(page, ids.pin.wood))[0]).not.toBe(700);
    const [x, y] = await kept(page, ids.pin.wood);
    expect(Math.abs(x - (700 - 14 / unit))).toBeLessThan(3 / unit);
    expect(Math.abs(y - (1250 - 10 / unit))).toBeLessThan(3 / unit);
    await settled(page);
    await expect(wood(page)).not.toHaveClass(/is-lifted/);
    expect(await off(page, '.pin-label-text', x, y)).toBeLessThan(1.5);
    // Just under the letters a finger still finds it.
    const now = await middle(page, '.pin-label-text');
    await press(page, { x: now.x, y: now.y + (face.touch ? 19 : 5) });
    await expect.poll(() => page.url()).toContain(`/element/${ids.loc.wood}`);
    await openMap(page, ids);
    await wood(page).focus();
    await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab');
    await expect(wood(page)).toBeFocused();
    expect(await wood(page).locator('.pin-label-text').evaluate(e => getComputedStyle(e).outlineStyle)).toBe('solid');
    // Out of the wood it marks a spot of its own.
    const from = await middle(page, '.pin-label-text'), out = await spot(page, 700, 750);
    await carry(page, from, { x: out.x - from.x, y: out.y - from.y });
    await expect.poll(() => signs(page)).toEqual(['Crow Wood', 'Netterby', 'Upper Tarn']);
  });

  test(`a small wood has the name right under it, and taken there the Pin comes to the hand; whoever is there stands round it${face.tag}`, async ({ page }, info) => {
    const ids = await isle(page, round(700, 1250, 40), 'The Crow Wood of old');
    await expect.poll(async () => (await middle(page, '.pin-label-text')).y - (await spot(page, 700, 1210)).y).toBeGreaterThan(6);
    expect((await middle(page, '.pin-label-text')).y - (await spot(page, 700, 1210)).y).toBeLessThan(30);
    await page.evaluate(async at => {
      const api = (window as any).__atlasTestApi, store = api.getActiveStore();
      for (const name of ['Ilse', 'Rook']) await store.createElement('character', { name, location: at });
      api.patchData(await store.listElements());
    }, ids.loc.wood);
    const rows = canvas(page).locator('.atlas-standing[data-standing]:visible');
    await expect(rows).toHaveCount(2);
    await settled(page);
    expect(await canvas(page).evaluate(box => {
      const n = box.querySelector('.atlas-name-pin .pin-label-text')!.getBoundingClientRect();
      return [...box.querySelectorAll<HTMLElement>('.atlas-standing')].filter(e => e.offsetWidth > 0).map(e => e.getBoundingClientRect()).filter(r => r.left < n.right && r.right > n.left && r.top < n.bottom && r.bottom > n.top).length;
    })).toBe(0);
    await canvas(page).screenshot({ path: info.outputPath(`small-wood-${face.width}.png`) });
    // The hand lets go over a spot of the map, and there the Pin is.
    const from = await middle(page, '.pin-label-text'), to = await spot(page, 1150, 1000);
    await carry(page, from, { x: to.x - from.x, y: to.y - from.y });
    await expect.poll(() => signs(page)).toEqual(['Netterby', 'The Crow Wood of old', 'Upper Tarn']);
    const [x, y] = await kept(page, ids.pin.wood), landed = await spot(page, x, y);
    expect(Math.hypot(landed.x - to.x, landed.y - to.y)).toBeLessThan(3);
  });

  if (!face.touch) test(`a right-click on the name shows who is there${face.tag}`, async ({ page }) => {
    const ids = await isle(page);
    await page.evaluate(async at => {
      const api = (window as any).__atlasTestApi, store = api.getActiveStore();
      for (const [type, name] of [['object', 'The old axe'], ['character', 'Ilse']]) await store.createElement(type, { name, location: at });
      api.patchData(await store.listElements());
    }, ids.loc.wood);
    await settled(page);
    const at = await middle(page, '.pin-label-text');
    await page.mouse.click(at.x, at.y, { button: 'right' });
    await expect(canvas(page).locator('.atlas-ghost-pin-icon')).toHaveCount(1); // the axe; Ilse stands there already
    await expect(page.locator('[data-modal]')).toHaveCount(0);
  });
});
