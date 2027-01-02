/**
 * "Where is it all?" (1.158.0): a world with its first three, asked for its map. The whole way, on a phone by a real
 * finger and at a desk by a mouse: the question, a shore drawn in one stroke, its name asked on the map, the bar after
 * it, the Location put on it by the next press, who is there standing beside it, and what the island is. And what may come between: a
 * turned phone, the keyboard, a second finger, a finger that rests, a file that is no picture.
 */
import { test, expect, type Locator, type Page } from './engine';

type At = [x: number, y: number];
interface World { w: string; story: string; mara: string; inn: string }

/** A new browser world on its Home, holding a story, Mara, and The inn, where she is now. */
async function firstThree(page: Page): Promise<World> {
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
  const where = dialog.locator('input[name="where"][value="browser"]');
  await page.locator('input[name="world-name"]').waitFor();
  if (await where.count()) await where.check();
  await page.fill('input[name="world-name"]', 'Grey Shoal');
  await dialog.locator('[data-action="pick"]').click();
  await page.waitForFunction(() => { const s = (window as any).__atlasTestApi.getState(); return !!s.active?.worldId && !s.data.loading; });
  const world = await page.evaluate(async () => {
    const api = (window as any).__atlasTestApi, store = api.getActiveStore();
    const inn = await store.createElement('location', { name: 'The inn' });
    const mara = await store.createElement('character', { name: 'Mara', location: inn.id });
    const story = await store.createElement('narrative', { name: 'The salt winter', protagonist: mara.id, locations: [inn.id], supertype: 'Book' });
    const x_strand = { narrative: story.id, character: mara.id, location: inn.id };
    await store.writeWorldMeta({ x_strand });
    const { getState, patchActiveMeta } = await import('/src/core/state.ts' as string);
    const w = getState().active.worldId as string;
    patchActiveMeta(w, { x_strand });
    api.patchData(await store.listElements());
    return { w, story: story.id as string, mara: mara.id as string, inn: inn.id as string };
  });
  // Opened as somebody opens it who comes back: another room, then Home.
  await go(page, `#/w/${world.w}/settings`);
  await expect(page.locator('.atlas-world-home')).toHaveCount(0);
  await go(page, `#/w/${world.w}`);
  await expect(question(page)).toBeVisible();
  return world;
}
const go = (page: Page, hash: string) => page.evaluate(h => { window.location.hash = h; }, hash);
const question = (page: Page) => page.locator('[data-role="map-question"]');
const strip = (page: Page) => page.locator('[data-zone-draft-overlay]');
const field = (page: Page) => page.locator('[data-role="zone-draft-name"]');
const bar = (page: Page) => page.locator('[data-role="map-bar"]');
const says = (page: Page) => bar(page).locator('.atlas-map-bar-says');
const canvas = (page: Page) => page.locator('.atlas-map-canvas-container');
const held = (page: Page, type: string): Promise<any[]> => page.evaluate(async t => (await (window as any).__atlasTestApi.getActiveStore().listElements(t)) as any[], type);
const points = (page: Page): Promise<number> => page.evaluate(async () => (await import('/src/tabs/right/zone-drawing.ts' as string)).getActiveDraft()?.markerCount ?? -1);
const view = (page: Page) => page.evaluate(async () => {
  const { mapTabCache } = await import('/src/tabs/right/map-tab-cache.ts' as string);
  const m = [...mapTabCache.values()][0].manager.getMap(); const c = m.getCenter();
  return [Math.round(c.lat), Math.round(c.lng), Math.round(m.getZoom() * 100)] as number[];
});

/** A press held 90 ms and a drag, by whatever this test's hand is. */
interface Hand { press(at: Locator | At): Promise<void>; drag(at: At[]): Promise<void> }
async function finger(page: Page): Promise<Hand & { send(type: string, at: At[]): Promise<void> }> {
  const cdp = await page.context().newCDPSession(page);
  const send = async (type: string, at: At[]): Promise<void> => {
    await cdp.send('Input.dispatchTouchEvent' as never, { type, touchPoints: at.map(([x, y], id) => ({ x, y, id })) } as never);
  };
  return {
    send,
    press: async at => {
      const [x, y] = await middle(at);
      await send('touchStart', [[x, y]]); await page.waitForTimeout(90); await send('touchEnd', []);
    },
    drag: async at => {
      await send('touchStart', [at[0]]);
      for (const p of at.slice(1)) { await send('touchMove', [p]); await page.waitForTimeout(8); }
      await send('touchEnd', []);
    },
  };
}
function mouse(page: Page): Hand {
  return {
    press: async at => { const [x, y] = await middle(at); await page.mouse.move(x, y); await page.mouse.down(); await page.waitForTimeout(90); await page.mouse.up(); },
    drag: async at => { await page.mouse.move(...at[0]); await page.mouse.down(); for (const p of at.slice(1)) await page.mouse.move(...p); await page.mouse.up(); },
  };
}
async function middle(at: Locator | At): Promise<At> {
  if (Array.isArray(at)) return at;
  await at.scrollIntoViewIfNeeded();
  const b = (await at.boundingBox())!;
  return [b.x + b.width / 2, b.y + b.height / 2];
}
/** A ragged island of forty moves round the middle of the map. */
async function island(page: Page, size = 0.3): Promise<At[]> {
  const b = (await canvas(page).boundingBox())!;
  const [cx, cy, rx, ry] = [b.x + b.width / 2, b.y + b.height * 0.55, b.width * size, b.height * size];
  return Array.from({ length: 41 }, (_, i) => {
    const t = (i / 40) * Math.PI * 1.95, k = 1 + 0.12 * Math.sin(5 * t);
    return [Math.round(cx + rx * k * Math.cos(t)), Math.round(cy + ry * k * Math.sin(t))];
  });
}
const squares = (page: Page) => page.locator('[data-role="home-grow-picture"] [data-grid-id] .atlas-home-grid-name');
/** Home, seen, on its Picture tab. */
async function toPicture(page: Page, hand: Hand): Promise<void> {
  await expect(page.locator('.atlas-world-home')).toBeVisible();
  await settled(page);
  await hand.press(page.locator('[role="tab"]', { hasText: 'Picture' }));
  await expect(page.locator('[data-role="home-grow-picture"]')).toBeVisible();
}
/** Until nothing slides any more: a press is measured where the drawer stops. */
const settled = (page: Page) => page.waitForTimeout(350);

