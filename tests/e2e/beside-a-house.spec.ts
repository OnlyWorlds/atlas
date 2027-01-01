/**
 * Somebody pinned right beside a house is seen beside it with the whole map in view, and on their own spot zoomed in. And a
 * Pin in somebody's hand is put down where it is seen: a finger carries it above its tip, a name with a line to its area.
 */
import { test, expect, type Page } from './engine';
import { canvas, openMap, round, settled, world } from './wood-world';

type XY = { x: number; y: number };
const sign = (page: Page, type: string) => canvas(page).locator(`img.leaflet-marker-icon[alt^="The ${type}"]`);
async function boxOf(page: Page, type: string): Promise<{ x: number; y: number; w: number; foot: number }> {
  const b = (await sign(page, type).first().boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2, w: b.width, foot: b.y + b.height };
}
const pins = (page: Page) => page.evaluate(async () => (await (window as any).__atlasTestApi.getActiveStore().listElements('pin'))
  .map((p: any) => ({ type: p.element_type as string, x: p.x as number, y: p.y as number })));
/** A point of the window as a spot on the map. */
const spotAt = (page: Page, at: XY) => page.evaluate(async ({ x, y }) => {
  const { mapTabCache } = await import('/src/tabs/right/map-tab-cache.ts' as string);
  const entry = [...mapTabCache.values()][0], r = entry.container.getBoundingClientRect();
  const ll = entry.manager.getMap().containerPointToLatLng([x - r.left, y - r.top]);
  return { x: ll.lng as number, y: ll.lat as number };
}, at);
/** On a phone a press that opens a page puts the map away. */
const showMap = async (page: Page) => {
  await page.waitForTimeout(150);
  if (page.viewportSize()!.width < 820) await page.evaluate(async () => { (await import('/src/layout/narrow-layout.ts' as string)).openDrawer('right'); });
  await settled(page);
};
/** How much of a map's unit one pixel is. */
const unit = async (page: Page) => (await spotAt(page, { x: 101, y: 100 })).x - (await spotAt(page, { x: 100, y: 100 })).x;
const near = (a: XY, b: XY, by: number) => Math.hypot(a.x - b.x, a.y - b.y) <= by;

/** A harbour with somebody right beside it, and three houses elsewhere. */
async function harbour(page: Page, beside: [number, number] = [1036, 1012]) {
  const w = await world(page, [], false, [[1000, 1000, 'location'], [beside[0], beside[1], 'character'], [300, 1600, 'object'], [1700, 600, 'event'], [500, 400, 'institution']]);
  await openMap(page, w);
  await settled(page);
  return w;
}

