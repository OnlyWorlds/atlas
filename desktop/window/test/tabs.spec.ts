/*
 * The tools in tabs, as the row above Atlas draws them: a tab for Atlas and one for each tool the build
 * carries, their states, the keyboard, the app's own line at a tool's first press and the thin line
 * while one reads again. What the shell does behind a press is the Windows suite's (tools.spec.ts).
 */
import { test, expect, type Page } from 'playwright/test';
import { calls, delay, fixed, open, setState } from './lib';
import { state } from './fx';

const TOOLS = [{ id: 'little-lens', title: 'Little Lens', line: 'Follow connections in this folder' }, { id: 'other', title: 'Another', line: 'Its line' }];
const withTools = (over: Record<string, unknown> = {}, open?: null | Record<string, unknown>) => ({ ...state(open === undefined ? {} : { open }), tools: TOOLS, tab: 'atlas', opening: false, reads: 0, ...over });
const tab = (page: Page, id: string) => page.locator(`#row [role="tab"][data-v="${id}"]`);
const focused = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute('data-v') ?? null);
const stops = (page: Page) => page.locator('#row [role="tab"][tabindex="0"]').evaluateAll((l) => l.map((x) => x.getAttribute('data-v')));

test('a tablist: its tabs by name, the one that is on selected, the tool\'s line on hover', async ({ page }) => {
  await open(page, withTools());
  await expect(page.getByRole('tablist')).toHaveCount(1);
  expect(await page.getByRole('tab').allInnerTexts()).toEqual(['Atlas', 'Little Lens', 'Another']);
  await expect(page.getByRole('tab', { name: 'Atlas', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(tab(page, 'little-lens')).toHaveAttribute('aria-selected', 'false');
  await expect(tab(page, 'little-lens')).toHaveAttribute('title', 'Follow connections in this folder');
  await expect(tab(page, 'little-lens')).not.toHaveAttribute('aria-disabled', /.*/);
  // turning to another moves no tab: each is as wide as its bold form
  const lefts = () => page.locator('#row [role="tab"]').evaluateAll((l) => l.map((x) => x.getBoundingClientRect().left));
  const before = await lefts();
  await setState(page, withTools({ tab: 'little-lens' }));
  await expect(tab(page, 'little-lens')).toHaveAttribute('aria-selected', 'true');
  await expect(tab(page, 'little-lens')).toHaveCSS('font-weight', '700');
  expect(await lefts()).toEqual(before);
});

test('the line under the tab that is on lies whole on the row\'s own, and focus on a tab moves nothing', async ({ page }) => {
  await open(page, withTools());
  const stands = () => page.evaluate(() => {
    const row = document.getElementById('row')!;
    const on = row.querySelector('[aria-selected="true"]')!;
    const r = row.getBoundingClientRect(), t = on.getBoundingClientRect();
    // the lowest pixel of its line is the tab's own, not the row's
    return { row: r.bottom, tab: Math.round(t.bottom), hit: document.elementFromPoint(t.left + 20, 69) === on, under: document.elementFromPoint(t.left + 20, 70)?.id, scrolled: row.scrollTop };
  });
  const before = await stands();
  expect(before).toEqual({ row: 70, tab: 70, hit: true, under: 'world', scrolled: 0 });
  for (const id of ['little-lens', 'other', 'atlas']) {
    await tab(page, id).focus();
    expect(await stands(), id).toEqual(before);
  }
});

test('a tool is dim while no folder world is open, and only then', async ({ page }) => {
  for (const [what, o, dim] of [
    ['no world', null, true],
    ['a world kept inside the app', { entry: 'e', name: 'Inside', kind: 'browser', folder: null, world: null, hold_error: null }, true],
    ['a folder world', undefined, false],
    ['a folder world whose folder cannot be reached', { entry: 'e', name: 'Away', kind: 'folder', folder: null, world: null, hold_error: 'no_folder' }, false],
  ] as const) {
    await open(page, withTools({}, o as null | undefined));
    const lens = tab(page, 'little-lens');
    await page.mouse.move(600, 500); // off the tab: a hovered one is lighter
    if (dim) await expect(lens, what).toHaveAttribute('aria-disabled', 'true');
    else await expect(lens, what).not.toHaveAttribute('aria-disabled', /.*/);
    await expect(tab(page, 'atlas'), what).not.toHaveAttribute('aria-disabled', /.*/);
    await expect(lens, what).toHaveCSS('color', dim ? 'rgb(100, 113, 136)' : 'rgb(196, 205, 220)');
    await expect(lens, what).toHaveAttribute('title', dim ? 'Open a folder in Atlas first.' : 'Follow connections in this folder');
    await lens.click({ force: true });
    expect((await calls(page, 'panel_tab')).length, what).toBe(dim ? 0 : 1);
  }
});

test('the keyboard: one tab stop, the arrows move, Enter and Space open and focus stays on the tab', async ({ page }) => {
  await open(page, withTools());
  expect(await stops(page)).toEqual(['atlas']);
  await page.locator('body').focus();
  await page.keyboard.press('Tab');
  expect(await focused(page)).toBe('atlas');
  await page.keyboard.press('ArrowRight');
  expect(await focused(page)).toBe('little-lens');
  await expect(tab(page, 'little-lens')).toHaveCSS('outline-style', 'solid');
  await expect.poll(() => stops(page)).toEqual(['little-lens']);
  expect((await calls(page, 'panel_tab')).length, 'an arrow opens nothing').toBe(0);
  for (const [key, at] of [['ArrowRight', 'other'], ['ArrowRight', 'atlas'], ['ArrowLeft', 'other'], ['Home', 'atlas'], ['End', 'other'], ['ArrowLeft', 'little-lens']]) {
    await page.keyboard.press(key);
    expect(await focused(page), key).toBe(at);
  }
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await calls(page, 'panel_tab')).map((c) => c.args.id)).toEqual(['little-lens']);
  await setState(page, withTools({ tab: 'little-lens' }));
  expect(await focused(page)).toBe('little-lens');
  await page.keyboard.press('Home');
  await page.keyboard.press('Space');
  await expect.poll(async () => (await calls(page, 'panel_tab')).map((c) => c.args.id)).toEqual(['little-lens', 'atlas']);
  // each says its place among the page's own presses, since the shell may get them in another order
  const sent = (await calls(page, 'panel_tab')).map((c) => c.args as { page: number; turn: number });
  expect(sent.map((a) => a.turn)).toEqual([1, 2]);
  expect(sent[0].page === sent[1].page && sent[0].page > 0).toBe(true);
  await page.waitForTimeout(100);
  expect(await focused(page)).toBe('atlas');
  expect((await calls(page, 'panel_focus_atlas')).length, 'focus was not handed on').toBe(0);
  // the row left with the arrows on another tab: its stop is the tab that is on again
  await setState(page, withTools({ tab: 'atlas' }));
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Tab');
  expect(await page.evaluate(() => document.activeElement?.closest('#row'))).toBeNull();
  await expect.poll(() => stops(page)).toEqual(['atlas']);
});

test('a tool opened by the keyboard is said once it is there, one opened by a pointer is not', async ({ page }) => {
  await open(page, withTools());
  const said = page.locator('#row [role="status"]');
  await delay(page, 'panel_tab', 300);
  await tab(page, 'little-lens').focus();
  await page.keyboard.press('Enter');
  await setState(page, withTools({ tab: 'little-lens', opening: true }));
  await page.waitForTimeout(100);
  await expect(said, 'not before it is there').toHaveText('');
  await setState(page, withTools({ tab: 'little-lens' }));
  await expect(said).toHaveText('Little Lens is open.');
  expect(await focused(page)).toBe('little-lens');
  // Atlas needs no such word, and the next press takes this one away
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  await expect(said).toHaveText('', { timeout: 200 });
  await setState(page, withTools({ tab: 'atlas' }));
  await page.waitForTimeout(500);
  await expect(said).toHaveText('');
  await tab(page, 'little-lens').click();
  await setState(page, withTools({ tab: 'little-lens' }));
  await expect.poll(async () => (await calls(page, 'panel_focus_atlas')).length).toBe(1);
  await expect(said).toHaveText('');
});

test('a tool that was on has stopped: focus is on its tab, which is the row\'s one stop until the row is left', async ({ page }) => {
  await open(page, withTools({ tab: 'little-lens' }));
  await setState(page, withTools({ tab: 'atlas', lost: 'little-lens' }));
  await page.evaluate(() => (window as any).__owFocusTab('little-lens'));
  expect(await focused(page)).toBe('little-lens');
  await expect.poll(() => stops(page)).toEqual(['little-lens']);
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await calls(page, 'panel_tab')).map((c) => c.args.id)).toEqual(['little-lens']);
  await page.keyboard.press('Home');
  await page.keyboard.press('Tab');
  await expect.poll(() => stops(page)).toEqual(['atlas']);
  // no such tab: nothing moves
  await page.evaluate(() => (window as any).__owFocusTab('none"]'));
  expect(await focused(page)).not.toBe('none"]');
});