const SIZES = [
  { name: 'a phone, a finger', width: 390, height: 844, touch: true, tag: '' },
  { name: 'a desk, a mouse', width: 1440, height: 900, touch: false, tag: '' },
  { name: 'a desk, a mouse, the other engines', width: 1440, height: 900, touch: false, tag: ' @firefox' },
] as const;

for (const size of SIZES) test.describe(size.name, () => {
  test.use({ viewport: { width: size.width, height: size.height }, hasTouch: size.touch });

  test(`from the question to the inn on the island${size.tag}`, async ({ page }) => {
    test.setTimeout(90_000);
    const { w, inn, mara } = await firstThree(page);
    const hand = size.touch ? await finger(page) : mouse(page);
    await expect(question(page).locator('.atlas-home-doors-title')).toHaveText('Where is it all?');
    // The question holds the two ways, so the Location's box leaves them out.
    await expect(page.locator('[data-slot="location"] [data-line-link]')).toHaveCount(0);

    await hand.press(question(page).locator('[data-act="draw"]'));
    await expect(strip(page)).toBeVisible();
    await settled(page);
    if (size.touch) await expect(strip(page).locator('[data-part="lead"]')).toHaveText('Draw with your finger');
    await expect(strip(page).locator('[data-part="count"]')).toBeHidden();
    // The empty map says itself what the hand does, and takes no press.
    const invite = page.locator('[data-role="draw-invite"]');
    await expect(invite.locator('[data-part="what"]')).toHaveText('Draw a shore here');
    await expect(invite.locator('[data-part="how"]')).toHaveText(size.touch ? 'Put your finger down anywhere and move it.' : 'Hold the mouse button anywhere and move.');
    await expect(strip(page).locator('kbd').first()).toBeVisible({ visible: !size.touch });
    const [map] = await held(page, 'map');
    expect([map.name, map.width < map.height, Math.min(map.width, map.height), Math.max(map.width, map.height) <= 4000]).toEqual(['Grey Shoal', true, 2000, true]);

    // All of it in view, and as large as its pane takes.
    const [pane, scale] = [(await canvas(page).boundingBox())!, Math.pow(2, (await view(page))[2] / 100)];
    expect(Math.max((map.width * scale) / pane.width, (map.height * scale) / pane.height)).toBeGreaterThan(0.95);

    const shore = await island(page);
    await hand.drag(shore);
    await expect(field(page)).toBeVisible();
    await expect(invite).toHaveCount(0);
    // A keyboard at hand, the caret is in the name; under a finger nothing brings one up.
    if (size.touch) await expect(field(page)).not.toBeFocused(); else await expect(field(page)).toBeFocused();
    await expect(page.getByRole('textbox', { name: 'What is this?', exact: true })).toHaveAttribute('placeholder', 'an island, a wood, a kingdom');
    // All of it is read in the empty field.
    expect(await field(page).evaluate((e: HTMLInputElement) => {
      const s = getComputedStyle(e), x = document.createElement('canvas').getContext('2d')!;
      x.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
      return x.measureText(e.placeholder).width <= e.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
    })).toBe(true);
    expect(await points(page)).toBeGreaterThan(8);
    await expect(page.locator('.atlas-zone-draft-marker')).toHaveCount(0);
    expect(await held(page, 'zone')).toEqual([]);

    // Turned in the middle: the shape stays, and the typed name.
    await hand.press(field(page));
    // It is lit while it has the caret.
    const edge = () => field(page).evaluate(e => { const s = getComputedStyle(e); const probe = document.createElement('i'); probe.style.color = 'var(--atlas-cyan)'; e.after(probe); const cyan = getComputedStyle(probe).color; probe.remove(); return s.borderTopColor === cyan; });
    await expect.poll(edge).toBe(true);
    await field(page).pressSequentially('Skerrow');
    const n = await points(page);
    await page.setViewportSize({ width: size.height, height: size.width });
    await settled(page);
    expect([await points(page), await field(page).inputValue()]).toEqual([n, 'Skerrow']);
    await page.setViewportSize({ width: size.width, height: size.height });
    await settled(page);

    await hand.press(strip(page).locator('[data-action="keep"]'));
    await expect(says(page)).toHaveText('Skerrow is on the map.');
    await expect(strip(page)).toHaveCount(0);
    expect((await held(page, 'zone')).map(z => [z.name, z.shape])).toEqual([['Skerrow', 'polygon']]);
    expect((await held(page, 'marker')).length).toBe(n);
    // The map is what is on screen still: no page opened over it.
    expect(await page.evaluate(() => window.location.hash)).toBe(`#/w/${w}/map/${map.id}`);

    await hand.press(bar(page).locator('[data-act="put"]'));
    await expect(bar(page)).toHaveCount(0);
    await expect(page.locator('.atlas-map-placement-hint-text')).toHaveText(size.touch ? 'Tap where The inn is' : 'Click the map to place The inn');
    const b = (await canvas(page).boundingBox())!;
    await hand.press([b.x + b.width / 2, b.y + b.height * 0.55]);
    await expect(says(page)).toHaveText('The inn is on the map. What is Skerrow?');
    await expect(page.locator('.ow-toast', { hasText: 'Pin placed' })).toHaveCount(0);
    expect((await held(page, 'pin')).map(p => [p.element_id, p.map_id])).toEqual([[inn, map.id]]);
    await expect(page.locator(`[data-standing="${mara}"]`)).toBeVisible();

    // The island is somewhere one can go, and the inn is in it.
    expect(await held(page, 'location')).toHaveLength(1);
    await hand.press(bar(page).locator('[data-act="somewhere"]'));
    await expect(says(page)).toHaveText('The inn is in Skerrow now. Skerrow is a Location.');
    const [zone] = await held(page, 'zone');
    const [there, isle] = (await held(page, 'location')).sort((a, b) => Number(b.id === inn) - Number(a.id === inn));
    expect([isle.name, isle.zone, there.parent_location]).toEqual(['Skerrow', zone.id, isle.id]);

    // A finger that put the Pin down leaves no preview over the map. A press on the shore opens the island, not the Zone.
    // (A phone sends a mouseover after a tap, to whatever lies there by then.)
    if (size.touch) {
      for (const pin of await canvas(page).locator('.leaflet-marker-pane .leaflet-marker-icon').all()) await pin.dispatchEvent('mouseover', { bubbles: true, clientX: 200, clientY: 460 });
      await expect(page.locator('.atlas-pin-tooltip')).toBeHidden();
    }
    await hand.press(bar(page).locator('[data-act="close"]'));
    const mid = [0, 1].map(n => shore.reduce((s, q) => s + q[n], 0) / shore.length);
    await hand.press([0, 1].map(n => Math.round(mid[n] + (shore[0][n] - mid[n]) * 0.75)) as At);
    await expect.poll(() => page.evaluate(() => window.location.hash)).toContain(isle.id);
    await page.goBack();

    // Back leads Home, which asks no more. On its Picture the island stands joined to the inn, and its shore is no second square.
    await page.goBack();
    await expect(question(page)).toHaveCount(0);
    await toPicture(page, hand);
    await expect(squares(page)).toHaveText(['The salt winter', 'The inn', 'Mara', 'Skerrow']);
    await expect(page.locator(`.atlas-home-grid-link[data-ends="${[inn, isle.id].join(' ')}"], .atlas-home-grid-link[data-ends="${[isle.id, inn].join(' ')}"]`)).toHaveCount(1);
    await expect(page.locator('[data-role="grow-only-on-map"]')).toHaveCount(0);
  });

  test(`an area drawn round the inn: asked with two answers, Only an area is remembered, and the Picture counts it${size.tag}`, async ({ page }) => {
    test.setTimeout(90_000);
    const { w, inn } = await firstThree(page);
    const hand = size.touch ? await finger(page) : mouse(page);
    await page.evaluate(async ({ w, inn }) => {
      const api = (window as any).__atlasTestApi, store = api.getActiveStore();
      const map = await store.createElement('map', { name: 'Grey Shoal', width: 2000, height: 2000 });
      await store.createPin({ map_id: map.id, element_id: inn, element_type: 'location', x: 1000, y: 900 });
      await store.createElement('object', { name: 'The bell' }); // one thing beside the strand, so Home has its two tabs
      api.patchData(await store.listElements());
      const { navigateWithMap } = await import('/src/tabs/right/map-open.ts' as string);
      navigateWithMap(`#/w/${w}/map/${map.id}`);
    }, { w, inn });
    const drawRound = async (name: string) => {
      await hand.press(page.locator('[data-action="draw-polygon"]'));
      await expect(strip(page)).toBeVisible();
      await settled(page);
      if (!size.touch) await strip(page).locator('[data-action="trace"]').click();
      await hand.drag(await island(page));
      await expect(field(page)).toBeVisible();
      await hand.press(field(page));
      await field(page).pressSequentially(name);
      await page.keyboard.press('Enter');
    };
    await expect(canvas(page)).toBeVisible();
    await settled(page);
    await drawRound('The law');
    await expect(says(page)).toHaveText('The law is on the map. What is The law?');
    const answers = bar(page).locator('.atlas-map-bar-acts > button');
    await expect(answers).toHaveText(['Somewhere one can go. The inn is in it', 'Only an area on the map']);
    // Kept by Enter, the focus goes to the first answer; the words are said once.
    await expect(answers.first()).toBeFocused();
    expect(await page.locator('[data-role="said-quietly"]').count()).toBeLessThanOrEqual(1);
    const pane = (await canvas(page).boundingBox())!;
    const [first, second] = [(await answers.nth(0).boundingBox())!, (await answers.nth(1).boundingBox())!];
    for (const b of [first, second, (await bar(page).boundingBox())!]) { expect(b.x).toBeGreaterThanOrEqual(pane.x); expect(b.x + b.width).toBeLessThanOrEqual(pane.x + pane.width); }
    if (size.touch) { expect(second.y).toBeGreaterThanOrEqual(first.y + first.height); expect(Math.min(first.height, second.height)).toBeGreaterThanOrEqual(44); }
    await hand.press(answers.nth(1));
    await expect(says(page)).toHaveText('The law is on the map.');
    await expect(bar(page).locator('[data-act="draw"]')).toBeVisible();
    expect(await held(page, 'location')).toHaveLength(1);

    await go(page, `#/w/${w}`);
    await toPicture(page, hand);
    await expect(page.locator('[data-role="grow-only-on-map"]')).toHaveText('1 area is only on the map.');
    await expect(squares(page).filter({ hasText: 'The law' })).toHaveCount(0);
  });

  test(`left before drawing, the question stands and the same map opens; Later puts it off${size.tag}`, async ({ page }) => {
    await firstThree(page);
    const hand = size.touch ? await finger(page) : mouse(page);
    for (const way of ['back', 'shut', 'back'] as const) {
      await hand.press(question(page).locator('[data-act="draw"]'));
      await expect(strip(page)).toBeVisible();
      await settled(page);
      // By Back, and by shutting the map, which leaves the address the map's.
      if (way === 'back') await page.goBack();
      if (!size.touch) await page.locator('[data-tab-kind="context"]').click();
      else if (way === 'shut') await page.evaluate(async () => { (await import('/src/layout/narrow-layout.ts' as string)).closeDrawers(); });
      await expect(strip(page)).toHaveCount(0);
      await expect(question(page)).toBeVisible();
      expect((await held(page, 'map')).length).toBe(1);
    }
    await hand.press(question(page).locator('[data-act="later"]'));
    await expect(question(page)).toHaveCount(0);
    await expect(page.locator('[data-role="strand-whole"]')).toBeFocused();
  });
});

