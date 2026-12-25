/**
 * A pin pressed while the map still glides after a flick is the pin that opens, by a mouse and by a finger, and also on a
 * page too busy to hear the press at once. The page is kept busy on purpose: that is where the map goes on under the finger.
 */
import { test, expect, type Page } from './engine';

const TRIES = 10, BUSY_MS = 100;

/** On a phone the map is in the drawer at the right. */
const toMap = (page: Page) => page.evaluate(async () => { (await import('/src/layout/narrow-layout.ts' as string)).openDrawer('right'); });

async function field(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.evaluate(async () => { await (window as any).__atlasTestApi.resetAll(); });
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.evaluate(async () => {
    const api = (window as any).__atlasTestApi;
    const root = await navigator.storage.getDirectory();
    api.setNextDirectory(await root.getDirectoryHandle('glide-root', { create: true }));
    await api.setupHomeFolder();
  });
  await page.click('[data-action="create-local"]');
  await page.fill('input[name="world-name"]', 'Skerrow');
  await page.click('[data-modal="create-world"] [data-action="pick"]');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi.getState().active));
  await page.evaluate(async () => {
    const api = (window as any).__atlasTestApi;
    const store = api.getActiveStore();
    const map = await store.createElement('map', { name: 'Skerrow valley', width: 2000, height: 2000 });
    for (let i = 0; i < 12; i++) for (let j = 0; j < 12; j++) {
      const loc = await store.createElement('location', { name: `Croft ${i}-${j}` });
      await store.createPin({ map_id: map.id, element_id: loc.id, element_type: 'location', x: 120 + 160 * i, y: 120 + 160 * j });
    }
    api.patchData(await store.listElements());
    (window as any).__map = `#/w/${api.getState().active.worldId}/map/${map.id}`;
    window.location.hash = (window as any).__map;
  });
  await toMap(page);
  await expect(page.locator('.leaflet-marker-icon').first()).toBeVisible();
  for (let i = 0; i < 3; i++) { await page.waitForTimeout(400); await page.evaluate(() => (document.querySelector('.leaflet-control-zoom-in') as HTMLElement).click()); }
  await page.waitForTimeout(700);
}

/** How the hand reaches the page: down, on, up. */
interface Hand { down(x: number, y: number): Promise<void>; move(x: number, y: number): Promise<void>; up(): Promise<void> }
const mouse = (page: Page): Hand => ({ down: async (x, y) => { await page.mouse.move(x, y); await page.mouse.down(); }, move: (x, y) => page.mouse.move(x, y), up: () => page.mouse.up() });
async function finger(page: Page): Promise<Hand> {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: string, touchPoints: object[]) => cdp.send('Input.dispatchTouchEvent' as never, { type, touchPoints } as never).then(() => {});
  return { down: (x, y) => send('touchStart', [{ x, y }]), move: (x, y) => send('touchMove', [{ x, y }]), up: () => send('touchEnd', []) };
}