test('a pointer\'s press is drawn on at once, and hands focus to the view once it is there', async ({ page }) => {
  await open(page, withTools());
  await delay(page, 'panel_tab', 600);
  const took = await page.evaluate(() => new Promise<number>((res) => {
    const lens = document.querySelector<HTMLElement>('[data-v="little-lens"]')!;
    const from = performance.now();
    new MutationObserver(() => { if (lens.getAttribute('aria-selected') === 'true') res(performance.now() - from); }).observe(lens, { attributes: true });
    lens.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
  }));
  expect(took).toBeLessThan(100);
  expect((await calls(page, 'panel_focus_atlas')).length).toBe(0);
  await setState(page, withTools({ tab: 'little-lens' }));
  await expect.poll(async () => (await calls(page, 'panel_focus_atlas')).length).toBe(1);
  // a press the shell refuses: the row says what is on again
  await fixed(page, 'panel_tab', { __error: { code: 'not_made' } });
  await delay(page, 'panel_tab', 0);
  await setState(page, withTools({ tab: 'atlas' }));
  await tab(page, 'little-lens').click();
  await expect(tab(page, 'atlas')).toHaveAttribute('aria-selected', 'true');
});

test('the row says what the shell knows of the last press, and a press takes it away at once', async ({ page }) => {
  await open(page, withTools());
  const said = page.locator('#row [role="status"]');
  await expect(said).toHaveText('');
  for (const [over, words] of [
    [{ tab: 'atlas', lost: 'little-lens' }, 'Little Lens did not open. Press it again.'],
    [{ tab: 'little-lens', unsaved: true }, 'Your last changes in Atlas are not saved yet.'],
  ] as const) {
    await setState(page, withTools(over));
    await expect(said).toHaveText(words);
    // whole in the row, at the window's usual width
    expect(await said.evaluate((s) => s.getBoundingClientRect().right <= document.getElementById('row')!.getBoundingClientRect().right)).toBe(true);
    // gone at once, before the shell has answered
    await delay(page, 'panel_tab', 400);
    await tab(page, 'other').click();
    await expect(said).toHaveText('', { timeout: 300 });
    await setState(page, withTools({ tab: 'other', lost: null, unsaved: false }));
    await page.waitForTimeout(500);
    await expect(said).toHaveText('');
  }
});