test.describe('a finger', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
  test.beforeEach(({ browserName }) => { test.skip(browserName !== 'chromium', 'real touches are sent through Chromium'); });

  const drawing = async (page: Page) => {
    await firstThree(page);
    const hand = await finger(page);
    await hand.press(question(page).locator('[data-act="draw"]'));
    await expect(strip(page)).toBeVisible();
    await settled(page);
    return hand;
  };

  test('everything on the strip, the question and the bar is a finger high and inside the map, the strip in one row', async ({ page }) => {
    const hand = await drawing(page);
    const inside = async (of: Locator): Promise<{ rows: number }> => {
      const b = (await canvas(page).boundingBox())!;
      const rects = await of.locator('button, input').evaluateAll(all => all.map(e => e.getBoundingClientRect()).filter(r => r.width > 0).map(r => [r.x, r.y, r.right, r.height]));
      expect(rects.length).toBeGreaterThan(2);
      for (const [x, , right, height] of rects) { expect(height).toBeGreaterThanOrEqual(44); expect(x).toBeGreaterThanOrEqual(b.x); expect(right).toBeLessThanOrEqual(b.x + b.width); }
      return { rows: new Set(rects.map(r => Math.round(r[1] / 20))).size };
    };
    expect(await inside(strip(page))).toEqual({ rows: 1 });
    const b = (await canvas(page).boundingBox())!;
    for (const [x, y] of [[0.3, 0.4], [0.7, 0.4], [0.5, 0.7]]) await hand.press([b.x + b.width * x, b.y + b.height * y]);
    await expect(strip(page).locator('[data-part="done"]')).toHaveText('Done');
    expect(await inside(strip(page))).toEqual({ rows: 1 });
    await hand.press(strip(page).locator('[data-action="finish"]'));
    expect(await inside(strip(page))).toEqual({ rows: 2 });
    await hand.press(strip(page).locator('[data-action="keep"]'));
    await expect(bar(page)).toBeVisible();
    // The words, the first press, and the sea beside Draw more: three rows on this width.
    expect((await inside(bar(page))).rows).toBe(3);
    await expect(bar(page).locator('.atlas-map-bar-acts > button:visible')).toHaveText(['Put The inn on it', 'Sea round it', 'Draw more', 'more_horiz']);
    await hand.press(bar(page).getByRole('button', { name: 'More', exact: true }));
    await expect(bar(page).locator('.atlas-map-bar-rest button')).toHaveText(['It is The inn', 'Open its page']);
    await hand.press(bar(page).locator('[data-act="is"]'));
    await expect(says(page)).toHaveText('The inn is on the map.');
    const [[zone], locations] = [await held(page, 'zone'), await held(page, 'location')];
    expect(locations.map(l => l.zone)).toEqual([zone.id]);
  });

  test('the bar\'s first press says the Location\'s whole name: beside the others where it fits, else in a row of its own, and again at another width', async ({ page }) => {
    const { inn } = await firstThree(page);
    const hand = await finger(page);
    const look = () => bar(page).evaluate(root => {
      const [first, sea, draw, more] = [...root.querySelectorAll<HTMLElement>('.atlas-map-bar-acts > button')], r = (e: HTMLElement) => e.getBoundingClientRect();
      const words = document.createRange(); words.selectNodeContents(first);
      const room = r(first).width - 2 * parseFloat(getComputedStyle(first).paddingLeft) - 2;
      const inside = [first, sea, draw, more].every(e => r(e).left >= r(root).left && r(e).right <= r(root).right && r(e).height >= 44);
      return { above: r(first).bottom <= r(sea).top, whole: words.getBoundingClientRect().width <= room + 0.5, title: first.title, others: r(sea).top === r(more).top && r(draw).top === r(more).top, inside };
    });
    const long = `The Lighthouse of ${'the Seven Drowned Sisters '.repeat(4).trim()}`;
    for (const [name, above, whole] of [['The inn', true, true], ['The Drowned Bell', true, true], [long, true, false]] as const) {
      await page.evaluate(async ({ inn, name }) => {
        const api = (window as any).__atlasTestApi, store = api.getActiveStore();
        await store.updateElement(inn, { name }); api.patchData(await store.listElements());
      }, { inn, name });
      // From Home for the first, from the bar for the next.
      if (name === 'The inn') await hand.press(question(page).locator('[data-act="draw"]')); else await hand.press(bar(page).locator('[data-act="draw"]'));
      await expect(strip(page)).toBeVisible();
      await settled(page);
      await hand.drag(await island(page, 0.2));
      await expect(field(page)).toBeVisible();
      await settled(page);
      await hand.press(strip(page).locator('[data-action="keep"]'));
      await expect(bar(page).locator('[data-act="put"]')).toHaveText(`Put ${name} on it`);
      expect([name, await look()]).toEqual([name, { above, whole, title: whole ? '' : `Put ${name} on it`, others: true, inside: true }]);
      if (name !== 'The Drowned Bell') continue;
      // A wider pane takes it back into the one row, and a narrower one gives it its own again.
      await page.setViewportSize({ width: 520, height: 844 });
      await expect.poll(look).toEqual({ above: false, whole: true, title: '', others: true, inside: true });
      await page.setViewportSize({ width: 320, height: 844 });
      await expect.poll(look).toEqual({ above: true, whole: true, title: '', others: true, inside: true });
      await page.setViewportSize({ width: 390, height: 844 });
      await expect.poll(look).toEqual({ above: true, whole: true, title: '', others: true, inside: true });
    }
  });

  test('a name of two hundred letters leaves the question its mark and the answer its end', async ({ page }) => {
    const { w, inn } = await firstThree(page);
    await page.evaluate(async ({ w, inn }) => {
      const api = (window as any).__atlasTestApi, store = api.getActiveStore();
      const map = await store.createElement('map', { name: 'Grey Shoal', width: 2000, height: 2000 });
      await store.updateElement(inn, { name: 'W'.repeat(200) });
      await store.createPin({ map_id: map.id, element_id: inn, element_type: 'location', x: 1000, y: 900 });
      api.patchData(await store.listElements());
      const { navigateWithMap } = await import('/src/tabs/right/map-open.ts' as string);
      navigateWithMap(`#/w/${w}/map/${map.id}`);
    }, { w, inn });
    const hand = await finger(page);
    await settled(page);
    await hand.press(page.locator('[data-action="draw-polygon"]'));
    await expect(strip(page)).toBeVisible();
    await settled(page);
    await hand.drag(await island(page));
    await field(page).fill('M'.repeat(200));
    await page.keyboard.press('Enter');
    const [asks, answer] = [bar(page).locator('strong'), bar(page).locator('[data-act="somewhere"] span')];
    await expect(asks).toHaveText(/…\?$/);
    await expect(answer).toHaveText(/… is in\sit$/);
    for (const words of [asks, answer]) expect(await words.evaluate(e => e.scrollHeight - e.clientHeight)).toBeLessThanOrEqual(1);
  });

  test('a second stroke gone astray: Undo beside the name takes it alone', async ({ page }) => {
    const hand = await drawing(page);
    await hand.drag(await island(page));
    await expect(field(page)).toBeVisible();
    const n = await points(page);
    const b = (await canvas(page).boundingBox())!;
    await settled(page);
    await hand.drag(Array.from({ length: 24 }, (_, i): At => [Math.round(b.x + 20 + i * 8), Math.round(b.y + b.height - 30 - 30 * Math.abs(Math.sin(i / 3)))]));
    await expect.poll(() => points(page)).toBeGreaterThan(n);
    await settled(page);
    await hand.press(strip(page).locator('[data-action="ask-undo"]'));
    await expect.poll(() => points(page)).toBe(n);
    await hand.press(strip(page).locator('[data-action="ask-undo"]'));
    await expect(field(page)).toBeHidden();
    await expect(strip(page).locator('[data-part="lead"]')).toHaveText('Draw with your finger');
  });

  test('begun with the Location alone: its line draws the map, and the bar puts it on; no form is met', async ({ page }) => {
    const { w, inn } = await firstThree(page);
    await page.evaluate(async ({ w, inn }) => {
      const x_strand = { character: null, location: inn };
      await (window as any).__atlasTestApi.getActiveStore().writeWorldMeta({ x_strand });
      (await import('/src/core/state.ts' as string)).patchActiveMeta(w, { x_strand });
    }, { w, inn });
    await expect(question(page)).toHaveCount(0);
    const hand = await finger(page);
    // Its two ways are presses a finger high, side by side; where they do not fit, one goes under the other.
    const line = page.locator('[data-slot="location"] [data-role="strand-line"]');
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      const rects = await line.locator('button').evaluateAll(all => all.map(b => { const r = b.getBoundingClientRect(); return { x: r.x, y: r.y, right: r.right, height: r.height, slanted: getComputedStyle(b).fontStyle !== 'normal', edge: getComputedStyle(b).borderTopWidth }; }));
      const [draw, bring, x] = rects;
      const cell = (await page.locator('[data-slot="location"]').boundingBox())!;
      for (const r of [draw, bring]) { expect(r.height).toBeGreaterThanOrEqual(44); expect([r.slanted, r.edge]).toEqual([false, '1px']); expect(r.right).toBeLessThanOrEqual(cell.x + cell.width); }
      if (width === 390) expect(bring.y).toBe(draw.y);
      expect(bring.x >= draw.right || bring.y >= draw.y + draw.height).toBe(true);
      expect(x.x).toBeGreaterThanOrEqual(Math.max(draw.right, bring.right));
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await hand.press(page.locator('[data-line-link="draw-map"]'));
    await expect(strip(page)).toBeVisible();
    await settled(page);
    await hand.drag(await island(page));
    await expect(field(page)).toBeVisible();
    await settled(page);
    await hand.press(strip(page).locator('[data-action="keep"]'));
    await expect(says(page)).toHaveText('New zone is on the map.');
    await expect(bar(page).locator('[data-act="put"]')).toHaveText('Put The inn on it');
    await expect(page.locator('.atlas-modal-overlay')).toHaveCount(0);
    await page.goBack();
    await expect(page.locator('[data-slot="location"] .atlas-home-strand-line-text')).toHaveText('Pin it on a map.');
  });

  test('its map begun from "Where is it all?": a shore named as the Location is that Location, and nothing asks', async ({ page }) => {
    const { inn } = await firstThree(page);
    const hand = await finger(page);
    await hand.press(question(page).locator('[data-act="draw"]'));
    await expect(strip(page)).toBeVisible();
    await settled(page);
    await hand.drag(await island(page));
    await expect(field(page)).toBeVisible();
    await expect(strip(page).locator('[data-action="it-is"]')).toBeHidden();
    await settled(page);
    await field(page).fill('The inn');
    await hand.press(strip(page).locator('[data-action="keep"]'));
    await expect(says(page)).toHaveText('The inn is on the map.');
    await expect(bar(page).locator('[data-act="draw"]')).toBeEnabled();
    await expect(bar(page).locator('[data-act="is"]')).toHaveCount(0);
    expect(await page.evaluate(async inn => {
      const all = await (window as any).__atlasTestApi.getActiveStore().listElements();
      return all.find((e: any) => e.id === inn).zone === all.find((e: any) => e.type === 'zone').id;
    }, inn)).toBe(true);
  });

  test('its map begun from the Location\'s own card, "Keep it as …" over the question is the one press: kept, named and its own', async ({ page }) => {
    const { w, inn } = await firstThree(page);
    await page.evaluate(async ({ w, inn }) => {
      const x_strand = { character: null, location: inn };
      await (window as any).__atlasTestApi.getActiveStore().writeWorldMeta({ x_strand });
      (await import('/src/core/state.ts' as string)).patchActiveMeta(w, { x_strand });
    }, { w, inn });
    const hand = await finger(page);
    await hand.press(page.locator('[data-line-link="draw-map"]'));
    await expect(strip(page)).toBeVisible();
    await settled(page);
    await hand.drag(await island(page));
    await expect(field(page)).toBeVisible();
    await expect(field(page)).toHaveValue('');
    await settled(page);
    const is = strip(page).locator('[data-action="it-is"]');
    await expect(is).toHaveText('Keep it as The inn');
    const lit = () => strip(page).locator('[data-face="ask"] .atlas-zone-draft-btn-primary').allTextContents();
    expect(await lit()).toEqual(['Keep it as The inn']);
    await field(page).fill('Grey Shoal');
    expect(await lit(), 'with a name typed, Keep').toEqual(['Keep']);
    await field(page).fill('');
    expect((await is.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    if (process.env.ITIS_SHOT) await page.screenshot({ path: process.env.ITIS_SHOT });
    await page.evaluate(() => {
      const w = window as any;
      w.__asked = 0;
      new MutationObserver(() => { if (document.querySelector('[data-role="map-bar"] [data-act="is"]')) w.__asked++; }).observe(document.body, { childList: true, subtree: true });
    });
    await hand.press(is);
    await expect(says(page)).toHaveText('The inn is on the map.');
    await expect(bar(page).locator('[data-act="draw"]')).toBeEnabled();
    expect(await page.evaluate(() => (window as any).__asked), 'not asked again, nor for the moment it is being written').toBe(0);
    const [named, own] = await page.evaluate(async inn => {
      const all = await (window as any).__atlasTestApi.getActiveStore().listElements();
      const zone = all.find((e: any) => e.type === 'zone');
      return [zone.name, all.find((e: any) => e.id === inn).zone === zone.id];
    }, inn);
    expect([named, own]).toEqual(['The inn', true]);
  });

  test('an empty map says what to do, a finger high; a press on it is the last of the line', async ({ page }) => {
    const { w } = await firstThree(page);
    await page.evaluate(async w => {
      const api = (window as any).__atlasTestApi, store = api.getActiveStore();
      const map = await store.createElement('map', { name: 'Grey Shoal', width: 2000, height: 2000 });
      api.patchData(await store.listElements());
      const { navigateWithMap } = await import('/src/tabs/right/map-open.ts' as string);
      navigateWithMap(`#/w/${w}/map/${map.id}`);
    }, w);
    const line = page.locator('[data-role="map-empty"]');
    await expect(line).toHaveText('Nothing here yet. Draw on it or put a Location here.');
    await settled(page);
    for (const h of await line.locator('button').evaluateAll(all => all.map(b => b.getBoundingClientRect().height))) expect(h).toBeGreaterThanOrEqual(44);
    const hand = await finger(page);
    await hand.press(line.locator('[data-act="draw"]'));
    await expect(strip(page)).toBeVisible();
    await expect(line).toHaveCount(0);
    await settled(page);
    await hand.press(strip(page).locator('[data-action="cancel"]'));
    await expect(line).toBeVisible();
    const b = (await canvas(page).boundingBox())!;
    await hand.press([b.x + b.width / 2, b.y + b.height * 0.8]);
    await expect(line).toHaveCount(0);
  });

  test('two fingers move the map and draw nothing; one that rests opens nothing; a second one late takes nothing away', async ({ page }) => {
    const hand = await drawing(page);
    const b = (await canvas(page).boundingBox())!;
    const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
    const before = await view(page);
    await hand.send('touchStart', [[x - 30, y]]); await hand.send('touchStart', [[x - 30, y], [x + 30, y]]);
    for (let i = 1; i <= 12; i++) { await hand.send('touchMove', [[x - 30 - 5 * i, y], [x + 30 + 5 * i, y]]); await page.waitForTimeout(12); }
    await hand.send('touchEnd', []);
    await settled(page);
    expect((await view(page))[2]).toBeGreaterThan(before[2]);
    expect(await points(page)).toBe(0);

    await hand.send('touchStart', [[x, y]]); await page.waitForTimeout(900); await hand.send('touchEnd', []);
    await expect(page.locator('.atlas-modal-overlay')).toHaveCount(0);
    await strip(page).locator('[data-action="undo"]').evaluate((e: HTMLButtonElement) => e.click());
    expect(await points(page)).toBe(0);

    const zoom = (await view(page))[2];
    const shore = await island(page);
    await hand.send('touchStart', [shore[0]]);
    for (const p of shore.slice(1, 30)) { await hand.send('touchMove', [p]); await page.waitForTimeout(14); }
    await hand.send('touchStart', [shore[29], [b.x + 20, b.y + b.height - 20]]);
    for (const p of shore.slice(30)) { await hand.send('touchMove', [p, [b.x + 20, b.y + b.height - 20]]); await page.waitForTimeout(8); }
    await hand.send('touchEnd', []);
    await expect(field(page)).toBeVisible();
    expect(await points(page)).toBeGreaterThan(8);
    expect((await view(page))[2]).toBe(zoom);
  });

  test('the keyboard makes the map shorter: the shape is seen above it, and the view comes back', async ({ page }) => {
    const hand = await drawing(page);
    await hand.drag(await island(page, 0.36));
    await expect(field(page)).toBeVisible();
    const before = await view(page);
    // The first press after a stroke let go in full swing counts.
    await hand.press(field(page));
    await expect(field(page)).toBeFocused();
    await page.setViewportSize({ width: 390, height: 500 });
    const inSight = () => page.evaluate(() => {
      const shape = [...document.querySelectorAll('.atlas-map-canvas-container path')].map(p => p.getBoundingClientRect()).find(r => r.width > 20)!;
      const strip = document.querySelector('[data-zone-draft-overlay]')!.getBoundingClientRect();
      return shape.top >= strip.bottom - 1 && shape.bottom <= window.innerHeight + 1;
    });
    await expect.poll(inSight).toBe(true);
    await field(page).pressSequentially('Skerrow');
    await page.keyboard.press('Enter');
    await expect(says(page)).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    // The same zoom, and the middle where it was to a pixel (six of the map's units), which a map keeps to itself.
    await expect.poll(async () => { const now = await view(page); return [now[2] === before[2], Math.abs(now[0] - before[0]) <= 7, Math.abs(now[1] - before[1]) <= 7]; }).toEqual([true, true, true]);
  });
});

test('Bring a picture: closed, no picture, then one: a map of its size, and the bar offers the inn', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await firstThree(page);
  const door = question(page).locator('[data-act="picture"]');
  const bring = async (name: string, buffer: Buffer) => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), door.click()]);
    await chooser.setFiles({ name, mimeType: 'image/png', buffer });
  };
  await bring('notes.png', Buffer.from('no picture at all'));
  await expect(question(page).locator('[data-role="map-question-refused"]')).toHaveText("That file can't be read as a picture. No map was made.");
  expect(await held(page, 'map')).toEqual([]);
  const png = await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 900; c.height = 700; const x = c.getContext('2d')!; x.fillStyle = '#cdb98a'; x.fillRect(0, 0, 900, 700); return c.toDataURL('image/png').split(',')[1]; });
  await bring('shoal.png', Buffer.from(png, 'base64'));
  await expect(says(page)).toHaveText('The map is here.');
  await expect(bar(page).locator('[data-act="put"]')).toHaveText('Put The inn on it');
  await expect(page.locator('.atlas-map-canvas-container img.leaflet-image-layer')).toBeVisible();
  const [map] = await held(page, 'map');
  expect([map.name, map.width, map.height, !!map.image_media_id]).toEqual(['Grey Shoal', 900, 700, true]);
  await page.goBack();
  await expect(page.locator('[data-role="strand-whole"]')).toBeVisible();
  await expect(question(page)).toHaveCount(0);
});

