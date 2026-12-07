/*
 * Code gate 2's findings on the app's page, each a plant of its own: a check that read red on
 * d848e54a (the branch as gate 2 read it), then green with the finding fixed. Each test is named by
 * its finding (RULINGS-gate-2.md); `npm run test:window -- gate2 -g "B2-M1"` runs one.
 */
import { test, expect, type Page } from 'playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { open, text, setState, event, line, fixed, delay } from './lib';
import { WID, state, world, att, read, ans, conn, problem, q, at, resetN } from './fx';

test.beforeEach(() => resetN());

const CC = 'Claude Code';

async function readsCount(page: Page) {
  return (await page.locator('.seg [data-v="read"] .n').innerText()).trim();
}
function arriving(n: number) {
  return { n, at: new Date().toISOString(), world: WID, kind: 'read', attachment: 'a1', name: 'claude-code', shown: CC, tool: 'get_me', arguments: {}, uri: null, answered: null };
}

test('B2-M1: a subscription made again in the same run: the gap\'s lines read, a line left not yet completed, its problem standing', async ({ page }) => {
  const a = att('a1', CC);
  const before: Array<Record<string, unknown>> = [conn('a1', CC, 'connected', at(9, 0))];
  for (let i = 0; i < 10; i++) before.push(read('a1', CC, 'get_me', {}, at(9, 1, 0, i), ans(at(9, 1, 0, i))));
  const pending = read('a1', CC, 'list_elements', { type: 'character' }, at(9, 30), null);
  before.push(pending);
  // a read answered after the pending one, so the pending one is not the newest line held: a gap's floor
  // at the newest line alone would leave it not yet (gate 3, G3-S2; guess 21)
  before.push(read('a1', CC, 'get_me', {}, at(9, 32), ans(at(9, 32))));
  const s = state({ attachments: [a] });
  await open(page, { ...s, sub: 1 }, before);
  await expect.poll(() => readsCount(page)).toBe('12');
  // the subscription drops (1,000 behind) and is made again: in the gap the pending read was answered,
  // 398 reads came and a file went bad. The service's record holds them all; the page got no event of
  // them. 399 lines newer than the newest held: the read pages of 200 end on that newest line itself
  const gap: Array<Record<string, unknown>> = [];
  for (let i = 0; i < 398; i++) gap.push(read('a1', CC, 'get_me', {}, at(10, i % 60, 0, i % 60), ans(at(10, i % 60))));
  const bad = problem('not_json', 'elements/character/broken.json', at(11, 0));
  gap.push(bad);
  const answered = { ...pending, answered: ans(at(9, 31), 3, ['Ada', 'Bo', 'Cy']) };
  await page.evaluate(([p, g]) => {
    const st = (window as unknown as { __standin: { lines: Array<{ n: number }> } }).__standin;
    st.lines = st.lines.map((l) => (l.n === (p as { n: number }).n ? (p as { n: number }) : l)).concat(g as Array<{ n: number }>);
  }, [answered, gap] as const);
  await setState(page, { ...state({ attachments: [a], worlds: [world({ problems: 1 })] }), sub: 2 });
  await expect.poll(() => readsCount(page), { timeout: 8000, message: 'the lines made while the subscription was down were never read' }).toBe('410');
  await expect(page.locator('.standing'), 'the problem made in the gap is not standing').toContainText('broken.json');
  await page.locator(`.re[data-n="${pending.n}"] [data-a="line"]`).click();
  await expect(page.locator(`.re[data-n="${pending.n}"] .det`)).toContainText('Answered');
  await expect(page.locator(`.re[data-n="${pending.n}"] .det`), 'the read is left not yet').not.toContainText('not yet');
});

test('B2-S1: while stopped, Attached counts no row that had disconnected before the stop', async ({ page }) => {
  const a1 = att('a1', 'Codex', { since: at(11, 0) });
  const a2 = att('a2', CC, { since: at(11, 10) });
  await open(page, state({ attachments: [a1, a2] }), [conn('a1', 'Codex', 'connected', at(11, 0)), conn('a2', CC, 'connected', at(11, 10))]);
  await line(page, conn('a1', 'Codex', 'disconnected', at(11, 24), 'itself'));
  await event(page, { kind: 'attachment', gone: 'a1' });
  await event(page, { kind: 'service', state: 'stopped' });
  await expect.poll(() => text(page, '.rows')).toContain('Cut off');
  await expect(page.locator('#rowsview .cnt'), 'a row gone before the stop counted').toHaveText('1');
  // and the stop's own cut leaves it at 1
  await line(page, conn('a2', CC, 'disconnected', at(11, 30), 'service'));
  await event(page, { kind: 'attachment', gone: 'a2' });
  await page.waitForTimeout(100);
  await expect(page.locator('#rowsview .cnt')).toHaveText('1');
});

// ---- the notes the owner took (RULINGS-gate-2.md, NOTE) ----

test('A2-N1: the freeze\'s fix stands: tauri-runtime-wry is built without tracing (Cargo.lock)', async () => {
  const lock = readFileSync(resolve(__dirname, '../../src-tauri/Cargo.lock'), 'utf8');
  const blocks = lock.split(/\r?\n\[\[package\]\]\r?\n/).filter((b) => /^name = "tauri-runtime-wry"$/m.test(b));
  expect(blocks.length, 'tauri-runtime-wry not in Cargo.lock').toBeGreaterThan(0);
  for (const b of blocks) {
    const deps = /dependencies = \[([\s\S]*?)\]/.exec(b)?.[1] ?? '';
    expect(deps, 'tauri-runtime-wry built with tracing: eval_script waits on the main thread (gate 1, A-M1)').not.toMatch(/"tracing[ "]/);
  }
});

