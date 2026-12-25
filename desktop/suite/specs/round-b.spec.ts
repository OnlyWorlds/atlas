/**
 * Round B's own promises that the hidden test build shows by itself, with no
 * visible window and no account on keel's test site:
 * - the browser id (round B §0): set by the shell before Atlas runs, the same at every start;
 * - P12's loopback road, played from this process as the person's browser would: the port, a
 *   request of another program, a wrong state, keel's own Cancel, the port after the answer,
 *   `localhost` never sent (the sign-in that trades a real code is in signin.spec.ts, on keel's test site);
 * - P14's routing: the page's confirm() and prompt() reach the shell's own dialog, titled
 *   "OnlyWorlds" (in the hidden start the shell logs it and answers no, so a delete asked with
 *   confirm deletes nothing); the titles read by UI Automation and the yes answers are in titles.spec.ts;
 * - P16: Show folder by a token inside a grant only; none for a world kept inside the app;
 * - P18: an exe run from a folder that holds other files: those stay grantable, and nothing is
 *   planted beside the exe;
 * - P20: a save refused in the app's own data folder writes nothing there.
 */
import { test, expect } from 'playwright/test';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { createConnection } from 'node:net';
import { freshDir, launchApp, sleep, testExe, type App } from '../lib/app';
import { freshAtlas, makeFolderWorld } from '../lib/world';
import { logLines } from '../lib/log-lines';

test.describe.configure({ mode: 'serial' });
test.setTimeout(240_000);

const lines = logLines;
const dialogs = (app: App): { title: string; text: string; buttons: string[] }[] => lines(join(app.dataDir, 'dialogs.log')).map(l => JSON.parse(l));

test('the browser id: set by the shell before Atlas runs, the same after a restart, kept in the data folder', async () => {
  let app = await launchApp();
  const first = await app.page.evaluate(() => localStorage.getItem('atlas_browser_id'));
  const kept = JSON.parse(readFileSync(join(app.dataDir, 'browser-id.json'), 'utf8')).id;
  expect(first).toBeTruthy();
  expect(first).toBe(kept);
  const { dataDir, grant } = app;
  await app.close();
  app = await launchApp({ dataDir, grant });
  try {
    expect(await app.page.evaluate(() => localStorage.getItem('atlas_browser_id'))).toBe(first);
    expect(await app.page.evaluate(() => sessionStorage.getItem('atlas_tab_id'))).toBeTruthy();
  } finally { await app.close(); }
});

/** The press of Sign in with OnlyWorlds in Settings, and the address the shell was asked to open. */
async function pressSignIn(app: App): Promise<{ authorize: URL; port: number; state: string }> {
  await freshAtlas(app.page);
  await app.page.evaluate(() => { location.hash = '#/settings/onlyworlds'; });
  const btn = app.page.locator('[data-action="sign-in-onlyworlds"]').first();
  await expect(btn, 'the button shows in the app as on the web').toBeVisible({ timeout: 20000 });
  const before = lines(join(app.dataDir, 'opened.log')).length;
  await btn.click();
  await expect.poll(() => lines(join(app.dataDir, 'opened.log')).length, { timeout: 20000 }).toBeGreaterThan(before);
  const authorize = new URL(lines(join(app.dataDir, 'opened.log')).slice(before)[0]);
  const redirect = new URL(authorize.searchParams.get('redirect_uri')!);
  return { authorize, port: Number(redirect.port), state: authorize.searchParams.get('state')! };
}

const get = async (port: number, path: string): Promise<{ status: number; body: string }> => {
  const r = await fetch(`http://127.0.0.1:${port}${path}`);
  return { status: r.status, body: await r.text() };
};
/** A request line sent as written (fetch would resolve its dot segments first): the status the shell answers. */
const rawStatus = (port: number, target: string): Promise<number> => new Promise((res) => {
  const sock = createConnection(port, '127.0.0.1', () => sock.write(`GET ${target} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n`));
  let buf = '';
  sock.on('data', d => { buf += String(d); });
  sock.on('close', () => res(Number(/^HTTP\/1\.1 (\d+)/.exec(buf)?.[1] ?? 0)));
  sock.on('error', () => res(0));
});
const closed = async (port: number): Promise<boolean> => fetch(`http://127.0.0.1:${port}/`).then(() => false, () => true);
const toasts = (app: App) => app.page.evaluate(() => [...document.querySelectorAll('#toast-container > *')].map(t => (t as HTMLElement).innerText.trim()));

