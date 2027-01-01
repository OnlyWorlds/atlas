/**
 * A wood needs no sign: a Location with its own area on the map shows its name alone, in the middle of it, and the name
 * is its Pin: pressed, held, moved, and reached by the keyboard. The villages keep their sign; so does the wood once its
 * area is out of sight, and a city on the land drawn round it. Where the names are off a dot stands for it.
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
  const carry = async (page: Page, from: { x: number; y: number }, by: { x: number; y: number }, inHand: () => Promise<void> = async () => {}) => {
    if (!face.touch) {
      await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(from.x + by.x, from.y + by.y, { steps: 8 }); await inHand(); await page.mouse.up();
      return;
    }
    const cdp = await page.context().newCDPSession(page);
    const send = (type: string, at: Array<{ x: number; y: number }>) => cdp.send('Input.dispatchTouchEvent' as never, { type, touchPoints: at.map((p, id) => ({ ...p, id })) } as never);
    await send('touchStart', [from]);
    await expect(wood(page)).toHaveClass(/is-lifted/);
    for (let i = 1; i <= 8; i++) { await send('touchMove', [{ x: from.x + by.x * i / 8, y: from.y + by.y * i / 8 }]); await page.waitForTimeout(12); }
    await inHand();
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
    let seen = at;
    await carry(page, { x: at.x + 8, y: at.y + 2 }, { x: -14, y: 10 }, async () => { seen = await middle(page, '.pin-label-text'); });
    // A finger carries it above its tip, and it is put down where it is seen.
    if (face.touch) expect(at.y + 12 - seen.y).toBeGreaterThan(24);
    else expect(Math.abs(seen.y - at.y - 10)).toBeLessThan(2);
    await expect.poll(async () => (await kept(page, ids.pin.wood))[0]).not.toBe(700);
    const [x, y] = await kept(page, ids.pin.wood);
    expect(Math.abs(x - (700 - 14 / unit))).toBeLessThan(3 / unit);
    expect(Math.abs(y - (1250 - (seen.y - at.y) / unit))).toBeLessThan(3 / unit);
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
    const from = await middle(page, '.pin-label-text'), out = await spot(page, 600, 450);
    await carry(page, from, { x: out.x - from.x, y: out.y - from.y });
    await expect.poll(() => signs(page)).toEqual(['Crow Wood', 'Netterby', 'Upper Tarn']);
  });

  test(`a small wood has the name right under it, and carried it shows where the Pin will stand; whoever is there stands round it${face.tag}`, async ({ page }, info) => {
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
    // Carried, the Pin goes as far as the hand did, above the tip of a finger, and the dot shows where it will stand.
    let shown = { x: 0, y: 0 };
    const from = await middle(page, '.pin-label-text'), was = await spot(page, 700, 1250), by = { x: 100, y: 40 };
    const dot = wood(page).locator('.atlas-name-pin-dot');
    await expect(dot).toBeHidden();
    await carry(page, from, by, async () => {
      await expect(dot).toBeVisible();
      const at = await middle(page, '.atlas-name-pin-dot');
      shown = at;
      expect(Math.abs(at.x - was.x - by.x)).toBeLessThan(2);
      const above = was.y + by.y - at.y;
      if (face.touch) { expect(above).toBeGreaterThan(24); expect(above).toBeLessThan(42); } else expect(Math.abs(above)).toBeLessThan(2);
      expect(await wood(page).evaluate(el => getComputedStyle(el).zIndex)).toBe('100000');
      const ring = await wood(page).evaluate(el => ['.pin-label-text', '.atlas-name-pin-dot'].map(s => getComputedStyle(el.querySelector(s)!).boxShadow.includes('34, 211, 238')));
      expect(ring).toEqual([face.touch, false]);
      await canvas(page).screenshot({ path: info.outputPath(`carried-${face.width}.png`) });
    });
    await expect.poll(() => signs(page)).toEqual(['Netterby', 'The Crow Wood of old', 'Upper Tarn']);
    const [x, y] = await kept(page, ids.pin.wood), landed = await spot(page, x, y);
    expect(Math.hypot(landed.x - shown.x, landed.y - shown.y)).toBeLessThan(3);
  });

  test(`a hand that trembles on a name under its area leaves the Pin in it${face.tag}`, async ({ page }) => {
    const ids = await isle(page, round(700, 1250, 60), 'The Crow Wood of old');
    const from = await middle(page, '.pin-label-text');
    const unit = (await spot(page, 800, 1250)).x - (await spot(page, 700, 1250)).x;
    await carry(page, from, { x: 4, y: 1 });
    await page.waitForTimeout(500);
    const [x, y] = await kept(page, ids.pin.wood);
    expect(Math.hypot(x - 700, y - 1250) * unit / 100).toBeLessThan(6);
    expect(await signs(page)).toEqual(['Netterby', 'Upper Tarn']);
  });

  test(`a name under its area, let go over the trash, is thrown away${face.tag}`, async ({ page }) => {
    // High enough that the spot is well over the trash while the name is on it.
    const ids = await isle(page, [[640, 950], [760, 950], [760, 1550], [640, 1550]], 'The Crow Wood of old');
    const from = await middle(page, '.pin-label-text'), box = (await canvas(page).boundingBox())!;
    expect(from.y - (await spot(page, 700, 1250)).y).toBeGreaterThan(40);
    await carry(page, from, { x: box.x + box.width - 90 - from.x, y: box.y + 36 - from.y }, async () => {
      // The map draws its names anew meanwhile, as a sync has it do: this one stays in the hand.
      const held = await middle(page, '.pin-label-text');
      await page.evaluate(async () => {
        const { mapTabCache } = await import('/src/tabs/right/map-tab-cache.ts' as string);
        (await import('/src/tabs/right/map-label-density.ts' as string)).refreshLabelDensity([...mapTabCache.values()][0]);
      });
      expect(await middle(page, '.pin-label-text')).toEqual(held);
      await expect(page.locator('.atlas-pin-trash-zone')).toHaveAttribute('data-hover', 'true');
    });
    await expect.poll(() => page.evaluate(async id => (await (window as any).__atlasTestApi.getActiveStore().listElements('pin')).some((p: any) => p.id === id), ids.pin.wood)).toBe(false);
  });

  if (face.touch) for (const how of ['the system takes the touch', 'a second finger comes']) test(`a carry cut short, ${how}: the Pin is where it was`, async ({ page }) => {
    const ids = await isle(page, round(700, 1250, 40), 'The Crow Wood of old');
    const from = await middle(page, '.pin-label-text');
    const cdp = await page.context().newCDPSession(page);
    const send = (type: string, p: Array<{ x: number; y: number }>) => cdp.send('Input.dispatchTouchEvent' as never, { type, touchPoints: p.map((q, id) => ({ ...q, id })) } as never);
    await send('touchStart', [from]);
    await expect(wood(page)).toHaveClass(/is-lifted/);
    for (let i = 1; i <= 8; i++) { await send('touchMove', [{ x: from.x + 10 * i, y: from.y + 5 * i }]); await page.waitForTimeout(12); }
    await expect(wood(page)).toHaveClass(/is-carried/);
    const to = { x: from.x + 80, y: from.y + 40 };
    if (how.startsWith('the system')) await send('touchCancel', []);
    else { await send('touchStart', [to, { x: to.x - 100, y: to.y + 120 }]); await send('touchEnd', []); }
    await expect(wood(page)).not.toHaveClass(/is-carried|is-lifted/);
    await expect(page.locator('.atlas-pin-trash-zone')).toHaveAttribute('data-active', 'false');
    await page.waitForTimeout(500);
    expect(await kept(page, ids.pin.wood)).toEqual([700, 1250]);
    expect(await signs(page)).toEqual(['Netterby', 'Upper Tarn']);
  });

  test(`the letters of a name beside it have the press, and the air is its own where there are none${face.tag}`, async ({ page }) => {
    const ids = await isle(page);
    // The mill's name hangs right over the letters in the wood, in the air a finger finds them by.
    const mill = await page.evaluate(async map => {
      const { mapTabCache } = await import('/src/tabs/right/map-tab-cache.ts' as string);
      const unit = 2 ** [...mapTabCache.values()][0].manager.getMap().getZoom();
      const api = (window as any).__atlasTestApi, store = api.getActiveStore();
      const l = await store.createElement('location', { name: 'Rook Mill' });
      const p = await store.createPin({ map_id: map, element_id: l.id, element_type: 'location', x: 700, y: Math.round(1250 + 52 / unit) });
      api.patchData(await store.listElements());
      return { loc: l.id as string, pin: p.id as string };
    }, ids.map);
    await settled(page);
    const at = await middle(page, '.pin-label-text');
    const letters = (await canvas(page).locator('.leaflet-2d-pin-label .pin-label-text', { hasText: 'Rook Mill' }).boundingBox())!;
    const air = (await wood(page).boundingBox())!;
    const over = { x: at.x, y: letters.y + letters.height - 3 };
    if (face.touch) {
      expect(over.y).toBeGreaterThan(air.y);
      // Held there, neither goes along: the finger has the map.
      const were = [await kept(page, mill.pin), await kept(page, ids.pin.wood)];
      const cdp = await page.context().newCDPSession(page);
      const send = (type: string, p: Array<{ x: number; y: number }>) => cdp.send('Input.dispatchTouchEvent' as never, { type, touchPoints: p.map((q, id) => ({ ...q, id })) } as never);
      await send('touchStart', [over]);
      await page.waitForTimeout(450);
      await expect(canvas(page).locator('.is-lifted')).toHaveCount(0);
      await send('touchEnd', []);
      expect([await kept(page, mill.pin), await kept(page, ids.pin.wood)]).toEqual(were);
      await openMap(page, ids);
    }
    const again = await middle(page, '.pin-label-text');
    await press(page, { x: again.x, y: again.y + over.y - at.y });
    await expect.poll(() => page.url()).toContain(`/element/${mill.loc}`);
    await openMap(page, ids);
    const own = await middle(page, '.pin-label-text');
    await press(page, { x: own.x, y: own.y + (face.touch ? 17 : 10) });
    await expect.poll(() => page.url()).toContain(`/element/${ids.loc.wood}`);
  });

  test(`a city keeps its sign on the land drawn round it${face.tag}`, async ({ page }, info) => {
    const ids = await isle(page);
    await page.evaluate(async ({ map }) => {
      const api = (window as any).__atlasTestApi, store = api.getActiveStore();
      const land = await store.createZone({ name: 'Halden', shape: 'polygon', atlas_color: '#b08a3c' });
      for (const [order, x, y] of [[0, 800, 380], [1, 1200, 380], [2, 1290, 640], [3, 1180, 860], [4, 840, 880], [5, 720, 640]]) await store.createMarker({ name: '', map_id: map, zone_id: land.id, x, y, order });
      const l = await store.createElement('location', { name: 'Halden', zone: land.id });
      const inn = (await store.listElements('pin')).find((p: any) => p.x === 1000);
      await store.updatePin(inn.id, { element_id: l.id });
      api.patchData(await store.listElements());
    }, ids);
    await expect.poll(() => signs(page)).toEqual(['Halden', 'Upper Tarn']);
    await expect.poll(() => names(page)).toEqual(['Crow Wood', 'Halden', 'Upper Tarn', 'Vossholm']);
    await settled(page);
    await canvas(page).screenshot({ path: info.outputPath(`city-${face.width}.png`) });
  });

  if (!face.touch) test(`while the wood is shaped its name is only lettering${face.tag}`, async ({ page }) => {
    const ids = await isle(page);
    const at = await middle(page, '.pin-label-text'), were = await kept(page, ids.pin.wood);
    await page.mouse.dblclick(at.x, at.y - 30);
    await expect(page.locator('.atlas-zone-editing')).toHaveCount(1);
    // By its first letters: on its middle lies the handle that moves the whole area.
    const now = await middle(page, '.pin-label-text');
    await carry(page, { x: now.x - 27, y: now.y }, { x: 30, y: 12 });
    await page.waitForTimeout(400);
    expect(await kept(page, ids.pin.wood)).toEqual(were);
    await expect(page.locator('.atlas-zone-editing')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(page.locator('.atlas-zone-editing')).toHaveCount(0);
    expect(await kept(page, ids.pin.wood)).toEqual(were);
    await press(page, await middle(page, '.pin-label-text'));
    await expect.poll(() => page.url()).toContain(`/element/${ids.loc.wood}`);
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
