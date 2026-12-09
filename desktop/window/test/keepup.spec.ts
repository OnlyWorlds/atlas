/*
 * W8 (§2k): it keeps up, and takes nothing. 5,000 lines read, fifty more a second for a minute: a
 * press is shown taken inside 200 ms, the drawn lines never pass 500, the reading place holds, an
 * opened line stays open though the service has let it go, and of 100 presses of Disconnect, each
 * with a line made to arrive between the pointer going down and coming up, 100 land.
 */
import { test, expect } from 'playwright/test';
import { open, calls, fixed, delay } from './lib';
import { WID, state, att, read, ans, at, resetN, RUN } from './fx';

test('W8: 5,000 lines, fifty a second for a minute', async ({ page }) => {
  test.setTimeout(240_000);
  resetN();
  const a = att('a1', 'Claude Code', { allowed: 'once' }); // asked first: its row offers the press (Ask again)
  const lines: unknown[] = [];
  const base = Date.now() - 6 * 3600_000;
  for (let i = 0; i < 5000; i++) {
    const t = new Date(base + i * 4000).toISOString();
    lines.push(read('a1', 'Claude Code', 'get_element', { id: 'e' + i }, t, ans(t, 1, ['Element ' + i])));
  }
  await open(page, state({ attachments: [a] }), lines, 1280, 900);
  await page.waitForFunction(() => document.querySelectorAll('.re').length > 100);
  // read all 5,000, as the person scrolls down
  for (let k = 0; k < 80; k++) {
    const done = await page.evaluate(() => {
      const el = document.getElementById('pscroll')!;
      el.scrollTop = el.scrollHeight;
      el.dispatchEvent(new Event('scroll'));
      return (document.querySelector('.seg [data-v="read"] .n') as HTMLElement).innerText;
    });
    if (done === '5,000') break;
    await page.waitForTimeout(60);
  }
  await expect(page.locator('.seg [data-v="read"] .n')).toHaveText('5,000');
  // the drawn lines, watched from now on
  await page.evaluate(() => {
    const w = window as unknown as { __maxDrawn: number };
    w.__maxDrawn = document.querySelectorAll('.re').length;
    new MutationObserver(() => { w.__maxDrawn = Math.max(w.__maxDrawn, document.querySelectorAll('.re').length); }).observe(document.getElementById('pscroll')!, { childList: true, subtree: true });
  });
  // back to the top; a line opened a little way down
  await page.evaluate(() => { const el = document.getElementById('pscroll')!; el.scrollTop = 0; el.dispatchEvent(new Event('scroll')); });
  await page.waitForTimeout(200);
  const mid = page.locator('.re[data-n] [data-a="line"]').nth(60);
  const key = await mid.getAttribute('data-v');
  await page.evaluate((k) => (document.querySelector(`.re[data-n="${k}"] [data-a="line"]`) as HTMLElement).click(), key);
  // fifty a second for a minute, sent from the page's own clock
  await page.evaluate(({ start, wid }) => {
    const s = (window as unknown as { __standin: { line(l: unknown): void } }).__standin;
    let n = start;
    const t0 = performance.now();
    const w = window as unknown as { __streamDone: boolean };
    w.__streamDone = false;
    const id = setInterval(() => {
      const due = Math.floor((performance.now() - t0) / 20);
      while (n - start < due && n - start < 3000) {
        n++;
        const t = new Date().toISOString();
        s.line({ n, at: t, world: wid, kind: 'read', attachment: 'a1', name: 'claude-code', shown: 'Claude Code', tool: 'list_worlds', arguments: {}, uri: null, answered: { at: t, refused: false, text: null, elements: null, names: [], more: 0 } });
      }
      if (n - start >= 3000) { clearInterval(id); w.__streamDone = true; }
    }, 10);
  }, { start: 5000, wid: WID });
  // a press shown taken inside 200 ms, while the lines arrive
  await delay(page, 'panel_disconnect', 1500);
  await page.evaluate(() => (document.querySelector('[data-row="a1"] .arow') as HTMLElement).click());
  const taken = await page.evaluate(async () => {
    const b = document.querySelector('[data-a="disconnect"]') as HTMLElement;
    const t0 = performance.now();
    b.click();
    return await new Promise<number>((res) => {
      const check = () => {
        const cur = document.querySelector('[data-a="disconnect"]');
        if (cur && cur.getAttribute('aria-busy') === 'true') res(performance.now() - t0);
        else requestAnimationFrame(check);
      };
      check();
    });
  });
  expect(taken).toBeLessThan(200);
  // the person reads down at that line; the service lets it go
  await page.evaluate((k) => document.querySelector(`.re[data-n="${k}"]`)!.scrollIntoView({ block: 'center' }), key);
  await page.waitForTimeout(300);
  const top0 = await page.evaluate((k) => document.querySelector(`.re[data-n="${k}"]`)!.getBoundingClientRect().top, key);
  await page.evaluate((k) => {
    const s = (window as unknown as { __standin: { lines: Array<{ n: number }> } }).__standin;
    s.lines = s.lines.filter((l) => String(l.n) !== k);
  }, key);
  await page.waitForFunction(() => (window as unknown as { __streamDone: boolean }).__streamDone, null, { timeout: 120_000 });
  await page.waitForTimeout(300);
  // the reading place held, the opened line stays open, never more than 500 drawn
  const top1 = await page.evaluate((k) => document.querySelector(`.re[data-n="${k}"]`)?.getBoundingClientRect().top ?? null, key);
  expect(top1).not.toBeNull();
  expect(Math.abs((top1 as number) - top0)).toBeLessThanOrEqual(1);
  await expect(page.locator(`.re[data-n="${key}"] .det`)).toBeVisible();
  const maxDrawn = await page.evaluate(() => (window as unknown as { __maxDrawn: number }).__maxDrawn);
  expect(maxDrawn).toBeLessThanOrEqual(500);
  await expect(page.locator('.newn')).toBeVisible();
});