test('P12: the press opens keel\'s sign-in page in the person\'s browser, for onlyworlds-desktop, with PKCE, returning to 127.0.0.1', async () => {
  const app = await launchApp();
  try {
    // nothing listens before the press: the shell's own sockets, the test port aside, are none (confinement.spec.ts)
    const { authorize, port } = await pressSignIn(app);
    console.log('opened:', authorize.origin + authorize.pathname, 'port', port);
    expect(authorize.origin).toBe('https://keel-staging.onrender.com');
    expect(authorize.pathname).toBe('/signin/authorize');
    expect(authorize.searchParams.get('client_id')).toBe('onlyworlds-desktop');
    expect(authorize.searchParams.get('code_challenge_method')).toBe('S256');
    expect(authorize.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(authorize.searchParams.get('redirect_uri')).toBe(`http://127.0.0.1:${port}/signin/callback`);
    expect(authorize.toString()).not.toContain('localhost');
    expect(port).toBeGreaterThan(0);
    expect(port).not.toBe(9333);
  } finally { await app.close(); }
});

test('P12: another program\'s request is 404, a wrong state is 400 and the port keeps listening, keel\'s Cancel ends it: the port closes and the app says so', async () => {
  const app = await launchApp();
  try {
    const { port, state } = await pressSignIn(app);
    expect((await get(port, '/')).status).toBe(404);
    expect((await get(port, '/signin/callback')).status).toBe(404); // no state, no code
    expect((await get(port, '/other?state=x&code=y')).status).toBe(404);
    // the path exactly as asked: a dot segment that would resolve to the callback is another path (the gate's NOTE-O)
    expect(await rawStatus(port, '/x/../signin/callback?state=x&code=y')).toBe(404);
    const wrong = await get(port, `/signin/callback?state=not-${state}&code=abc`);
    expect(wrong.status).toBe(400);
    expect(wrong.body).toBe('');
    expect(await closed(port), 'still listening after a refused answer').toBe(false);
    // the person presses Cancel on keel's page: keel sends them back with its error and the real state
    const cancel = await get(port, `/signin/callback?error=access_denied&state=${encodeURIComponent(state)}`);
    expect(cancel.status).toBe(200);
    expect(cancel.body).toContain('go back to the app');
    await expect.poll(() => closed(port), { timeout: 5000 }).toBe(true);
    await expect.poll(() => toasts(app), { timeout: 10000 }).toEqual(expect.arrayContaining([expect.stringContaining('was cancelled')]));
    // offered again
    await expect(app.page.locator('[data-action="sign-in-onlyworlds"]').first()).toBeEnabled({ timeout: 5000 });
    const second = await get(port, `/signin/callback?error=access_denied&state=${encodeURIComponent(state)}`).catch(() => null);
    expect(second, 'a second answer after the first: nothing listens').toBeNull();
  } finally { await app.close(); }
});

test('P12: a page that takes 35 s to accept (a slow token trade): the browser still reads the plain page, and the port closes at the accept (the gate\'s MUST-1)', async () => {
  test.setTimeout(180_000);
  const app = await launchApp();
  try {
    // the shell's own road, driven as the page drives it, with the page's turn made long on purpose
    const { session, port } = await app.page.evaluate(() => (window as any).__owShell.signIn.listen());
    const answer = fetch(`http://127.0.0.1:${port}/signin/callback?state=the-pages-own&code=abc`).then(async r => ({ status: r.status, body: await r.text() }), () => ({ status: 0, body: '' }));
    const next = await app.page.evaluate((s) => (window as any).__owShell.signIn.next(s), session);
    expect(next.kind).toBe('answer');
    await sleep(35_000);
    await app.page.evaluate((s) => (window as any).__owShell.signIn.reply(s, true), session);
    const got = await answer;
    expect(got.status, 'the browser is answered with the plain page, never an empty 400').toBe(200);
    expect(got.body).toContain('go back to the app');
    await expect.poll(() => closed(port), { timeout: 5000 }).toBe(true);
  } finally { await app.close(); }
});

test('P12: a cancel while the page holds the answer (a reload during the token trade) answers the browser and closes the port at once (gate 2\'s NOTE-Q)', async () => {
  test.setTimeout(240_000);
  const app = await launchApp();
  try {
    const { session, port } = await app.page.evaluate(() => (window as any).__owShell.signIn.listen());
    const started = Date.now();
    const answer = fetch(`http://127.0.0.1:${port}/signin/callback?state=the-pages-own&code=abc`).then(r => ({ status: r.status, at: Date.now() - started }), () => ({ status: 0, at: Date.now() - started }));
    const next = await app.page.evaluate((s) => (window as any).__owShell.signIn.next(s), session);
    expect(next.kind).toBe('answer');
    await sleep(2000);
    const cancelledAt = Date.now() - started;
    await app.page.evaluate((s) => (window as any).__owShell.signIn.cancel(s), session);
    const got = await answer;
    console.log(`cancelled at ${cancelledAt} ms; the browser answered ${got.status} at ${got.at} ms`);
    expect(got.status, 'the browser is answered (never the plain page: nothing was accepted)').toBe(400);
    expect(got.at - cancelledAt, 'answered within 5 s of the cancel').toBeLessThan(5000);
    await expect.poll(() => closed(port), { timeout: 5000 }).toBe(true);
    expect(await app.page.evaluate((s) => (window as any).__owShell.signIn.reply(s, true).then(() => 'taken', () => 'refused'), session), 'a word after the cancel is refused').toBe('refused');
  } finally { await app.close(); }
});

test('P12: the five minutes hold while the page holds an answer: the port closes at five minutes, not at the page\'s 150 s past it (gate 2\'s NOTE-Q)', async () => {
  test.setTimeout(480_000);
  const app = await launchApp();
  try {
    const { session, port } = await app.page.evaluate(() => (window as any).__owShell.signIn.listen());
    const started = Date.now();
    await sleep(270_000);
    const answer = fetch(`http://127.0.0.1:${port}/signin/callback?state=the-pages-own&code=abc`).then(r => ({ status: r.status, at: Date.now() - started }), () => ({ status: 0, at: Date.now() - started }));
    // the page takes the answer and never gives its word
    let next: { kind: string };
    do next = await app.page.evaluate((s) => (window as any).__owShell.signIn.next(s), session); while (next.kind === 'waiting');
    expect(next.kind).toBe('answer');
    const got = await answer;
    console.log(`the browser answered ${got.status} at ${got.at} ms after the press`);
    expect(got.at, 'answered by the five minutes (with 15 s to spare), not up to 150 s past them').toBeLessThan(315_000);
    await expect.poll(() => closed(port), { timeout: 5000 }).toBe(true);
    const after = await app.page.evaluate((s) => (window as any).__owShell.signIn.next(s).catch(() => ({ kind: 'refused' })), session);
    expect(['timeout', 'refused']).toContain(after.kind);
  } finally { await app.close(); }
});

test('P12: a token that arrives after the page\'s 120 s bound was lost is revoked by its tokenId, never left live (the gate 2\'s NOTE-P)', async () => {
  test.setTimeout(240_000);
  const app = await launchApp();
  try {
    const { port, state } = await pressSignIn(app);
    // after the press (freshAtlas reloads the page): keel's token answer, played inside the page: its headers at once, its body at 125 s, past the page's 120 s bound
    await app.page.evaluate(() => {
      const real = window.fetch.bind(window);
      const w = window as any;
      w.__sent = [] as string[];
      window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        w.__sent.push(`${init?.method ?? 'GET'} ${url}`);
        if (/\/auth\/token$/.test(url)) {
          const body = new ReadableStream({ start(c) { setTimeout(() => { c.enqueue(new TextEncoder().encode(JSON.stringify({ token: 'ow_a_late_token_from_the_play', token_id: '0e1a7e00-0000-4000-8000-000000000001', account: { id: 'acct-late', username: 'late' } }))); c.close(); }, 125_000); } });
          return Promise.resolve(new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } }));
        }
        if (/\/account\/tokens\//.test(url) && init?.method === 'DELETE') return Promise.resolve(new Response(null, { status: 204 }));
        return real(input as RequestInfo, init);
      };
    });
    const answer = await fetch(`http://127.0.0.1:${port}/signin/callback?state=${encodeURIComponent(state)}&code=played`).then(r => r.status, () => 0);
    expect(answer, 'the browser is answered when the page gives up at 120 s').toBe(200);
    expect(await app.page.evaluate(() => (window as any).__sent as string[]), 'the token trade went to the played keel').toEqual(expect.arrayContaining([expect.stringMatching(/^POST .*\/auth\/token$/)]));
    await expect.poll(() => app.page.evaluate(() => (window as any).__sent.filter((s: string) => s.startsWith('DELETE ')) as string[]), { timeout: 30_000, intervals: [1000] })
      .toEqual([expect.stringMatching(/\/account\/tokens\/0e1a7e00-0000-4000-8000-000000000001$/)]);
    expect(await app.page.evaluate(() => (window as any).__atlasTestApi.getState().registry.account_token ?? null), 'the late token is never applied').toBeNull();
  } finally { await app.close(); }
});

