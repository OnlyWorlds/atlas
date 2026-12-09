/*
 * Code gate 1's findings on the app's page, each a plant of its own: a check that read red on
 * 46797047 (the branch as the gate read it), then green with the finding fixed. Each test is named
 * by its finding (RULINGS-gate-1.md); `npm run test:window -- gate1 -g "B-M1"` runs one.
 */
import { test, expect, type Page } from 'playwright/test';
import { open, text, setState, event, line, fixed, delay, calls } from './lib';
import { RUN, WID, FOLDER, state, world, att, read, ans, conn, change, problem, q, at, resetN } from './fx';

test.beforeEach(() => resetN());

const CC = 'Claude Code';
const BID = 'w-bramblewick';
const BFOLDER = 'C:\\Worlds\\Bramblewick';
const B = () => world({ id: BID, name: 'Bramblewick', folder: BFOLDER });
const openB = () => ({ entry: 'e2', name: 'Bramblewick', kind: 'folder', folder: BFOLDER, world: B(), hold_error: null });

async function readsCount(page: Page) {
  return (await page.locator('.seg [data-v="read"] .n').innerText()).trim();
}
/** Scrolls the panel to its end until the Reads count reads `want` (or the time runs out). */
async function scrollToEnd(page: Page, want: string, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    await page.evaluate(() => { const el = document.getElementById('pscroll')!; el.scrollTop = el.scrollHeight; el.dispatchEvent(new Event('scroll')); });
    if ((await readsCount(page)) === want) return;
    await page.waitForTimeout(80);
  }
}

test('B-M1: after a world switch, the new world\'s older lines are read as the person scrolls down', async ({ page }) => {
  const lines: unknown[] = [];
  // world A, quiet: 250 reads (n 1 to 250); world B, busy: 401 reads (n 251 to 651)
  for (let i = 0; i < 250; i++) lines.push(read('a1', CC, 'get_me', {}, at(9, 0, 0, i % 60), ans(at(9, 0)), { world: WID }));
  for (let i = 0; i < 401; i++) lines.push(read('a1', CC, 'get_me', {}, at(10, 0, 0, i % 60), ans(at(10, 0)), { world: BID }));
  await open(page, state({ worlds: [world(), B()] }), lines);
  await expect.poll(() => readsCount(page)).toBe('200+');
  await scrollToEnd(page, '250');
  expect(await readsCount(page)).toBe('250');
  // the person switches to B in Atlas: B's newest 200, then its older 201 as they scroll
  await setState(page, state({ worlds: [world(), B()], open: openB() }));
  await expect.poll(() => readsCount(page)).toBe('200+');
  await page.evaluate(() => { const el = document.getElementById('pscroll')!; el.scrollTop = 0; });
  await scrollToEnd(page, '401');
  expect(await readsCount(page), 'B\'s lines under its newest 200 were never read').toBe('401');
});

function today(n: number) {
  const out: unknown[] = [];
  for (let i = 0; i < n; i++) out.push(read('a1', CC, 'get_me', {}, at(9, i % 60), ans(at(9, i % 60))));
  return out;
}
function arriving(n: number) {
  const t = new Date().toISOString();
  return { n, at: t, world: WID, kind: 'read', attachment: 'a1', name: 'claude-code', shown: CC, tool: 'get_me', arguments: {}, uri: null, answered: null };
}

test('B-M2: focus on a record line\'s press stays there when a new line arrives above it', async ({ page }) => {
  const a = att('a1', CC);
  await open(page, state({ attachments: [a] }), today(20));
  const key = await page.locator('.re [data-a="line"]').nth(3).getAttribute('data-v');
  await page.evaluate((k) => { const b = document.querySelector(`.re [data-a="line"][data-v="${k}"]`) as HTMLElement; b.focus(); (window as unknown as { __was: Element }).__was = b; }, key);
  await line(page, arriving(500));
  await expect(page.locator('.re[data-n="500"]')).toHaveCount(1);
  const still = await page.evaluate(() => document.activeElement === (window as unknown as { __was: Element }).__was && document.activeElement !== document.body);
  expect(still, 'focus went to the page\'s body').toBe(true);
});