test('B2-N1: focus stays on Allow when the question\'s folder line goes, and on Read it again when the other elements line goes', async ({ page }) => {
  const twin = world({ id: 'w-twin', folder: 'C:\\Other\\Moppetopia' });
  await open(page, state({ worlds: [world({ problems: 1 }), twin], questions: [q('q1', CC)] }), [conn('a1', CC, 'connected', at(9, 0)), problem('not_json', 'elements/character/x.json', at(9, 1))]);
  await expect(page.locator('[data-q="q1"] .qf')).toHaveCount(1);
  await page.evaluate(() => { const b = document.querySelector('[data-q="q1"] [data-a="allow"]') as HTMLElement; b.focus(); (window as unknown as { __was: Element }).__was = b; });
  await event(page, { kind: 'world', gone: 'w-twin' });
  await expect(page.locator('[data-q="q1"] .qf')).toHaveCount(0);
  expect(await page.evaluate(() => document.activeElement === (window as unknown as { __was: Element }).__was), 'Allow made again: focus moved').toBe(true);
  await expect(page.locator('.stand .sub')).toHaveCount(1);
  await page.evaluate(() => { const b = document.querySelector('.stand [data-a="reread"]') as HTMLElement; b.focus(); (window as unknown as { __was: Element }).__was = b; });
  await event(page, { kind: 'world', world: world({ problems: 1, elements: null }) });
  await expect(page.locator('.stand .sub')).toHaveCount(0);
  expect(await page.evaluate(() => document.activeElement === (window as unknown as { __was: Element }).__was), 'Read it again made again: focus moved').toBe(true);
});

test('B2-N2: an earlier press\'s answer is drawn when the pointer comes up, not while another press is down', async ({ page }) => {
  await open(page, state({ attachments: [att('a1', CC)] }));
  await delay(page, 'panel_connect', 600);
  await fixed(page, 'panel_connect', { client: 'codex', found: true, connected: true, changed: true, by: 'file', where: null, restart: true, copy: null });
  await page.locator('[data-a="ccopen"]').first().click();
  await page.locator('[data-a="ccask"][data-v="codex"]').click();
  await page.locator('[data-a="ccyes"]').click();
  await expect(page.locator('[data-a="ccyes"]')).toHaveAttribute('aria-busy', 'true');
  // another press held down while the Connect's answer lands
  const r = page.locator('[data-row="a1"] .arow');
  const box = (await r.boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(900);
  expect(await page.locator('[data-a="ccyes"]').count(), 'the answer redrew the panel under a press held down').toBe(1);
  await expect(page.locator('[data-a="ccyes"]')).toHaveAttribute('aria-busy', 'true');
  await page.mouse.up();
  await expect(page.locator('.cco')).toHaveCount(1);
  await expect(page.locator('[data-row="a1"] .arow')).toHaveAttribute('aria-expanded', 'true');
});

test('B2-N3: the scroll the page adds for an arriving question is not the person\'s: no freeze, no <n> new', async ({ page }) => {
  const lines: unknown[] = [];
  for (let i = 0; i < 80; i++) lines.push(read('a1', CC, 'get_me', {}, at(9, i % 60), ans(at(9, i % 60))));
  await open(page, state({ attachments: [att('a1', CC)] }), lines, 1280, 700);
  await event(page, { kind: 'question', question: q('q1', 'Codex', { name: 'codex-mcp-client' }) });
  await expect(page.locator('[data-q="q1"]')).toHaveCount(1);
  expect(await page.evaluate(() => document.getElementById('pscroll')!.scrollTop), 'the page added no scroll (the plant needs it)').toBeGreaterThan(2);
  await page.waitForTimeout(100);
  await line(page, arriving(900));
  await expect(page.locator('.re[data-n="900"]'), 'the record froze').toHaveCount(1);
  await expect(page.locator('.newn')).toHaveCount(0);
  // the person scrolls for themselves: then it is theirs, and a line arriving is counted
  await page.evaluate(() => { const el = document.getElementById('pscroll')!; el.scrollTop += 400; el.dispatchEvent(new Event('scroll')); });
  await page.waitForTimeout(100);
  await line(page, arriving(901));
  await expect(page.locator('.newn')).toHaveText('1 new');
});

test('B2-N4: an empty record under All says nothing; a filter that hides every line says so, with Show all', async ({ page }) => {
  await open(page, state({ attachments: [att('a1', CC)] }));
  await page.waitForTimeout(150);
  await expect(page.locator('.emptyrec')).toHaveCount(0);
  await line(page, conn('a1', CC, 'connected', at(9, 0)));
  await page.locator('.seg [data-v="read"]').click();
  await expect(page.locator('.emptyrec .t')).toHaveText('Nothing here matches.');
  const all = page.locator('.emptyrec [data-a="filter"][data-v="all"]');
  await expect(all).toHaveText('Show all');
  await all.click();
  await expect(page.locator('.seg [data-v="all"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.emptyrec')).toHaveCount(0);
});