/**
 * keel's token answer played inside the page (as NOTE-P's case plays it): its headers at once, its body after `bodyMs`
 * (or, with `fail`, a 500 after `bodyMs`: a failed trade); every request the page sends is kept in `__sent`, and a
 * DELETE of a token answers 204.
 */
const playKeel = (app: App, bodyMs: number, tokenId: string, fail = false): Promise<void> => app.page.evaluate(({ bodyMs, tokenId, fail }) => {
  const real = window.fetch.bind(window);
  const w = window as any;
  w.__sent = [] as string[];
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    w.__sent.push(`${init?.method ?? 'GET'} ${url}`);
    if (/\/auth\/token$/.test(url) && fail) return new Promise<Response>(res => setTimeout(() => res(new Response(JSON.stringify({ error: 'server_error' }), { status: 500, headers: { 'Content-Type': 'application/json' } })), bodyMs));
    if (/\/auth\/token$/.test(url)) {
      const body = new ReadableStream({ start(c) { setTimeout(() => { c.enqueue(new TextEncoder().encode(JSON.stringify({ token: 'ow_a_played_token_never_applied', token_id: tokenId, account: { id: 'acct-played', username: 'played' } }))); c.close(); }, bodyMs); } });
      return Promise.resolve(new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } }));
    }
    if (/\/account\/tokens\//.test(url) && init?.method === 'DELETE') return Promise.resolve(new Response(null, { status: 204 }));
    // anything else the page would send to keel with the played token: refused here, never sent to the test site
    if (/keel/.test(url)) return Promise.resolve(new Response(null, { status: 401 }));
    return real(input as RequestInfo, init);
  };
}, { bodyMs, tokenId, fail });
const sentDeletes = (app: App) => app.page.evaluate(() => (window as any).__sent.filter((s: string) => s.startsWith('DELETE ')) as string[]);
const heldToken = (app: App) => app.page.evaluate(() => (window as any).__atlasTestApi.getState().registry.account_token ?? null);