test('the app\'s own line until a tool has drawn, and the thin line once at each reading again', async ({ page }) => {
  await open(page, withTools());
  await expect(page.locator('#world')).toBeEmpty();
  await setState(page, withTools({ tab: 'little-lens', opening: true }));
  await expect(page.locator('#world')).toHaveText('Opening Little Lens');
  const box = (await page.locator('#world').boundingBox())!;
  expect([box.x, box.y, box.width, box.height]).toEqual([0, 70, 853, 702]);
  await setState(page, withTools({ tab: 'little-lens' }));
  await expect(page.locator('#world')).toBeEmpty();
  await expect(page.locator('#row .reads')).toHaveCount(0);
  await page.evaluate(() => { (window as any).__runs = 0; document.addEventListener('animationstart', (e) => { if ((e.target as Element).className === 'reads') (window as any).__runs++; }, true); });
  for (const reads of [1, 1, 2]) await setState(page, withTools({ tab: 'little-lens', reads })), await page.waitForTimeout(80);
  expect(await page.evaluate(() => (window as any).__runs), 'once for each reading').toBe(2);
  await expect(page.locator('#row .reads')).toHaveCSS('animation-iteration-count', '1');
  await page.waitForTimeout(1000);
  await expect(page.locator('#row .reads')).toHaveCSS('opacity', '0');
});

test('where the build carries no tool, the row is as it was', async ({ page }) => {
  await open(page, { ...state(), tools: [], tab: 'atlas' });
  expect(await page.locator('#row').evaluate((r) => [...r.children].map((c) => `${c.tagName}.${c.className}`))).toEqual(['SPAN.tab on', 'SPAN.sp', 'SPAN.folder']);
  await expect(page.getByRole('tab')).toHaveCount(0);
});