test('while one draws, a Pin takes no press: a stroke may begin on it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { w, inn } = await firstThree(page);
  await page.evaluate(async ({ w, inn }) => {
    const api = (window as any).__atlasTestApi, store = api.getActiveStore();
    const map = await store.createElement('map', { name: 'Grey Shoal', width: 2000, height: 2000 });
    await store.createPin({ map_id: map.id, element_id: inn, element_type: 'location', x: 1000, y: 1000 });
    api.patchData(await store.listElements());
    window.location.hash = `#/w/${w}/map/${map.id}`;
  }, { w, inn });
  const pin = page.locator('.atlas-map-canvas-container img.leaflet-marker-icon');
  await expect(pin).toHaveCount(1);
  await settled(page);
  const at = await middle(pin);
  await page.click('[data-action="draw-polygon"]');
  // What a finger that rests sends on a phone, and a right button here: it asks for no new Pin.
  for (const by of [0, 60]) await page.mouse.click(at[0] + by, at[1] - by, { button: 'right' });
  await page.waitForTimeout(300);
  await expect(page.locator('.atlas-modal-overlay')).toHaveCount(0);
  await strip(page).locator('[data-action="trace"]').click();
  await mouse(page).drag([at, [at[0] + 90, at[1] + 10], [at[0] + 80, at[1] + 90], [at[0] - 20, at[1] + 100]]);
  await expect(field(page)).toBeVisible();
  // Its name, a press by hand on More, and back: the shape and the words are as they were.
  await field(page).fill('Skerrow');
  await strip(page).locator('[data-action="more"]').click();
  const form = page.locator('[data-modal="zone-create"]');
  await expect(form.locator('[data-role="zone-create-name"]')).toHaveValue('Skerrow');
  await form.locator('[data-action="cancel"]').click();
  await expect(field(page)).toHaveValue('Skerrow');
  await page.keyboard.press('Escape');
  await expect(strip(page).locator('[data-action="finish"]')).toBeEnabled();
  // The toolbar's other button turns the shape.
  await page.click('[data-action="draw-line"]');
  await expect(strip(page).locator('[data-action="shape-line"]')).toHaveAttribute('aria-pressed', 'true');
  // On a button Enter is the button's; on the map it asks the name, with the caret in it.
  await canvas(page).focus();
  await page.keyboard.press('Enter');
  await expect(field(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(says(page)).toHaveText('Skerrow is on the map.');
  expect((await held(page, 'zone')).map(z => z.shape)).toEqual(['line']);
  await expect(pin).toHaveCount(1);
});