test('P12: a second press while the token trade is slow: the first trade\'s token, refused by the shell, is revoked by its tokenId, never applied or left live (gate 3\'s SHOULD-6)', async () => {
  test.setTimeout(180_000);
  const app = await launchApp();
  try {
    const { port, state } = await pressSignIn(app);
    const id = '5e6c0d00-0000-4000-8000-000000000006';
    await playKeel(app, 15_000, id);
    const answer = fetch(`http://127.0.0.1:${port}/signin/callback?state=${encodeURIComponent(state)}&code=played`).then(r => r.status, () => 0);
    await expect.poll(() => app.page.evaluate(() => (window as any).__sent as string[]), { timeout: 10_000 }).toEqual(expect.arrayContaining([expect.stringMatching(/^POST .*\/auth\/token$/)]));
    // the second press, at another door: the shell's own listen, as the open door's card runs it
    await app.page.evaluate(() => (window as any).__owShell.signIn.listen());
    console.log('the browser answered', await answer, 'after the second press');
    await expect.poll(() => sentDeletes(app), { timeout: 40_000, intervals: [1000] }).toEqual([expect.stringMatching(new RegExp(`/account/tokens/${id}$`))]);
    expect(await heldToken(app), 'the refused token is never applied').toBeNull();
  } finally { await app.close(); }
});

test('P12: a second press while a failing token trade runs: the first sign-in\'s refused reply ends it quietly, with no error for it (gate 4\'s NOTE-AC)', async () => {
  test.setTimeout(180_000);
  const app = await launchApp();
  try {
    const { port, state } = await pressSignIn(app);
    await playKeel(app, 15_000, '5e6c0d00-0000-4000-8000-00000000000c', true);
    // every toast that shows, kept as it shows (an error toast is gone after 8 s)
    await app.page.evaluate(() => {
      const w = window as any;
      w.__toastsSeen = [] as string[];
      new MutationObserver(ms => { for (const m of ms) m.addedNodes.forEach(n => { if (n instanceof HTMLElement) w.__toastsSeen.push(n.innerText.trim()); }); })
        .observe(document.getElementById('toast-container')!, { childList: true });
    });
    const answer = fetch(`http://127.0.0.1:${port}/signin/callback?state=${encodeURIComponent(state)}&code=played`).then(r => r.status, () => 0);
    await expect.poll(() => app.page.evaluate(() => (window as any).__sent as string[]), { timeout: 10_000 }).toEqual(expect.arrayContaining([expect.stringMatching(/^POST .*\/auth\/token$/)]));
    const sentAt = Date.now();
    // the second press, at another door: the shell's own listen, as the open door's card runs it (G-29)
    await app.page.evaluate(() => (window as any).__owShell.signIn.listen());
    console.log('the browser answered', await answer, 'after the second press');
    // the trade fails at 15 s and its reply is refused: the page asks the shell once and ends quietly
    await sleep(Math.max(0, 25_000 - (Date.now() - sentAt)));
    expect(await app.page.evaluate(() => (window as any).__toastsSeen as string[]), 'no error for a sign-in another press ended').toEqual([]);
    expect(await heldToken(app)).toBeNull();
  } finally { await app.close(); }
});

