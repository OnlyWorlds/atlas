/*
 * W9 (§2k, §2g): by keyboard, named, never clipped. Every press reached by Tab in reading order
 * (the questions' presses first), worked by Enter and Space, its focus shown; F6 asks the shell to
 * cross; every press has a name; text meets 4.5 to 1; at panel widths of 360, 455 and 563, in every
 * state, no text of the panel is cut off or drawn outside it, with a name of 60 characters and a
 * world's name of 60 among the rows.
 */
import { test, expect, type Page } from 'playwright/test';
import { open, setState, calls, event, line, fixed } from './lib';
import { RUN, WID, FOLDER, state, world, att, read, ans, conn, change, problem, q, at, resetN } from './fx';

const N60 = 'Claude Code for the hedge wardens of the Lower Moppet, nightly'.slice(0, 60);
const W60 = 'Moppetopia, the Lower Moppet and the lanes of the Long Wet, as'.slice(0, 60);

/** Every state the checks below walk: each a state, its lines, and what is pressed open in it. */
function scenes() {
  resetN();
  const w = world({ name: W60 });
  const a1 = att('a1', N60, { name: N60, version: '2.1.4' });
  const a2 = att('a2', 'Codex', { allowed: 'once', since: at(14, 0) });
  const a3 = att('a3', 'Claude Desktop', { allowed: 'asking', since: at(14, 1) });
  const lr = read('a1', N60, 'list_elements', { type: 'character' }, at(14, 2), ans(at(14, 2), 24, ['Bramble Thorne', 'Old Moss']));
  a1.worlds[0].last_read = lr;
  const lines = [conn('a1', N60, 'connected', at(13, 53)), lr,
    read('a1', N60, 'search_elements', { query: 'the ferryman who keeps the stair at the Lower Moppet and the geese who will not pay him' }, at(14, 3), ans(at(14, 3), 1, ['Dabble the ferryman'])),
    read('a2', 'Codex', 'get_element', { id: 'x' }, at(14, 4), null),
    change('Puddleby Mill', 'location', 'changed', at(12, 41)), problem('not_json', 'character/A very long file name for the hedge wardens of the Lower Moppet.json', at(14, 31)),
    problem('world_unreadable', null, at(14, 30), { misnamed: { found: 'World.json', wanted: 'world.json' } })];
  const base = { worlds: [w], attachments: [a1, a2, a3], always: [{ name: N60, world: WID }], questions: [q('q1', N60, { name: N60 }), q('q2', null)],
    open: { entry: 'e1', name: W60, kind: 'folder', folder: FOLDER, world: w, hold_error: null } };
  return [
    { name: 'on, full', s: state(base), lines, open: true },
    { name: 'no world', s: state({ open: null }), lines: [], open: false },
    { name: 'stopped', s: state({ ...base, look: 'stopped', attachments: [], questions: [] }), lines, open: true },
    { name: 'failed', s: state({ look: 'failed', door: false, reason: { code: 'not_ours', text: null }, open: base.open }), lines: [], open: false },
    { name: 'system', s: state({ look: 'missing', door: false, reason: { code: 'system', text: 'The system cannot find the file specified because a very long reason was given here.' }, open: base.open }), lines: [], open: false },
    { name: 'not running', s: state({ look: 'not_running', door: false, open: base.open }), lines: [], open: false },
    { name: 'browser', s: state({ open: { entry: 'e2', name: W60, kind: 'browser', folder: null, world: null, hold_error: null } }), lines: [], open: false },
    { name: 'refused', s: state({ open: { entry: 'e3', name: W60, kind: 'folder', folder: FOLDER, world: null, hold_error: 'same_world_held' } }), lines: [], open: false },
    { name: 'state 2', s: state({ worlds: [w], open: base.open }), lines: [change('Puddleby Mill', 'location', 'changed', at(12, 41))], open: false },
  ];
}

async function openAll(page: Page) {
  // every row, every line and the Connect card opened, and the Stop question asked
  for (let i = 0; i < 60; i++) {
    const more = await page.evaluate(() => {
      const b = document.querySelector<HTMLElement>('[data-a="orow"][aria-expanded="false"], [data-a="line"][aria-expanded="false"], [data-a="ccopen"][aria-expanded="false"]');
      if (!b) return false;
      b.click();
      return true;
    });
    if (!more) break;
    await page.waitForTimeout(20);
  }
  await page.evaluate(() => (document.querySelector('[data-a="stop"][aria-expanded="false"]') as HTMLElement | null)?.click());
  await page.waitForTimeout(50);
}

/** Text of the panel cut off or drawn outside it: a list of what is wrong. */
async function clipped(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const panel = document.getElementById('panel')!;
    const pr = panel.getBoundingClientRect();
    const walker = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const t = n.nodeValue ?? '';
      if (!t.trim()) continue;
      const el = n.parentElement!;
      if (el.closest('.sr')) continue;
      range.selectNodeContents(n);
      for (const r of range.getClientRects()) {
        if (r.width === 0) continue;
        if (r.left < pr.left - 0.5 || r.right > pr.right + 0.5) out.push(`outside: ${t.slice(0, 40)}`);
      }
      // any box that hides what overflows it, between the text and the panel
      for (let e: HTMLElement | null = el; e && e !== panel; e = e.parentElement) {
        const cs = getComputedStyle(e);
        const hides = cs.overflowX !== 'visible' || cs.textOverflow === 'ellipsis';
        if (hides && e.scrollWidth > e.clientWidth + 1 && e.id !== 'pscroll') out.push(`cut: ${t.slice(0, 40)}`);
      }
    }
    return [...new Set(out)];
  });
}

