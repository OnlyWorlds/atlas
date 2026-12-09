/*
 * Code gate 3's findings on the app's page, each a plant of its own (RULINGS-gate-3.md): a check that
 * read red on bdd2470c as it stood, or with its fault planted in the source, then green with the
 * finding done. `npm run test:window -- gate3 -g "G3-S1"` runs one. (G3-S2 is B2-M1's own check, in
 * gate2.spec.ts.)
 */
import { test, expect, type Page } from 'playwright/test';
import { open, setState, line } from './lib';
import { state, att, read, ans, conn, at, resetN } from './fx';

test.beforeEach(() => resetN());

const CC = 'Claude Code';

async function readsCount(page: Page) {
  return (await page.locator('.seg [data-v="read"] .n').innerText()).trim();
}
/** A line drawn opened: its words (the line pressed open first, if it is not). */
async function opened(page: Page, n: number): Promise<string> {
  const det = page.locator(`.re[data-n="${n}"] .det`);
  if (!(await det.count())) await page.locator(`.re[data-n="${n}"] [data-a="line"]`).click();
  return (await det.innerText()).replace(/\s+/g, ' ');
}
/** 10 reads answered, one not yet, then one answered after it: the page holds 12 reads. */
function held() {
  const lines: Array<Record<string, unknown>> = [conn('a1', CC, 'connected', at(9, 0))];
  for (let i = 0; i < 10; i++) lines.push(read('a1', CC, 'get_me', {}, at(9, 1, 0, i), ans(at(9, 1, 0, i))));
  const pending = read('a1', CC, 'list_elements', { type: 'character' }, at(9, 30), null);
  lines.push(pending, read('a1', CC, 'get_me', {}, at(9, 32), ans(at(9, 32))));
  return { lines, pending, answered: { ...pending, answered: ans(at(9, 31), 3, ['Ada', 'Bo', 'Cy']) } };
}
/** The service's record changed under the page: the pending read answered, `more` lines after it. */
async function recordGains(page: Page, answered: Record<string, unknown>, more: unknown[]) {
  await page.evaluate(([p, g]) => {
    const st = (window as unknown as { __standin: { lines: Array<{ n: number }> } }).__standin;
    st.lines = st.lines.map((l) => (l.n === (p as { n: number }).n ? (p as { n: number }) : l)).concat(g as Array<{ n: number }>);
  }, [answered, more] as const);
}

test('G3-S1: the door gone and back in the same run: the record read down to what the page held, no hole, the pending read completed', async ({ page }) => {
  const a = att('a1', CC);
  const { lines, pending, answered } = held();
  const s = state({ attachments: [a] });
  await open(page, { ...s, sub: 1 }, lines);
  await expect.poll(() => readsCount(page)).toBe('12');
  // the door lost (the open world none, as the shell sets it), then found again in the same run
  const gone = state({ look: 'not_running', door: false });
  await setState(page, { ...gone, open: { ...(gone.open as object), world: null }, sub: 1 });
  await page.waitForTimeout(100);
  const gap: unknown[] = [];
  for (let i = 0; i < 300; i++) gap.push(read('a1', CC, 'get_me', {}, at(10, i % 60, 0, i % 60), ans(at(10, i % 60))));
  await recordGains(page, answered, gap);
  await setState(page, { ...s, sub: 2 });
  await expect.poll(() => readsCount(page), { timeout: 8000, message: 'only the newest 200 read: a hole below them' }).toBe('312');
  expect(await opened(page, pending.n as number), 'the read is left not yet').not.toContain('not yet');
});

test('G3-N1: a line an event completed during a gap read keeps the event\'s state over an older record answer', async ({ page }) => {
  const a = att('a1', CC);
  const { lines, pending, answered } = held();
  const s = state({ attachments: [a] });
  await open(page, { ...s, sub: 1 }, lines);
  await expect.poll(() => readsCount(page)).toBe('12');
  // the gap read's answer is taken from the record as it stood; while it is on its way, the answer's
  // event arrives and is folded in; then the older answer lands
  await page.evaluate(([w, p]) => {
    const st = (window as unknown as { __standin: { lines: Array<{ n: number; world: string | null }>; answer: Record<string, unknown>; line(x: unknown): void } }).__standin;
    st.answer.panel_record = async (args: { world: string; before?: number; limit?: number }) => {
      delete st.answer.panel_record;
      const mine = st.lines.filter((l) => l.world === null || l.world === args.world).filter((l) => args.before == null || l.n < args.before);
      const snap = JSON.parse(JSON.stringify(mine.slice().reverse().slice(0, args.limit || 100)));
      st.line(p);
      await new Promise((r) => setTimeout(r, 100));
      return { started: '2026-12-06T08:00:00.000Z', lines: snap, more: mine.length > (args.limit || 100) };
    };
    void w;
  }, ['w-moppetopia', answered] as const);
  await setState(page, { ...s, sub: 2 });
  await page.waitForTimeout(600);
  expect(await opened(page, pending.n as number), 'the older answer undid the event').not.toContain('not yet');
});

test('G3-N3: a gap read that fails is tried again by itself, and the pending read is completed', async ({ page }) => {
  const a = att('a1', CC);
  const { lines, pending, answered } = held();
  const s = state({ attachments: [a] });
  await open(page, { ...s, sub: 1 }, lines);
  await expect.poll(() => readsCount(page)).toBe('12');
  const gap: unknown[] = [];
  for (let i = 0; i < 20; i++) gap.push(read('a1', CC, 'get_me', {}, at(10, i), ans(at(10, i))));
  await recordGains(page, answered, gap);
  // the first gap read refused; the ones after it answered
  await page.evaluate(() => {
    const st = (window as unknown as { __standin: { answer: Record<string, unknown> } }).__standin;
    st.answer.panel_record = () => { delete st.answer.panel_record; throw { code: 'not_running' }; };
  });
  await setState(page, { ...s, sub: 2 });
  await expect.poll(() => readsCount(page), { timeout: 9000, message: 'the failed gap read was never tried again' }).toBe('32');
  expect(await opened(page, pending.n as number)).not.toContain('not yet');
  void line;
});