test('P12: a reply refused past the shell\'s 150 s wait leaves the sign-in listening: the browser\'s retry is checked and answered, never dropped (gate 5\'s NOTE-AG)', async () => {
  test.setTimeout(300_000);
  const app = await launchApp();
  try {
    const { port, state } = await pressSignIn(app);
    await playKeel(app, 0, '5e6c0d00-0000-4000-8000-00000000000e');
    // the page's first reply (the shell's IPC goes by fetch) is held past the shell's 150 s wait for it, so the
    // shell settles that request itself (the browser is answered 400) and refuses the reply when it comes
    await app.page.evaluate(() => {
      const inner = window.fetch;
      const w = window as any;
      w.__replyHeld = 'no';
      window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (/\/signin_reply$/.test(url) && w.__replyHeld === 'no') {
          w.__replyHeld = 'held';
          return new Promise<Response>(res => setTimeout(() => res(inner(input as RequestInfo, init).finally(() => { w.__replyHeld = 'passed'; })), 155_000));
        }
        return inner(input as RequestInfo, init);
      };
    });
    // the browser's first callback: another state, so the page's word is no (the SDK keeps its record)
    const first = await get(port, `/signin/callback?state=not-${state}&code=abc`);
    console.log(`the first callback was answered ${first.status}`);
    expect(first.status, 'the shell settles it at its 150 s wait').toBe(400);
    await expect.poll(() => app.page.evaluate(() => (window as any).__replyHeld as string), { timeout: 20_000 }).toBe('passed');
    // the browser tries again, within the five minutes, with this sign-in's own state
    const retry = await get(port, `/signin/callback?state=${encodeURIComponent(state)}&code=played`).catch(() => ({ status: 0, body: '' }));
    console.log(`the retry was answered ${retry.status}`);
    expect(retry.status, 'the retry reached the page, was checked, and accepted').toBe(200);
    await expect.poll(() => closed(port), { timeout: 5000 }).toBe(true);
  } finally { await app.close(); }
});

test('P12: a callback just before five minutes whose trade lands after them: the reply is refused, the token revoked by its tokenId, and the app says the sign-in took too long (gate 3\'s SHOULD-7)', async () => {
  test.setTimeout(480_000);
  const app = await launchApp();
  try {
    const { port, state } = await pressSignIn(app);
    const pressed = Date.now();
    const id = '5e6c0d00-0000-4000-8000-000000000007';
    await playKeel(app, 30_000, id);
    await sleep(282_000 - (Date.now() - pressed));
    const answer = fetch(`http://127.0.0.1:${port}/signin/callback?state=${encodeURIComponent(state)}&code=played`).then(r => ({ status: r.status, at: Date.now() - pressed }), () => ({ status: 0, at: Date.now() - pressed }));
    const got = await answer;
    console.log(`the browser answered ${got.status} at ${got.at} ms after the press`);
    expect(got.status, 'nothing was accepted by the five minutes: the browser is refused').toBe(400);
    await expect.poll(() => sentDeletes(app), { timeout: 60_000, intervals: [1000] }).toEqual([expect.stringMatching(new RegExp(`/account/tokens/${id}$`))]);
    expect(await heldToken(app), 'the app is not signed in while the browser shows the refusal').toBeNull();
    await expect.poll(() => toasts(app), { timeout: 30_000 }).toEqual(expect.arrayContaining([expect.stringContaining('took too long')]));
    await expect.poll(() => closed(port), { timeout: 5000 }).toBe(true);
  } finally { await app.close(); }
});