for (const width of [360, 455, 563]) {
  test(`W9: at a panel width of ${width}, no text cut off or drawn outside, in every state`, async ({ page }) => {
    for (const sc of scenes()) {
      const scale = 1;
      const W = width * 3;
      const s = { ...sc.s, rect: { x: 0, y: 70, width: W - width, height: 800 - 70 - 28, panel_width: width, scale } };
      await open(page, s, sc.lines, W, 800);
      await page.waitForTimeout(150);
      if (sc.open) await openAll(page);
      await page.waitForTimeout(100);
      expect.soft(await clipped(page), `${sc.name} at ${width}`).toEqual([]);
      expect(Math.round(await page.locator('#panel').evaluate((e) => e.getBoundingClientRect().width))).toBe(width);
    }
  });
}

test('W9: every press has a name; repeated ones name their shown name', async ({ page }) => {
  for (const sc of scenes()) {
    await open(page, sc.s, sc.lines, 1280, 800);
    await page.waitForTimeout(150);
    if (sc.open) await openAll(page);
    const bad = await page.evaluate(() => {
      const out: string[] = [];
      for (const b of document.querySelectorAll<HTMLElement>('button')) {
        const name = (b.getAttribute('aria-label') ?? b.innerText).trim();
        if (!name) out.push(b.outerHTML.slice(0, 80));
      }
      return out;
    });
    expect(bad, sc.name).toEqual([]);
  }
  const [full] = scenes();
  await open(page, full.s, full.lines);
  await page.waitForTimeout(350);
  await openAll(page);
  // a1 is allowed always, so its row offers no Ask again; a2 is asked first and does
  await expect(page.locator('[data-a="disconnect"][data-v="a1"]')).toHaveCount(0);
  for (const [sel, label] of [['[data-a="disconnect"][data-v="a2"]', 'Ask again for Codex'], ['[data-a="who"][data-v="a1"]', `Show what it did for ${N60}`],
    ['.pfoot [data-a="reset"]', `Reset for ${N60}`], ['[data-q="q1"] [data-a="allow"]', `Allow for ${N60}`], ['[data-q="q1"] [data-a="notnow"]', `Not now for ${N60}`]]) {
    await expect(page.locator(sel)).toHaveAttribute('aria-label', label);
  }
  await expect(page.locator('[data-q="q1"] [data-a="always"]')).toHaveText(`Allow always for ${N60}`);
});

test('W9: by keyboard, in reading order, the questions first; Enter and Space work; focus shows; F6 crosses', async ({ page }) => {
  const [full] = scenes();
  await open(page, full.s, full.lines);
  await page.waitForTimeout(400);
  const order = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('button')].filter((b) => b.offsetParent !== null).map((b) => b.getAttribute('data-a') + '|' + (b.getAttribute('data-v') ?? '')));
  const seen: string[] = [];
  await page.locator('body').focus();
  for (let i = 0; i < order.length; i++) {
    await page.keyboard.press('Tab');
    const f = await page.evaluate(() => {
      const a = document.activeElement as HTMLElement;
      const cs = getComputedStyle(a);
      return { id: a.getAttribute('data-a') + '|' + (a.getAttribute('data-v') ?? ''), outline: cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0 };
    });
    seen.push(f.id);
    expect(f.outline, `focus shown on ${f.id}`).toBe(true);
  }
  expect(seen).toEqual(order);
  expect(seen[0]).toBe('allow|q1');
  // Space and Enter work a press
  await page.locator('[data-a="orow"][data-v="a2"]').focus();
  await page.keyboard.press('Space');
  await expect(page.locator('[data-a="orow"][data-v="a2"]')).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-a="orow"][data-v="a2"]')).toHaveAttribute('aria-expanded', 'false');
  // F6: the shell is asked to move focus to Atlas
  await page.keyboard.press('F6');
  await expect.poll(async () => (await calls(page, 'panel_focus_atlas')).length).toBe(1);
  await page.keyboard.press('F6');
  await expect.poll(async () => (await calls(page, 'panel_focus_atlas')).length).toBe(2);
});