for (const face of [
  { name: 'a phone', width: 390, height: 780, touch: true, tag: '' },
  { name: 'a desk', width: 1280, height: 800, touch: false, tag: ' @firefox' },
]) test.describe(face.name, () => {
  test.use({ viewport: { width: face.width, height: face.height }, hasTouch: face.touch });
  const press = (page: Page, at: XY) => (face.touch ? page.touchscreen.tap(at.x, at.y) : page.mouse.click(at.x, at.y));

  test(`both are in sight and each opens its own page; zoomed in, each is on its spot${face.tag}`, async ({ page }, info) => {
    await harbour(page);
    const were = await pins(page);
    // As small as the whole map is on a phone, at a desk too.
    await page.evaluate(async () => {
      const { mapTabCache } = await import('/src/tabs/right/map-tab-cache.ts' as string);
      const map = [...mapTabCache.values()][0].manager.getMap();
      map.setMinZoom(-4); map.setView([1000, 1000], -2.5, { animate: false });
    });
    await settled(page);
    await canvas(page).screenshot({ path: info.outputPath(`beside-${face.width}.png`) });
    const house = await boxOf(page, 'location'), ferre = await boxOf(page, 'character');
    expect(house.w).toBeGreaterThan(20);
    expect(near(await spotAt(page, house), { x: 1000, y: 1000 }, 1.5 * await unit(page)), 'the house is on its spot').toBe(true);
    expect(Math.hypot(ferre.x - house.x, ferre.y - house.y)).toBeGreaterThanOrEqual(house.w);
    expect(ferre.x - house.x, 'on the side they stand on').toBeGreaterThan(Math.abs(ferre.y - house.y));
    // Its name goes along: none of it lies on a sign.
    const name = await canvas(page).locator('.leaflet-2d-pin-label:not(.atlas-label-culled) .pin-label-text', { hasText: 'The character' }).boundingBox();
    if (name) expect(Math.abs(name.x + name.width / 2 - ferre.x) < name.width / 2 + ferre.w, 'its name by its own sign').toBe(true);

    for (const type of ['location', 'character']) {
      await press(page, await boxOf(page, type));
      await expect.poll(() => page.evaluate(() => {
        const id = location.hash.match(/element\/([^/?]+)/)?.[1];
        return (window as any).__atlasTestApi.getState().data.elements.find((e: any) => e.id === id)?.type;
      })).toBe(type);
      await showMap(page);
    }

    await page.evaluate(async () => {
      const { mapTabCache } = await import('/src/tabs/right/map-tab-cache.ts' as string);
      [...mapTabCache.values()][0].manager.getMap().setView([1000, 1000], 0.5, { animate: false });
    });
    await settled(page);
    expect(near(await spotAt(page, await boxOf(page, 'character')), { x: 1036, y: 1012 }, 1.5)).toBe(true);
    expect(near(await spotAt(page, await boxOf(page, 'location')), { x: 1000, y: 1000 }, 1.5)).toBe(true);
    expect(await pins(page)).toEqual(were);
  });

  test(`carried, each is put down where it is seen, somebody a step aside too${face.tag}`, async ({ page }, info) => {
    await harbour(page);
    for (const type of ['character', 'location']) {
      await settled(page);
      const from = await boxOf(page, type), by = { x: 60, y: -70 }, to = { x: from.x + by.x, y: from.y + by.y };
      let seen: XY;
      /** Its name is by it in the hand too, clear of a finger, and a line goes back to where it came from. */
      const along = async (finger: number | null): Promise<void> => {
        const name = (await canvas(page).locator('.leaflet-2d-pin-label.is-carried .pin-label-text').boundingBox())!, at = await boxOf(page, type);
        expect(Math.hypot(name.x + name.width / 2 - at.x, name.y + name.height / 2 - at.y)).toBeLessThan(name.width / 2 + 2 * at.w);
        if (finger !== null) expect(finger - name.y - name.height).toBeGreaterThanOrEqual(22);
        const line = (await canvas(page).locator('.atlas-carry-line').boundingBox())!;
        expect(Math.hypot(line.width, line.height)).toBeGreaterThan(70);
      };
      if (face.touch) {
        const cdp = await page.context().newCDPSession(page);
        const send = (kind: string, at: XY[]) => cdp.send('Input.dispatchTouchEvent' as never, { type: kind, touchPoints: at.map((p, id) => ({ ...p, id })) } as never);
        await send('touchStart', [from]);
        await expect(sign(page, type)).toHaveClass(/is-lifted/);
        await settled(page);
        const up = await boxOf(page, type);
        expect(from.y - up.foot, 'its foot is clear of the fingertip').toBeGreaterThanOrEqual(22);
        for (let i = 1; i <= 8; i++) { await send('touchMove', [{ x: from.x + by.x * i / 8, y: from.y + by.y * i / 8 }]); await page.waitForTimeout(12); }
        seen = await boxOf(page, type);
        expect(near(seen, { x: up.x + by.x, y: up.y + by.y }, 2), 'as far as the finger went, and no leap as it set out').toBe(true);
        await along(to.y);
        await page.screenshot({ path: info.outputPath(`carried-${type}-${face.width}.png`) });
        await send('touchEnd', []);
      } else {
        await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(to.x, to.y, { steps: 6 });
        seen = await boxOf(page, type);
        expect(near(seen, to, 2), 'with the mouse it stays under the hand').toBe(true);
        await along(null);
        await page.mouse.up();
      }
      await expect(canvas(page).locator('.atlas-carry-line')).toHaveCount(0);
      const spot = await spotAt(page, seen), px = await unit(page);
      await expect.poll(async () => near((await pins(page)).find((p: { type: string }) => p.type === type)!, spot, 1.5 * px + 1)).toBe(true);
      await settled(page);
      expect(near(await boxOf(page, type), seen, 2), 'and there it stays').toBe(true);
    }
  });
});