test('P12: after five minutes with no accepted answer the port closes and the app says the sign-in took too long, and offers it again', async () => {
  test.setTimeout(420_000);
  const app = await launchApp();
  try {
    const { port } = await pressSignIn(app);
    await sleep(290_000);
    expect(await closed(port), 'still listening just before five minutes').toBe(false);
    await expect.poll(() => closed(port), { timeout: 40_000, intervals: [1000] }).toBe(true);
    await expect.poll(() => toasts(app), { timeout: 30_000 }).toEqual(expect.arrayContaining([expect.stringContaining('took too long')]));
    await expect(app.page.locator('[data-action="sign-in-onlyworlds"]').first()).toBeEnabled({ timeout: 5000 });
    expect(await app.page.evaluate(() => sessionStorage.getItem('ow_signin:onlyworlds-desktop')), 'this sign-in\'s own pending record is removed').toBeNull();
  } finally { await app.close(); }
});

test('P12: at five minutes the page removes the pending record only when it is this sign-in\'s: a later press\'s record stays (gate 4\'s NOTE-AD)', async () => {
  test.setTimeout(420_000);
  const app = await launchApp();
  try {
    const { state } = await pressSignIn(app);
    // the page's cancel after its timeout (the shell's IPC goes by fetch) is held 5 s: the window, made wide,
    // between the five minutes and the page's clean-up, in which another press writes its own record
    await app.page.evaluate(() => {
      const real = window.fetch.bind(window);
      const w = window as any;
      w.__cancelHeld = false;
      window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (/\/signin_cancel$/.test(url) && !w.__cancelHeld) { w.__cancelHeld = true; return new Promise<Response>(res => setTimeout(() => res(real(input as RequestInfo, init)), 5000)); }
        return real(input as RequestInfo, init);
      };
    });
    expect(await app.page.evaluate(() => JSON.parse(sessionStorage.getItem('ow_signin:onlyworlds-desktop') ?? 'null')?.state), 'the press wrote its record').toBe(state);
    await expect.poll(() => app.page.evaluate(() => (window as any).__cancelHeld as boolean), { timeout: 340_000, intervals: [1000] }).toBe(true);
    // a later press's record, as the SDK writes it (its own state)
    await app.page.evaluate(() => sessionStorage.setItem('ow_signin:onlyworlds-desktop', JSON.stringify({ state: 'a-later-press', verifier: 'v', redirectUri: 'http://127.0.0.1:1/signin/callback', resume: {} })));
    await expect.poll(() => toasts(app), { timeout: 30_000 }).toEqual(expect.arrayContaining([expect.stringContaining('took too long')]));
    expect(await app.page.evaluate(() => JSON.parse(sessionStorage.getItem('ow_signin:onlyworlds-desktop') ?? 'null')?.state), 'the later press\'s record stays').toBe('a-later-press');
  } finally { await app.close(); }
});

test('P14: the page\'s confirm() and prompt() reach the shell\'s own dialog, titled OnlyWorlds; a delete asked with confirm deletes nothing on no', async () => {
  const app = await launchApp();
  try {
    await freshAtlas(app.page);
    // Playwright, attached over CDP, would dismiss the dialog itself: a listener of its own leaves it to the shell
    app.page.on('dialog', () => {});
    const answers = await app.page.evaluate(() => ({ c: window.confirm('Delete "probe"? This cannot be undone.'), p: window.prompt('New zone name', 'Old name') }));
    expect(answers).toEqual({ c: false, p: null });
    const said = dialogs(app);
    expect(said.map(d => d.title)).toEqual(['OnlyWorlds', 'OnlyWorlds']);
    expect(said[0].text).toContain('Delete "probe"?');
    expect(said[0].buttons).toEqual(['OK', 'Cancel']);
    expect(said[1].text).toBe('New zone name');
    // an Atlas site: Settings' "Forget world" asks with confirm; answered no, the world stays
    const { worldId } = await makeFolderWorld(app.page, 'Kept World');
    await app.page.evaluate((id) => { location.hash = `#/w/${id}/settings/world`; }, worldId);
    await app.page.locator('[data-action="delete-world"]').click({ timeout: 20000 });
    await expect.poll(() => dialogs(app).length, { timeout: 10000 }).toBe(3);
    expect(dialogs(app)[2].title).toBe('OnlyWorlds');
    expect(dialogs(app)[2].text).toContain('Remove "Kept World"');
    await sleep(1000);
    expect(await app.page.evaluate((id) => (window as any).__atlasTestApi.getState().registry.worlds.some((w: any) => w.id === id), worldId)).toBe(true);
  } finally { await app.close(); }
});