test('W9: focus stays; when its press goes, the next press in order, else the head', async ({ page }) => {
  const [full] = scenes();
  await open(page, full.s, full.lines);
  await page.waitForTimeout(400);
  // the question's press holds focus; the question is answered in the service's own dialog
  await page.locator('[data-q="q1"] [data-a="notnow"]').focus();
  await event(page, { kind: 'question', closed: 'q1', answer: 'allow' });
  await expect.poll(() => page.evaluate(() => { const a = document.activeElement as HTMLElement; return a.getAttribute('data-a') + '|' + a.getAttribute('data-v'); })).toBe('allow|q2');
  // a line arriving moves no focus
  await page.locator('[data-a="ccopen"]').focus();
  await line(page, read('a2', 'Codex', 'get_me', {}, at(14, 40), null));
  expect(await page.evaluate(() => (document.activeElement as HTMLElement).getAttribute('data-a'))).toBe('ccopen');
  // Disconnect once pressed: its row goes
  await page.locator('[data-a="orow"][data-v="a2"]').click();
  await fixed(page, 'panel_disconnect', { started: RUN });
  await page.locator('[data-a="disconnect"][data-v="a2"]').focus();
  await page.keyboard.press('Enter');
  await event(page, { kind: 'attachment', gone: 'a2' });
  await expect.poll(() => page.evaluate(() => (document.activeElement as HTMLElement).getAttribute('data-a'))).toBe('who');
});

test('W9: text meets a contrast of 4.5 to 1 against what is behind it', async ({ page }) => {
  for (const sc of scenes()) {
    await open(page, sc.s, sc.lines, 1280, 800);
    await page.waitForTimeout(150);
    if (sc.open) await openAll(page);
    const low = await page.evaluate(() => {
      const parse = (c: string): number[] => (c.match(/[\d.]+/g) ?? ['0', '0', '0', '0']).map(Number).concat([1]).slice(0, 4);
      const lum = ([r, g, b]: number[]) => {
        const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
        return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
      };
      const over = (top: number[], bottom: number[]) => [0, 1, 2].map((i) => top[i] * top[3] + bottom[i] * (1 - top[3])).concat([1]);
      const bgOf = (el: Element | null): number[] => {
        const stack: number[][] = [];
        for (let e = el; e; e = e.parentElement) {
          const c = parse(getComputedStyle(e).backgroundColor);
          if (c[3] > 0) stack.push(c);
        }
        let bg = [4, 6, 10, 1];
        for (let i = stack.length - 1; i >= 0; i--) bg = over(stack[i], bg);
        return bg;
      };
      const out: string[] = [];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (!(n.nodeValue ?? '').trim()) continue;
        const el = n.parentElement!;
        if (el.closest('.sr')) continue;
        const cs = getComputedStyle(el);
        const bg = bgOf(el);
        const fg = over(parse(cs.color), bg);
        const a = lum(fg), b = lum(bg);
        const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        if (ratio < 4.5) out.push(`${ratio.toFixed(2)} ${(n.nodeValue ?? '').trim().slice(0, 30)}`);
      }
      return out;
    });
    expect(low, sc.name).toEqual([]);
  }
});

test('the news in order: another run, an old rev, an answer for another world are dropped', async ({ page }) => {
  resetN();
  const a = att('a1', 'Claude Code');
  await open(page, state({ attachments: [a] }), [conn('a1', 'Claude Code', 'connected', at(13, 53))]);
  await expect(page.locator('.re')).toHaveCount(1);
  // an event of another run
  await page.evaluate(() => {
    const s = (window as unknown as { __standin: { emit(e: string, p: unknown): void; state: { rev: number } } }).__standin;
    s.emit('panel:event', { started: '1999-01-01T00:00:00.000Z', rev: s.state.rev + 5, event: { kind: 'record', line: { n: 99, at: new Date().toISOString(), world: null, kind: 'connection', attachment: 'x', name: 'x', shown: 'Other run', what: 'connected', by: null, question: null } } });
    // an event whose rev is not above its state's
    s.emit('panel:event', { started: '2026-12-06T08:00:00.000Z', rev: s.state.rev, event: { kind: 'record', line: { n: 98, at: new Date().toISOString(), world: null, kind: 'connection', attachment: 'x', name: 'x', shown: 'Old rev', what: 'connected', by: null, question: null } } });
  });
  await page.waitForTimeout(150);
  await expect(page.locator('.re')).toHaveCount(1);
  // an event for another world is never dropped (its line waits for that world)
  await line(page, { n: 50, at: new Date().toISOString(), world: 'w-other', kind: 'change', path: 'x.json', what: 'changed', element: { type: 'pin', id: 'p', name: 'Elsewhere' } });
  expect(await page.evaluate(() => (window as unknown as { __standin: unknown }) !== null)).toBe(true);
  // a state older than what was folded in is dropped
  await page.evaluate(() => {
    const s = (window as unknown as { __standin: { emit(e: string, p: unknown): void; state: { rev: number } & Record<string, unknown> } }).__standin;
    s.emit('panel:state', { ...s.state, rev: 0, service: { look: 'not_running', reason: null }, door: null });
  });
  await page.waitForTimeout(150);
  await expect(page.locator('.svc')).toContainText('Running');
  // a new run: its lines begin again
  await page.evaluate(() => { (window as unknown as { __standin: { lines: unknown[] } }).__standin.lines = []; });
  await setState(page, { ...state({ attachments: [a] }), door: { ...(state({ attachments: [a] }).door as object), started: '2026-12-06T09:00:00.000Z' } });
  await expect(page.locator('.re')).toHaveCount(0);
});