test.describe('a finger', () => {
  test.use({ viewport: { width: 390, height: 780 }, hasTouch: true });
  type Send = (kind: string, at: XY[]) => Promise<unknown>;
  const finger = async (page: Page): Promise<Send> => {
    const cdp = await page.context().newCDPSession(page);
    return (kind, at) => cdp.send('Input.dispatchTouchEvent' as never, { type: kind, touchPoints: at.map((p, id) => ({ ...p, id })) } as never);
  };

  test('held and let go, or cut short, nothing is written and each is back a step aside', async ({ page }) => {
    await harbour(page);
    const send = await finger(page), were = await pins(page), at = await boxOf(page, 'character');
    await send('touchStart', [at]);
    await expect(sign(page, 'character')).toHaveClass(/is-lifted/);
    await send('touchEnd', []);
    await showMap(page); // let go where it stands, it is a press, which opens the page
    expect(near(await boxOf(page, 'character'), at, 1)).toBe(true);
    await send('touchStart', [at]);
    await expect(sign(page, 'character')).toHaveClass(/is-lifted/);
    for (let i = 1; i <= 5; i++) await send('touchMove', [{ x: at.x + 10 * i, y: at.y }]);
    await send('touchCancel', []);
    await settled(page);
    expect(near(await boxOf(page, 'character'), at, 1)).toBe(true);
    expect(await pins(page)).toEqual(were);
  });

  test('a hand that only trembled has carried nobody, in an engine that says every pixel too', async ({ page }) => {
    await harbour(page);
    const were = await pins(page);
    for (const type of ['institution', 'character']) {
      const at = await boxOf(page, type);
      // Chromium keeps so small a move to itself; Safari and Firefox hand it on.
      await sign(page, type).evaluate(async (el, { x, y }) => {
        const fire = (kind: string, x: number, y: number, down: boolean) => {
          const t = new Touch({ identifier: 1, target: el, clientX: x, clientY: y });
          el.dispatchEvent(new TouchEvent(kind, { bubbles: true, cancelable: true, touches: down ? [t] : [], targetTouches: down ? [t] : [], changedTouches: [t] }));
        };
        fire('touchstart', x, y, true); await new Promise(r => setTimeout(r, 600));
        fire('touchmove', x + 2, y + 2, true); await new Promise(r => setTimeout(r, 60));
        fire('touchend', x + 2, y + 2, false);
      }, at);
      await settled(page);
      expect(near(await boxOf(page, type), at, 1), type).toBe(true);
      await expect(canvas(page).locator('.is-carried, .is-lifted, .atlas-carry-line')).toHaveCount(0);
    }
    expect(await pins(page)).toEqual(were);
  });

  test('put down, it stays where it was seen while that is still being written; hidden while held, nothing of the hold is left', async ({ page }) => {
    await harbour(page);
    const send = await finger(page), home = await boxOf(page, 'character');
    await send('touchStart', [home]);
    await expect(sign(page, 'character')).toHaveClass(/is-lifted/);
    await page.evaluate(async () => {
      const { manager } = [...(await import('/src/tabs/right/map-tab-cache.ts' as string)).mapTabCache.values()][0];
      const all = manager.getAllPins(), hidden = all.find((p: any) => /character/.test(p.data.name));
      manager.setPinVisibility(all.filter((p: any) => p !== hidden).map((p: any) => p.id));
      manager.setPinVisibility(all.map((p: any) => p.id));
    });
    await send('touchEnd', []);
    await showMap(page);
    expect(near(await boxOf(page, 'character'), home, 1)).toBe(true);

    await page.evaluate(() => {
      const store = (window as any).__atlasTestApi.getActiveStore(), write = store.updatePin.bind(store);
      store.updatePin = async (...a: unknown[]) => { await new Promise(r => setTimeout(r, 500)); return write(...a); };
    });
    await send('touchStart', [home]);
    await expect(sign(page, 'character')).toHaveClass(/is-lifted/);
    for (let i = 1; i <= 6; i++) { await send('touchMove', [{ x: home.x + 15 * i, y: home.y - 12 * i }]); await page.waitForTimeout(12); }
    const seen = await boxOf(page, 'character');
    await send('touchEnd', []);
    for (let i = 0; i < 8; i++) { expect(near(await boxOf(page, 'character'), seen, 2), `${i * 50} ms on`).toBe(true); await page.waitForTimeout(50); }
  });

  test('the last of the map is reached too, where a finger has no room under it', async ({ page }) => {
    await harbour(page);
    await page.evaluate(async () => {
      const { mapTabCache } = await import('/src/tabs/right/map-tab-cache.ts' as string);
      [...mapTabCache.values()][0].manager.getMap().setView([300, 500], -0.5, { animate: false });
    });
    await settled(page);
    const send = await finger(page), at = await boxOf(page, 'institution');
    const foot = (await canvas(page).boundingBox())!, end = Math.min(foot.y + foot.height, 780) - 2;
    await send('touchStart', [at]);
    await expect(sign(page, 'institution')).toHaveClass(/is-lifted/);
    for (let i = 1; i <= 10; i++) { await send('touchMove', [{ x: at.x, y: at.y + (end - at.y) * i / 10 }]); await page.waitForTimeout(12); }
    expect(Math.abs((await boxOf(page, 'institution')).y - end)).toBeLessThan(6);
    await send('touchEnd', []);
  });

  test('a name carried away from its area has a dashed line back to it, and none in it', async ({ page }, info) => {
    const ids = await world(page, [{ name: 'Crow Wood', at: round(900, 1250, 330), color: '#3b5740' }], true);
    await page.evaluate(async ({ map, zone }) => {
      const api = (window as any).__atlasTestApi, store = api.getActiveStore();
      const wood = await store.createElement('location', { name: 'Crow Wood', zone });
      await store.createPin({ map_id: map, element_id: wood.id, element_type: 'location', x: 900, y: 1250 });
      api.patchData(await store.listElements());
    }, { map: ids.map, zone: ids.zones['Crow Wood'] });
    await openMap(page, ids);
    const name = canvas(page).locator('.atlas-name-pin'), line = canvas(page).locator('.atlas-carry-line');
    const b = (await name.locator('.pin-label-text').boundingBox())!, at = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    const send = await finger(page);
    await expect(line).toHaveCount(0);
    await send('touchStart', [at]);
    await expect(name).toHaveClass(/is-lifted/);
    for (let i = 1; i <= 8; i++) { await send('touchMove', [{ x: at.x + 8 * i, y: at.y + 24 * i }]); await page.waitForTimeout(12); }
    await expect(line).toBeVisible();
    await canvas(page).screenshot({ path: info.outputPath('line-390.png') });
    // From the spot to the edge of the wood, and not into it.
    const ends = await page.evaluate(async () => {
      const { mapTabCache } = await import('/src/tabs/right/map-tab-cache.ts' as string);
      const { nearestOnRing } = await import('/src/visualization/leaflet-2d/ZoneGeometry.ts' as string);
      const entry = [...mapTabCache.values()][0], pin = entry.manager.getAllPins()[0];
      const spot = entry.manager.spotInHand(pin.id), to = nearestOnRing(spot, entry.zoneOverlay.getOutline(pin.byName.zone));
      const r = document.querySelector('.atlas-carry-line')!.getBoundingClientRect(), o = entry.container.getBoundingClientRect();
      return { x0: Math.min(spot.x, to.x) - (r.left - o.left), y0: Math.min(spot.y, to.y) - (r.top - o.top), x1: Math.max(spot.x, to.x) - (r.right - o.left), y1: Math.max(spot.y, to.y) - (r.bottom - o.top) };
    });
    for (const [side, off] of Object.entries(ends)) expect(Math.abs(off), side).toBeLessThan(3);
    for (let i = 7; i >= 0; i--) { await send('touchMove', [{ x: at.x + 8 * i, y: at.y + 24 * i }]); await page.waitForTimeout(12); }
    await expect(line).toHaveCount(0);
    await send('touchEnd', []);
  });
});