test('W8: 100 presses of Disconnect, each with a line arriving while the pointer is down: 100 land', async ({ page }) => {
  resetN();
  const a = att('a1', 'Claude Code', { allowed: 'once' }); // asked first: its row offers the press (Ask again)
  const lines: unknown[] = [];
  for (let i = 0; i < 300; i++) lines.push(read('a1', 'Claude Code', 'get_me', {}, at(9, i % 60), ans(at(9, i % 60))));
  await open(page, state({ attachments: [a] }), lines);
  await fixed(page, 'panel_disconnect', { started: RUN });
  await page.locator('[data-row="a1"] .arow').click();
  const b = page.locator('[data-a="disconnect"]');
  // with no press down, lines arriving take nothing either: the press is the same element, focus on it
  // (the page holds its draw while a press is down, so the presses below alone would not see a list
  // built again on every draw: gate 1, B-M2)
  await expect(b).toBeVisible();
  await page.evaluate(() => { const d = document.querySelector('[data-a="disconnect"]') as HTMLElement; d.focus(); (window as unknown as { __d: Element }).__d = d; });
  for (let i = 0; i < 20; i++) {
    await page.evaluate((n) => {
      const s = (window as unknown as { __standin: { line(l: unknown): void } }).__standin;
      const t = new Date().toISOString();
      s.line({ n: 2000 + n, at: t, world: 'w-moppetopia', kind: 'read', attachment: 'a1', name: 'claude-code', shown: 'Claude Code', tool: 'get_me', arguments: {}, uri: null, answered: null });
    }, i);
    await page.waitForTimeout(30);
  }
  const kept = await page.evaluate(() => { const d = (window as unknown as { __d: Element }).__d; return d.isConnected && document.activeElement === d; });
  expect(kept, 'a line arriving built the press again, or took its focus').toBe(true);
  for (let i = 0; i < 100; i++) {
    const box = (await b.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.evaluate((n) => {
      const s = (window as unknown as { __standin: { line(l: unknown): void } }).__standin;
      const t = new Date().toISOString();
      s.line({ n: 1000 + n, at: t, world: 'w-moppetopia', kind: 'read', attachment: 'a1', name: 'claude-code', shown: 'Claude Code', tool: 'get_me', arguments: {}, uri: null, answered: null });
    }, i);
    await page.waitForTimeout(5);
    await page.mouse.up();
    await expect(b).not.toHaveAttribute('aria-busy', 'true');
  }
  expect((await calls(page, 'panel_disconnect')).length).toBe(100);
});