test('P16: Show folder opens Explorer at a folder world\'s folder, by its token; a token outside every grant is refused (no Show folder for a world kept inside the app: by source, settings-world.ts, the folder branch only)', async () => {
  const app = await launchApp();
  try {
    await freshAtlas(app.page);
    const { worldId } = await makeFolderWorld(app.page, 'Shown World');
    await app.page.evaluate((id) => { location.hash = `#/w/${id}/settings/world`; }, worldId);
    const btn = app.page.locator('[data-action="show-folder"]');
    await expect(btn).toBeVisible({ timeout: 20000 });
    expect(await btn.getAttribute('title')).not.toMatch(/web page|browser/i);
    await btn.click();
    await expect.poll(() => lines(join(app.dataDir, 'opened.log')).filter(l => l.startsWith('explore ')), { timeout: 10000 }).toHaveLength(1);
    const shown = lines(join(app.dataDir, 'opened.log')).find(l => l.startsWith('explore '))!.slice('explore '.length);
    console.log('shown:', shown);
    expect(realpathSync.native(shown).toLowerCase().startsWith(realpathSync.native(app.grant!).toLowerCase()), 'a folder inside the grant').toBe(true);
    expect(existsSync(shown)).toBe(true);
    // a token the shell never minted, and a file's token, are refused; no command takes a path
    const refused = await app.page.evaluate(async () => {
      const inv = (window as any).__TAURI_INTERNALS__.invoke;
      const out: string[] = [];
      for (const token of ['ow1.00000000000000000000000000000000', 'C:\\Windows', '..']) {
        try { await inv('reveal_folder', { token }); out.push('opened'); } catch (e: any) { out.push(e?.name ?? String(e)); }
      }
      try { await inv('reveal_folder', { path: 'C:\\Windows' }); out.push('opened'); } catch (e: any) { out.push(e?.name ?? 'refused'); }
      // a real token with a path beside it: the command takes no path, so the path never reaches Explorer
      const root = await (window as any).__owShell.test.rootToken();
      try { await inv('reveal_folder', { token: root, path: 'C:\\Windows' }); } catch { /* refused: fine too */ }
      return out;
    });
    expect(refused.filter(r => r === 'opened')).toEqual([]);
    const explored = lines(join(app.dataDir, 'opened.log')).filter(l => l.startsWith('explore '));
    expect(explored.filter(l => /windows/i.test(l)), 'a path spelled by the page reached Explorer').toEqual([]);
    expect(explored.every(l => realpathSync.native(l.slice('explore '.length)).toLowerCase().startsWith(realpathSync.native(app.grant!).toLowerCase()))).toBe(true);
  } finally { await app.close(); }
});

test('P18: an exe run from a folder holding other files: those files stay grantable, and nothing is planted beside the exe', async () => {
  const dir = freshDir('exe-folder');
  const exe = join(dir, basename(testExe()));
  copyFileSync(testExe(), exe);
  writeFileSync(join(dir, 'notes.txt'), 'a person\'s file\n');
  mkdirSync(join(dir, 'world'));
  const app = await launchApp({ exe, grant: dir });
  try {
    const r = await app.page.evaluate(async (exeName) => {
      const root = await window.showDirectoryPicker();
      const names: string[] = [];
      for await (const [n] of (root as any).entries()) names.push(n);
      const tryWrite = async (name: string): Promise<string> => {
        try {
          const f = await root.getFileHandle(name, { create: true });
          const w = await f.createWritable(); await w.write('x'); await w.close();
          return 'written';
        } catch (e: any) { return e?.name ?? 'error'; }
      };
      const tryRemove = async (name: string): Promise<string> => { try { await root.removeEntry(name); return 'removed'; } catch (e: any) { return e?.name ?? 'error'; } };
      const notes = await (await (await root.getFileHandle('notes.txt')).getFile()).text();
      return {
        names, notes,
        txt: await tryWrite('more.txt'),
        dll: await tryWrite('version.dll'),
        dllUpper: await tryWrite('WINMM.DLL'),
        exe: await tryWrite('other.exe'),
        own: await tryWrite(exeName),
        removeOwn: await tryRemove(exeName),
      };
    }, basename(exe));
    console.log(JSON.stringify(r));
    expect(r.names).toEqual(expect.arrayContaining(['notes.txt', 'world', basename(exe)]));
    expect(r.notes).toBe('a person\'s file\n');
    expect(r.txt).toBe('written');
    for (const k of ['dll', 'dllUpper', 'exe', 'own', 'removeOwn'] as const) expect(r[k], k).toBe('NotAllowedError');
    const after = readdirSync(dir);
    expect(after).not.toContain('version.dll');
    expect(after).not.toContain('WINMM.DLL');
    expect(after).not.toContain('other.exe');
    expect(existsSync(exe)).toBe(true);
  } finally { await app.close(); }
});