for (const tag of ['', ' @firefox']) test.describe(`a mouse${tag}`, () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test(`a click that slips on somebody a step aside opens their page and moves nobody${tag}`, async ({ page }) => {
    await harbour(page);
    const were = await pins(page), at = await boxOf(page, 'character');
    expect(near(await spotAt(page, at), { x: 1036, y: 1012 }, 2 * await unit(page)), 'they stand a step aside').toBe(false);
    await page.mouse.move(at.x, at.y); await page.mouse.down(); await page.mouse.move(at.x + 3, at.y + 2); await page.mouse.up();
    await expect.poll(() => page.url()).toContain('/element/');
    await settled(page);
    expect(await pins(page)).toEqual(were);
  });

  test(`somebody a step aside carried off and set back where they were drawn is back on their own spot${tag}`, async ({ page }) => {
    await harbour(page);
    const were = await pins(page), at = await boxOf(page, 'character');
    await page.mouse.move(at.x, at.y); await page.mouse.down(); await page.mouse.move(at.x + 90, at.y - 60, { steps: 5 }); await page.mouse.move(at.x + 2, at.y + 1, { steps: 5 }); await page.mouse.up();
    await settled(page);
    expect(await pins(page)).toEqual(were);
    expect(near(await boxOf(page, 'character'), at, 1)).toBe(true);
  });

  for (const [part, spot] of [['corner', [1200, 1200]], ['middle', [1000, 1000]]] as const) test(`the ${part} of an area is its own while it is shaped, whoever stands on it${tag}`, async ({ page }) => {
    const ids = await world(page, [{ name: 'Crow Wood', at: [[800, 800], [1200, 800], [1200, 1200], [800, 1200]], color: '#3b5740' }], false, [[1200, 1200, 'character'], [1000, 1000, 'creature']]);
    await openMap(page, ids);
    await page.evaluate(async z => {
      const { enterEditMode } = await import('/src/tabs/right/zone-edit-mode.ts' as string);
      const { toastManager } = await import('/src/ui/toast-manager.ts' as string);
      enterEditMode(z, [...(await import('/src/tabs/right/map-tab-cache.ts' as string)).mapTabCache.values()][0].mapId, toastManager);
    }, ids.zones['Crow Wood']);
    await settled(page);
    const were = await pins(page);
    const corners = () => page.evaluate(async () => (await (window as any).__atlasTestApi.getActiveStore().listElements('marker')).map((m: any) => `${m.x},${m.y}`).sort().join(' '));
    const before = await corners();
    const at = await page.evaluate(async ([x, y]) => {
      const e = [...(await import('/src/tabs/right/map-tab-cache.ts' as string)).mapTabCache.values()][0], r = e.container.getBoundingClientRect(), p = e.manager.getMap().latLngToContainerPoint([y, x]);
      return { x: p.x + r.left, y: p.y + r.top };
    }, [...spot]);
    await page.mouse.move(at.x, at.y); await page.mouse.down(); await page.mouse.move(at.x - 30, at.y + 20, { steps: 5 }); await page.mouse.up();
    await expect.poll(corners).not.toBe(before);
    expect(await pins(page)).toEqual(were);
  });
});