test('B-M2: 100 presses of a record line, each with a line arriving while the pointer is down: 100 land', async ({ page }) => {
  const a = att('a1', CC);
  await open(page, state({ attachments: [a] }), today(30));
  await page.evaluate(() => {
    const w = window as unknown as { __clicks: number };
    w.__clicks = 0;
    document.addEventListener('click', (e) => { if ((e.target as HTMLElement).closest('[data-a="line"]')) w.__clicks++; }, true);
  });
  const b = page.locator('.re [data-a="line"]').nth(4);
  const box = (await b.boundingBox())!;
  for (let i = 0; i < 100; i++) {
    await page.mouse.move(box.x + 30, box.y + box.height / 2);
    await page.mouse.down();
    await line(page, arriving(1000 + i));
    await page.waitForTimeout(5);
    await page.mouse.up();
    await page.waitForTimeout(5);
  }
  expect(await page.evaluate(() => (window as unknown as { __clicks: number }).__clicks)).toBe(100);
});

test('B-M2: presses of the Connect card\'s, each with the reading lead going while the pointer is down: all land', async ({ page }) => {
  const a = att('a1', CC);
  await open(page, state({ attachments: [a], worlds: [world({ state: 'reading' })] }), today(5));
  await page.locator('[data-a="ccopen"]').first().click();
  await expect(page.locator('[data-a="ccask"][data-v="codex"]')).toBeVisible();
  let landed = 0;
  for (let i = 0; i < 20; i++) {
    // the lead box back (the world reading again), then gone while the press is down
    await event(page, { kind: 'world', world: world({ state: 'reading' }) });
    await expect(page.locator('.wstate')).toHaveCount(1);
    const p = page.locator('[data-a="ccask"][data-v="codex"]');
    const box = (await p.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await event(page, { kind: 'world', world: world({ state: 'ready' }) });
    await page.waitForTimeout(5);
    await page.mouse.up();
    // the press landed when its question is drawn (the draw follows within a few milliseconds)
    if (await expect(page.locator('.ccq')).toHaveCount(1, { timeout: 1000 }).then(() => true, () => false)) landed++;
    // Cancel, for the next press
    if ((await page.locator('[data-a="ccno"]').count()) === 1) await page.locator('[data-a="ccno"]').click();
  }
  expect(landed).toBe(20);
});

test('B-M3: a question arriving moves nothing under the pointer: the growth taken by the scroll', async ({ page }) => {
  const a = att('a1', CC, { allowed: 'once' }); // asked first: its row offers the press (Ask again)
  await open(page, state({ attachments: [a] }), today(80), 1280, 700);
  await page.locator('[data-row="a1"] .arow').click();
  const d = page.locator('[data-a="disconnect"]');
  const box = (await d.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await event(page, { kind: 'question', question: q('q1', 'Codex', { name: 'codex-mcp-client' }) });
  await expect(page.locator('[data-q="q1"]')).toHaveCount(1);
  await page.waitForTimeout(50);
  const after = (await d.boundingBox())!;
  expect(Math.abs(after.y - box.y), 'the press under the pointer moved').toBeLessThanOrEqual(1);
});

test('B-M3: where the scroll cannot take it, the question is drawn when the pointer comes up, and the press lands', async ({ page }) => {
  const a = att('a1', CC, { allowed: 'once' }); // asked first: its row offers the press (Ask again)
  await open(page, state({ attachments: [a] }), today(2), 1280, 1000);
  await fixed(page, 'panel_disconnect', { started: RUN });
  await page.locator('[data-row="a1"] .arow').click();
  const d = page.locator('[data-a="disconnect"]');
  const box = (await d.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await event(page, { kind: 'question', question: q('q1', 'Codex', { name: 'codex-mcp-client' }) });
  await page.waitForTimeout(80);
  const during = (await d.boundingBox())!;
  expect(Math.abs(during.y - box.y), 'the press under the pointer moved while it was down').toBeLessThanOrEqual(1);
  await page.mouse.up();
  await expect(page.locator('[data-q="q1"]')).toHaveCount(1);
  expect((await calls(page, 'panel_disconnect')).length, 'the press did not land').toBe(1);
});

test('B-M4: a Start with no door that worked says nothing of failing; one whose verb reads stopped says it, until the look changes', async ({ page }) => {
  await open(page, state({ look: 'stopped', door: false }));
  // the shell's answer: the state as it stands (still stopped, the door not found yet), and the verb's own answer
  await fixed(page, 'panel_start', { ...state({ look: 'stopped', door: false }), rev: 5, verb: 'on' });
  await page.locator('[data-a="start"]').click();
  await page.waitForTimeout(300);
  expect(await text(page)).not.toContain('The service did not start, so it is still stopped. Try again.');
  await fixed(page, 'panel_start', { ...state({ look: 'stopped', door: false }), rev: 6, verb: 'stopped' });
  await page.locator('[data-a="start"]').click();
  await expect.poll(() => text(page)).toContain('The service did not start, so it is still stopped. Try again.');
  // the next state whose look differs takes it away
  await page.evaluate((st) => (window as unknown as { __standin: { setState(x: unknown): void } }).__standin.setState(st), { ...state(), rev: 9 });
  await expect.poll(() => text(page)).not.toContain('The service did not start, so it is still stopped. Try again.');
});

test('B-M5: the open world\'s id gone and back (a new subscription) keeps the rows the person opened and their narrowing', async ({ page }) => {
  const a = att('a1', CC);
  const s = state({ attachments: [a] });
  await open(page, s, today(10));
  await page.locator('[data-row="a1"] .arow').click();
  await page.locator('[data-a="who"][data-v="a1"]').click();
  await expect(page.locator('.rec-h')).toContainText('What Claude Code did');
  // the shell subscribes again: the same entry; a world held again
  await setState(page, { ...s, open: { ...(s.open as object), world: null } });
  await setState(page, s);
  await page.waitForTimeout(150);
  await expect(page.locator('[data-row="a1"] .arow')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('.rec-h')).toContainText('What Claude Code did');
});

test('B-M6: while stopped, every row reads Cut off, one that disconnected before the stop too', async ({ page }) => {
  const a1 = att('a1', 'Codex', { since: at(11, 0) });
  const a2 = att('a2', CC, { since: at(11, 10) });
  await open(page, state({ attachments: [a1, a2] }), [conn('a1', 'Codex', 'connected', at(11, 0)), conn('a2', CC, 'connected', at(11, 10))]);
  // Codex disconnects itself; then the person presses Stop
  await line(page, conn('a1', 'Codex', 'disconnected', at(11, 24), 'itself'));
  await event(page, { kind: 'attachment', gone: 'a1' });
  await event(page, { kind: 'service', state: 'stopped' });
  await line(page, conn('a2', CC, 'disconnected', at(11, 30), 'service'));
  await event(page, { kind: 'attachment', gone: 'a2' });
  await expect.poll(() => text(page, '.rows')).toContain('Cut off');
  const rows = await page.locator('.ar .aw').allInnerTexts();
  expect(rows, 'a row not Cut off while stopped').toEqual(['Cut off', 'Cut off']);
  // the stopped box names only the one the stop cut off
  await expect(page.locator('.wstate')).toContainText('Claude Code is cut off from its OnlyWorlds tools.');
});

test('B-S1: an event that arrives before the first state is kept and folded after it', async ({ page }) => {
  await page.addInitScript(([qq]) => {
    Object.defineProperty(window, '__standin', {
      configurable: true,
      get() { return (this as unknown as { __s: unknown }).__s; },
      set(v: { state: { rev: number }; answer: Record<string, unknown>; event(e: unknown): void }) {
        (this as unknown as { __s: unknown }).__s = v;
        v.answer.panel_state = async () => {
          // the state as read before the shell folded the event; the event sent before the answer arrives
          const snap = JSON.parse(JSON.stringify(v.state));
          setTimeout(() => v.event({ kind: 'question', question: qq }), 0);
          await new Promise((r) => setTimeout(r, 300));
          return snap;
        };
      },
    });
  }, [q('q1', CC)] as const);
  await open(page, state());
  await expect.poll(() => text(page), { message: 'the question sent before the first state was lost' }).toContain('Claude Code wants to read Moppetopia.');
});

test('B-S2: a world switched while a record read is in flight: the new world\'s record is read', async ({ page }) => {
  const lines = [read('a1', CC, 'get_me', {}, at(9, 0), ans(at(9, 0)), { world: WID }), read('a1', CC, 'list_worlds', {}, at(9, 5), ans(at(9, 5)), { world: BID })];
  await page.addInitScript(() => {
    Object.defineProperty(window, '__standin', {
      configurable: true,
      get() { return (this as unknown as { __s: unknown }).__s; },
      set(v: { delay: Record<string, number> }) { (this as unknown as { __s: unknown }).__s = v; v.delay.panel_record = 700; },
    });
  });
  await open(page, state({ worlds: [world(), B()] }), lines);
  // A's read is in flight: the person switches to B
  await setState(page, state({ worlds: [world(), B()], open: openB() }));
  await expect.poll(() => text(page), { timeout: 4000, message: 'B\'s record never read' }).toContain('Claude Code listed the worlds');
});

test('B-S3: with the open world\'s id not known, no foot is drawn', async ({ page }) => {
  const s = state({ look: 'stopped', always: [{ name: 'claude-code', world: WID }] });
  await open(page, { ...s, open: { ...(s.open as object), world: null } });
  await expect(page.locator('.wstate')).toContainText('Stopped.');
  await page.waitForTimeout(100);
  const t = await text(page);
  expect(t).not.toContain('No AI is allowed always: each is asked when it first connects.');
  expect(t).not.toContain('Allowed always:');
});

test('A-S3: Reset is never sent without a world', async ({ page }) => {
  const s = state({ always: [{ name: 'claude-code', world: WID }] });
  await open(page, s, [change('Mill', 'location', 'changed', at(9, 0))]);
  await expect(page.locator('.pfoot [data-a="reset"]')).toHaveCount(1);
  // a state with the world unknown arrives, and the press is taken in the same moment
  await page.evaluate((st) => {
    const w = window as unknown as { __standin: { state: { rev: number }; setState(x: unknown): void } };
    const b = document.querySelector('.pfoot [data-a="reset"]') as HTMLElement;
    w.__standin.setState({ ...(st as object), rev: w.__standin.state.rev + 1 });
    b.click();
  }, { ...s, open: { ...(s.open as object), world: null } });
  await page.waitForTimeout(200);
  const sent = await calls(page, 'panel_allow_reset');
  expect(sent.filter((c) => !c.args.world), 'a Reset sent with no world').toEqual([]);
});

test('B-S4: the program missing: its sentence once, though a press answered missing', async ({ page }) => {
  await open(page, state({ look: 'missing', door: false, reason: { code: 'system', text: 'The system cannot find the file specified.' } }));
  await fixed(page, 'panel_setup', { __error: { code: 'missing' } });
  await page.locator('[data-a="ccopen"]').first().click();
  await page.locator('[data-a="copysetup"]').click();
  await page.waitForTimeout(200);
  const t = await text(page);
  expect(t.split("The service's program is missing, so OnlyWorlds cannot connect an AI here.").length - 1).toBe(1);
});

test('B-S5: Show the file failing for another reason says nothing; refused as not held, it says so', async ({ page }) => {
  await open(page, state({ worlds: [world({ problems: 1 })] }), [conn('a1', CC, 'connected', at(9, 0)), problem('not_json', 'elements/character/x.json', at(9, 1))]);
  await expect(page.locator('[data-a="showfile"]')).toHaveCount(1);
  await fixed(page, 'panel_show_file', { __error: { code: 'not_shown' } });
  await page.locator('[data-a="showfile"]').click();
  await page.waitForTimeout(200);
  expect(await text(page)).not.toContain('That file is not in a world OnlyWorlds holds, so it cannot be shown.');
  await fixed(page, 'panel_show_file', { __error: { code: 'not_held' } });
  await page.locator('[data-a="showfile"]').click();
  await expect.poll(() => text(page)).toContain('That file is not in a world OnlyWorlds holds, so it cannot be shown.');
});

test('B-S6: state 2\'s changes of the day are drawn at most 500 at a time', async ({ page }) => {
  const lines: unknown[] = [];
  const day0 = new Date();
  day0.setHours(0, 30, 0, 0);
  for (let i = 0; i < 800; i++) {
    const t = new Date(day0.getTime() + i * 3000).toISOString();
    lines.push(change('Place ' + i, 'location', 'changed', t));
  }
  await open(page, state(), lines);
  await expect(page.locator('.teach')).toHaveCount(1);
  // the person scrolls down the day's changes: older ones are read as they go
  let most = 0;
  for (let k = 0; k < 40; k++) {
    await page.evaluate(() => { const el = document.getElementById('pscroll')!; el.scrollTop = el.scrollHeight; el.dispatchEvent(new Event('scroll')); });
    await page.waitForTimeout(80);
    most = Math.max(most, await page.locator('#pscroll .re').count());
  }
  expect(await page.evaluate(() => (window as unknown as { __standin: { calls: Array<{ cmd: string }> } }).__standin.calls.filter((c) => c.cmd === 'panel_record').length)).toBeGreaterThan(3);
  expect(most).toBeLessThanOrEqual(500);
});

test('B-S6: standing problems are drawn at most 500 at a time', async ({ page }) => {
  const lines: unknown[] = [conn('a1', CC, 'connected', at(8, 0))];
  for (let i = 0; i < 800; i++) lines.push(problem('not_json', `elements/character/c${i}.json`, at(9, i % 60)));
  await open(page, state({ worlds: [world({ problems: 800 })] }), lines);
  await expect.poll(() => page.locator('#pscroll .re.stand').count()).toBeGreaterThan(0);
  await page.waitForTimeout(200);
  expect(await page.locator('#pscroll .re').count()).toBeLessThanOrEqual(500);
});

// ---- the notes the owner took (RULINGS-gate-1.md, NOTE): checks of what each asks ----

test('B-N1: a new run: a line opened by its number in the old run is not drawn open', async ({ page }) => {
  const lines = [conn('a1', CC, 'connected', at(9, 0)), read('a1', CC, 'get_me', {}, at(9, 1), ans(at(9, 1)))];
  await open(page, state({ attachments: [att('a1', CC)] }), lines);
  await page.locator('.re [data-a="line"]').first().click();
  await expect(page.locator('.re .det')).toHaveCount(1);
  resetN();
  await page.evaluate((l) => { (window as unknown as { __standin: { lines: unknown[] } }).__standin.lines = l as unknown[]; }, [conn('a1', CC, 'connected', at(10, 0)), read('a1', CC, 'get_me', {}, at(10, 1), ans(at(10, 1)))]);
  const s = state({ attachments: [att('a1', CC)] });
  await setState(page, { ...s, door: { ...(s.door as object), started: '2026-12-06T09:00:00.000Z' } });
  await expect.poll(() => text(page)).toContain('10:01');
  await expect(page.locator('.re .det')).toHaveCount(0);
});

test('B-N2: "It named itself" cuts the name and the version each at 80', async ({ page }) => {
  const long = 'n'.repeat(90);
  await open(page, state({ questions: [q('q1', CC, { name: long, version: '2.1.4' })] }));
  const note = await text(page, '[data-q="q1"] .note');
  expect(note).toContain('n'.repeat(80) + '… 2.1.4”');
});

test('B-N3: the cut counts the characters drawn and never cuts inside an escape; astral invisibles escaped', async ({ page }) => {
  const name = 'a'.repeat(77) + '\u200B' + 'tail';
  const tag = 'Tag\u{E0041}name\u{1D173}';
  await open(page, state({ attachments: [att('a1', name), att('a2', tag, { since: at(13, 54) })] }));
  const rows = await page.locator('.ar .at b').allInnerTexts();
  expect(rows[0]).toBe('a'.repeat(77) + '…');
  expect(rows[1]).toBe('Tag\\u{E0041}name\\u{1D173}');
});

test('B-N4: a line of another kind between two changes ends their group, a standing problem too', async ({ page }) => {
  const t0 = new Date(); t0.setHours(9, 0, 0, 0);
  const iso = (ms: number) => new Date(t0.getTime() + ms).toISOString();
  const lines = [conn('a1', CC, 'connected', at(8, 0)), change('Mill', 'location', 'changed', iso(0)), problem('not_json', 'elements/character/x.json', iso(500)), change('Pond', 'location', 'changed', iso(1000))];
  await open(page, state({ worlds: [world({ problems: 1 })] }), lines);
  await expect.poll(() => text(page, '.rec')).toContain('Pond changed');
  expect(await text(page, '.rec')).toContain('Mill changed');
  expect(await text(page, '.rec')).not.toContain('2 locations changed');
});

test('B-N5: Reaches by is on every opened row, one that is asking too', async ({ page }) => {
  await open(page, state({ attachments: [att('a1', CC, { allowed: 'asking' })], questions: [q('q1', CC, { attachments: ['a1'] })] }));
  await page.locator('[data-row="a1"] .arow').click();
  await expect(page.locator('[data-row="a1"] .aopen')).toContainText('Reaches by');
  await expect(page.locator('[data-row="a1"] .aopen')).not.toContainText('May do');
});

test('B-N6: <n> new counts only the lines the chosen filter shows', async ({ page }) => {
  const lines: unknown[] = [];
  for (let i = 0; i < 80; i++) lines.push(change('Place ' + i, i % 2 ? 'location' : 'character', 'changed', at(9, i % 60)));
  lines.push(read('a1', CC, 'get_me', {}, at(9, 59), ans(at(9, 59))));
  await open(page, state({ attachments: [att('a1', CC)] }), lines, 1280, 700);
  await page.locator('.seg [data-v="change"]').click();
  await page.evaluate(() => { const el = document.getElementById('pscroll')!; el.scrollTop = 300; el.dispatchEvent(new Event('scroll')); });
  await page.waitForTimeout(100);
  const now = new Date().toISOString();
  await line(page, { n: 900, at: now, world: WID, kind: 'read', attachment: 'a1', name: 'claude-code', shown: CC, tool: 'get_me', arguments: {}, uri: null, answered: null });
  await page.waitForTimeout(150);
  await expect(page.locator('.newn')).toHaveCount(0);
  await line(page, { n: 901, at: now, world: WID, kind: 'change', path: 'location/x.json', what: 'changed', element: { type: 'location', id: 'x', name: 'New place' } });
  await expect(page.locator('.newn')).toHaveText('1 new');
});

test('B-N7: a Connect whose answer is lost with the door, or met an unlisted code, draws no empty box', async ({ page }) => {
  await open(page, state());
  await page.locator('[data-a="ccopen"]').first().click();
  for (const code of ['not_running', 'something_else']) {
    await fixed(page, 'panel_connect', { __error: { code } });
    await page.locator('[data-a="ccask"][data-v="codex"]').click();
    await page.locator('[data-a="ccyes"]').click();
    await page.waitForTimeout(150);
    await expect(page.locator('.cco')).toHaveCount(0);
  }
});

test('B-N8: a refusal\'s words under Answered are shown whole, wrapped', async ({ page }) => {
  const refusal = 'OnlyWorlds is asking whether this program may read the world, and no answer came in time, so nothing was read. Ask again when someone is at the computer.';
  const l = read('a1', CC, 'get_me', {}, at(9, 0), ans(at(9, 0), null, [], { refused: true, text: refusal }));
  await open(page, state({ attachments: [att('a1', CC)] }), [l]);
  await page.locator('.re [data-a="line"]').first().click();
  await expect(page.locator('.re .det')).toContainText(refusal);
});

test('B-N10: Claude Code or Codex changed with OnlyWorlds not in them: its own sentence', async ({ page }) => {
  await open(page, state());
  await page.locator('[data-a="ccopen"]').first().click();
  await fixed(page, 'panel_connect', { started: RUN, client: 'codex', found: true, connected: false, changed: true, by: 'file', where: null, restart: true, copy: null });
  await page.locator('[data-a="ccask"][data-v="codex"]').click();
  await page.locator('[data-a="ccyes"]').click();
  await expect.poll(() => text(page, '.cco')).toBe("Codex's settings changed, but OnlyWorlds is not in them. Look at them before you start Codex.");
});

test('B-N11: an unnamed question\'s presses are named by its world', async ({ page }) => {
  await open(page, state({ questions: [q('q1', null)] }));
  await expect(page.locator('[data-q="q1"] [data-a="allow"]')).toHaveAttribute('aria-label', 'Allow for an unnamed program, Moppetopia');
  await expect(page.locator('[data-q="q1"] [data-a="notnow"]')).toHaveAttribute('aria-label', 'Not now for an unnamed program, Moppetopia');
});

test('B-G7: an empty filter shows the mock\'s words', async ({ page }) => {
  await open(page, state({ attachments: [att('a1', CC)] }), [conn('a1', CC, 'connected', at(9, 0))]);
  await page.locator('.seg [data-v="fail"]').click();
  await expect(page.locator('.emptyrec .t')).toHaveText('No problems.');
  await page.locator('.seg [data-v="read"]').click();
  await expect(page.locator('.emptyrec .t')).toHaveText('Nothing here matches.');
});
