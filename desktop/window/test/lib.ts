/*
 * Opens the app's page, as built, at its own origin, with the stand-in for the shell installed
 * before the page's script (§6: anywhere, in a browser). Nothing else is served.
 */
import { readFileSync, existsSync } from 'node:fs';
import { join, resolve, extname } from 'node:path';
import type { Page } from 'playwright/test';

export const BUILT = process.env.OW_WINDOW_OUT || resolve(__dirname, '../../out/window-standin');
export const ORIGIN = 'http://owwindow.localhost';
const STANDIN = readFileSync(join(__dirname, 'standin.js'), 'utf8');
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };

/** `ready`: what the page has drawn once it is up (the service head, on every system with a service). */
export async function open(page: Page, state: unknown, lines: unknown[] = [], width = 1280, height = 800, ready = '#svc') {
  await page.setViewportSize({ width, height });
  const tried: string[] = [];
  await page.route('**/*', async (route) => {
    const u = new URL(route.request().url());
    if (u.origin !== ORIGIN || !u.pathname.startsWith('/window/')) {
      tried.push(route.request().url());
      return route.abort();
    }
    const f = join(BUILT, u.pathname.slice('/window/'.length) || 'index.html');
    if (!existsSync(f)) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ status: 200, contentType: TYPES[extname(f)] ?? 'application/octet-stream', body: readFileSync(f) });
  });
  await page.addInitScript(STANDIN);
  await page.addInitScript(([s, l]) => {
    const w = window as unknown as { __standin: { state: unknown; lines: unknown[] } };
    w.__standin.state = s;
    w.__standin.lines = l as unknown[];
  }, [state, lines] as const);
  await page.goto(`${ORIGIN}/window/index.html`);
  await page.waitForFunction((sel) => document.querySelector(sel) !== null, ready);
  return { tried };
}

/** The page's words, spaces made one, as a person reads them. */
export async function text(page: Page, sel = 'body'): Promise<string> {
  return (await page.locator(sel).innerText()).replace(/\s+/g, ' ');
}

/** Sends the stand-in a new state, with its rev moved on. */
export async function setState(page: Page, s: Record<string, unknown>) {
  await page.evaluate((st) => {
    const w = window as unknown as { __standin: { state: { rev: number } | null; setState(x: unknown): void } };
    const rev = (w.__standin.state?.rev ?? 0) + 1;
    w.__standin.setState({ ...(st as object), rev });
  }, s);
}
export async function event(page: Page, ev: unknown) {
  await page.evaluate((e) => (window as unknown as { __standin: { event(x: unknown): void } }).__standin.event(e), ev);
}
export async function line(page: Page, l: unknown) {
  await page.evaluate((x) => (window as unknown as { __standin: { line(x: unknown): void } }).__standin.line(x), l);
}
export async function calls(page: Page, cmd?: string): Promise<Array<{ cmd: string; args: Record<string, unknown> }>> {
  return page.evaluate((c) => (window as unknown as { __standin: { calls: Array<{ cmd: string; args: Record<string, unknown> }> } }).__standin.calls.filter((x) => !c || x.cmd === c), cmd);
}
export async function fixed(page: Page, cmd: string, v: unknown) {
  await page.evaluate(([c, val]) => { (window as unknown as { __standin: { fixed: Record<string, unknown> } }).__standin.fixed[c as string] = val; }, [cmd, v] as const);
}
export async function delay(page: Page, cmd: string, ms: number) {
  await page.evaluate(([c, v]) => { (window as unknown as { __standin: { delay: Record<string, number> } }).__standin.delay[c as string] = v as number; }, [cmd, ms] as const);
}