/** Flicks the map, takes the pin nearest the middle as it stands on the screen, presses there. What was meant, what opened, how fast it went. */
async function pressOnce(page: Page, hand: Hand, n: number, flick: boolean): Promise<{ meant: string; got: string | null; went: number; dragged: number }> {
  const pane = () => page.evaluate(() => document.querySelector('.leaflet-map-pane')!.getBoundingClientRect().y);
  await page.evaluate(() => { if (location.hash !== (window as any).__map) location.hash = (window as any).__map; });
  await toMap(page);
  await page.waitForTimeout(500);
  const box = (await page.locator('.leaflet-container').boundingBox())!, cx = box.x + box.width / 2, cy = box.y + box.height / 2, way = n % 2 ? 1 : -1;
  const from = await pane();
  if (flick && n === 0) await page.evaluate(() => {
    const c = document.querySelector<HTMLElement>('.leaflet-container')!, h: Record<string, number> = {}; (window as any).__heard = { h, action: getComputedStyle(c).touchAction, cls: c.className };
    for (const t of ['pointerdown', 'pointermove', 'pointercancel', 'pointerup', 'touchstart', 'touchmove', 'touchcancel', 'touchend', 'mousedown', 'mousemove']) addEventListener(t, e => { const k = `${t}${c.contains(e.target as Node) ? '' : ' elsewhere'}`; h[k] = (h[k] ?? 0) + 1; }, true);
  });
  if (flick) {
    await hand.down(cx + 7, cy + 90 * way);
    for (let i = 1; i <= 8; i++) { await hand.move(cx + 7, cy + 90 * way - 22 * i * way); await page.waitForTimeout(4); }
    await hand.up();
  }
  const dragged = await pane() - from;
  if (flick && n === 0) console.log(`GLIDE heard: ${await page.evaluate(() => JSON.stringify((window as any).__heard))}`);
  const aim = await page.evaluate(async ([x, y, busy]) => {
    const pins = () => [...document.querySelectorAll<HTMLElement>('.leaflet-marker-icon')].filter(m => !m.matches('.leaflet-2d-pin-label') && !m.querySelector('.pin-label-text'));
    const at = (m: HTMLElement) => { const r = m.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; };
    const a = pins().map(m => at(m).y), t = performance.now();
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const best = pins().map((m, i) => ({ m, i, p: at(m) })).sort((p, q) => Math.hypot(p.p.x - x, p.p.y - y) - Math.hypot(q.p.x - x, q.p.y - y))[0];
    const went = Math.abs(best.p.y - a[best.i]) / (performance.now() - t);
    // A pin and its name are two marks at one spot of the map: the name is the one that stands where this pin stands.
    const spot = (m: Element) => { const p = (m as any)._leaflet_pos; return `${p?.x},${p?.y}`; };
    const name = [...document.querySelectorAll<HTMLElement>('.leaflet-2d-pin-label')].find(l => spot(l) === spot(best.m));
    if (busy) setTimeout(() => { const until = performance.now() + busy; while (performance.now() < until) { /* a busy page */ } }, 0);
    return { ...best.p, meant: name?.textContent?.trim() ?? 'no name found', went };
  }, [cx, cy, BUSY_MS] as const);
  await hand.down(aim.x, aim.y); await hand.up();
  await page.waitForTimeout(450);
  const got = await page.evaluate(() => { const id = /\/element\/([^/?]+)/.exec(location.hash)?.[1]; return (window as any).__atlasTestApi.getState().data.elements.find((e: any) => e.id === id)?.name ?? null; });
  return { meant: aim.meant, got, went: aim.went, dragged: Math.round(dragged) };
}

for (const by of ['mouse', 'finger'] as const) {
  test(`a pin pressed in the glide is the pin that opens, by a ${by}`, async ({ browser }) => {
    test.setTimeout(120_000);
    const context = await browser.newContext({ viewport: { width: 390, height: 664 }, hasTouch: by === 'finger' });
    const page = await context.newPage();
    await field(page);
    const hand = by === 'mouse' ? mouse(page) : await finger(page);
    const run = async (flick: boolean) => { const out = []; for (let n = 0; n < TRIES; n++) out.push(await pressOnce(page, hand, n, flick)); return out; };
    const rest = await run(false), glide = await run(true);
    const right = (xs: typeof rest) => xs.filter(x => x.got === x.meant).length, moving = glide.filter(x => x.went > 0.1);
    console.log(`GLIDE ${by}: at rest ${right(rest)} of ${rest.length}; in the glide ${right(moving)} of ${moving.length}, another ${moving.filter(x => x.got && x.got !== x.meant).length}; px a ms ${moving.map(x => x.went.toFixed(2)).join(' ')}`);
    console.log(`GLIDE ${by} wrong: ${JSON.stringify([...rest.filter(x => x.got !== x.meant).map(x => ['rest', rest.indexOf(x), x]), ...glide.filter(x => x.got !== x.meant || x.went <= 0.1).map(x => ['glide', glide.indexOf(x), x])])}`);
    expect(right(rest), 'at rest').toBe(rest.length);
    expect(moving.length, 'the map did glide').toBeGreaterThanOrEqual(6);
    expect(right(moving), 'in the glide').toBeGreaterThanOrEqual(moving.length - 1);
    await context.close();
  });
}