test('P20: a save refused in the app\'s own data folder writes nothing there', async () => {
  const dataDir = freshDir('data');
  const target = join(dataDir, 'saved-world.json');
  const app = await launchApp({ dataDir, env: { OW_DESKTOP_SAVE_TO: target } });
  try {
    const before = readdirSync(dataDir).sort();
    const r = await app.page.evaluate(async () => {
      try { await (window as any).showSaveFilePicker({ suggestedName: 'saved-world.json' }); return 'granted'; } catch (e: any) { return e?.name ?? 'error'; }
    });
    expect(r).toBe('AbortError');
    expect(existsSync(target)).toBe(false);
    const after = readdirSync(dataDir).sort();
    expect(after.filter(n => !before.includes(n) && n !== 'address' && !n.endsWith('.log'))).toEqual([]);
  } finally { await app.close(); }
});

test('P20 (the twin): OW_DESKTOP_SAVE_TO outside the app\'s folders answers that path as if the person chose it, with no dialog', async () => {
  const out = freshDir('saves');
  const target = join(out, 'saved-world.json');
  const app = await launchApp({ env: { OW_DESKTOP_SAVE_TO: target } });
  try {
    const r = await app.page.evaluate(async () => {
      let step = 'pick';
      try {
        const h = await (window as any).showSaveFilePicker({ suggestedName: 'x.json' });
        step = 'open';
        const w = await h.createWritable();
        step = 'write';
        await w.write('{"ok":true}');
        step = 'close';
        await w.close();
        return h.name;
      } catch (e: any) { return `${step}: ${e?.name} ${e?.message}`; }
    });
    expect(r).toBe('saved-world.json');
    expect(readFileSync(target, 'utf8')).toBe('{"ok":true}');
    expect(dialogs(app)).toEqual([]);
  } finally { await app.close(); }
});

/** This computer's connections to its own file sharing, by their own ends: a link to it stands for one to another computer. */
const talks = () => spawnSync('netstat', ['-n', '-p', 'TCP'], { encoding: 'utf8', windowsHide: true }).stdout.split(/\r?\n/).map(l => l.trim().split(/\s+/)).filter(w => w[2] === '127.0.0.1:445').map(w => w[1]);
/** What the save picker answers over this path, and what is written to the file it grants. */
async function savedOver(target: string): Promise<string> {
  const app = await launchApp({ env: { OW_DESKTOP_SAVE_TO: target } });
  try {
    return await app.page.evaluate(async () => {
      try {
        const h = await (window as any).showSaveFilePicker({ suggestedName: 'x.json' });
        const w = await h.createWritable();
        await w.write('{"ok":true}');
        await w.close();
        return h.name;
      } catch (e: any) { return e?.name ?? 'error'; }
    });
  } finally { await app.close(); }
}

test('P20: a save over a link to another computer is refused, and that computer is not asked', async () => {
  test.skip(process.platform !== 'win32', 'off Windows a link names no computer');
  const out = freshDir('saves');
  const far = '\\\\127.0.0.1\\ow-no-such-folder\\x.json';
  try { symlinkSync(far, join(out, 'far.json'), 'file'); } catch (e) { test.skip(!process.env.CI, `a file link needs a right this account has not (${e})`); throw e; }
  const before = talks();
  const now = () => talks().filter(t => !before.includes(t));
  expect(await savedOver(join(out, 'far.json'))).toBe('AbortError');
  expect(now(), 'nobody was asked').toEqual([]);
  // the twin: a link to a file beside it is saved through, and stays a link
  writeFileSync(join(out, 'near.json'), 'before');
  symlinkSync('near.json', join(out, 'link.json'), 'file');
  expect(await savedOver(join(out, 'link.json'))).toBe('near.json');
  expect(readFileSync(join(out, 'near.json'), 'utf8')).toBe('{"ok":true}');
  expect(lstatSync(join(out, 'link.json')).isSymbolicLink()).toBe(true);
  // the control: a contact is seen
  existsSync(far);
  expect(now().length > 0 || !process.env.CI, 'the control: a contact is seen').toBe(true);
});
