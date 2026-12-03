/**
 * P12 and P15 on keel's test site (https://keel-staging.onrender.com), the test build's only
 * keel. They need keel to know the client `onlyworlds-desktop` and an account there that the
 * owner gives (never one made here). Without OW_SUITE_KEEL=1 they are skipped.
 *
 *   OW_SUITE_KEEL=1 OW_SUITE_KEEL_LOGIN=<the owner's test account> OW_SUITE_KEEL_PASSWORD=<its password>
 *
 * The password reaches the run by environment only; it is never written to a file or a log.
 * The person's own browser is played by Playwright's Chromium (headless, a profile of its own
 * under the run's temp folder), which opens the address the shell was asked to open, signs in on
 * keel's own page and presses its consent (keel asks for a press at every sign-in from the app).
 *
 * - P12: the real answer signs in after another program's request and a wrong state were refused;
 *   the port is closed after it; keel's Cancel reaches the app; `localhost` never sent.
 * - P15: the token Sign in with OnlyWorlds gets, and the token the password sign-in asks for (through
 *   Settings' own password form), are named "OnlyWorlds app" on the account's token list; a seat the
 *   app makes (an AI link of a world of the account's own, redeemed in the app's join door) is
 *   labelled "OnlyWorlds app". What the run made there (its tokens, the seat, the link) is removed
 *   after by the ids it recorded; the world stays, since the API has no world delete.
 */
import { test, expect, chromium, type Page } from 'playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { launchApp, sleep, type App } from '../lib/app';
import { freshAtlas } from '../lib/world';

const KEEL = 'https://keel-staging.onrender.com';
const LOGIN = process.env.OW_SUITE_KEEL_LOGIN ?? '';
const PASSWORD = process.env.OW_SUITE_KEEL_PASSWORD ?? '';
test.skip(process.env.OW_SUITE_KEEL !== '1' || !LOGIN || !PASSWORD, 'OW_SUITE_KEEL=1 with the owner\'s test account (OW_SUITE_KEEL_LOGIN, OW_SUITE_KEEL_PASSWORD): keel\'s test site must know onlyworlds-desktop');
test.describe.configure({ mode: 'serial' });
test.setTimeout(300_000);

const lines = (f: string): string[] => (existsSync(f) ? readFileSync(f, 'utf8').split(/\r?\n/).filter(Boolean) : []);
const toasts = (app: App) => app.page.evaluate(() => [...document.querySelectorAll('#toast-container > *')].map(t => (t as HTMLElement).innerText.trim()));

/** The press in Settings, and the address the shell was asked to open in the person's browser. */
async function press(app: App): Promise<URL> {
  await app.page.evaluate(() => { location.hash = '#/settings/onlyworlds'; });
  const btn = app.page.locator('[data-action="sign-in-onlyworlds"]').first();
  await expect(btn).toBeVisible({ timeout: 20000 });
  const before = lines(join(app.dataDir, 'opened.log')).length;
  await btn.click();
  await expect.poll(() => lines(join(app.dataDir, 'opened.log')).length, { timeout: 20000 }).toBeGreaterThan(before);
  return new URL(lines(join(app.dataDir, 'opened.log')).slice(before)[0]);
}

/**
 * The person's browser on keel's page: sign in, then answer the consent with `allow` (or Cancel).
 * keel's own pages are read by their roles and words, as a person reads them.
 */
async function inTheBrowser(authorize: URL, allow: boolean): Promise<{ landed: string; text: string }> {
  const browser = await chromium.launch();
  const ctx = await browser.newContext();
  const page: Page = await ctx.newPage();
  try {
    await page.goto(authorize.href, { timeout: 90_000 });
    const user = page.locator('input[type="email"], input[name*="user" i], input[name*="login" i], input[name*="email" i]').first();
    if (await user.isVisible({ timeout: 30_000 }).catch(() => false)) {
      await user.fill(LOGIN);
      await page.locator('input[type="password"]').first().fill(PASSWORD);
      await page.locator('button[type="submit"], input[type="submit"]').first().click();
    }
    const choice = allow
      ? page.getByRole('button', { name: /allow|continue|approve|sign in|yes/i }).first()
      : page.getByRole('button', { name: /cancel|deny|no/i }).first();
    await choice.click({ timeout: 60_000 });
    await page.waitForURL(/^http:\/\/127\.0\.0\.1:\d+\/signin\/callback/, { timeout: 60_000 });
    return { landed: page.url(), text: await page.innerText('body').catch(() => '') };
  } finally { await browser.close(); }
}

/** keel's SDK, an ES module, loaded when a case needs it. */
const sdk = async (token: string): Promise<any> => {
  const { OwV2Client } = await import('@onlyworlds/sdk');
  return new OwV2Client({ apiKey: token, baseUrl: `${KEEL}/api/v2`, client: 'atlas' });
};

async function tokensNamed(token: string): Promise<{ name: string }[]> {
  const c = await sdk(token);
  return (await c.listAccountTokens()) as { name: string }[];
}

// closed in the clean-up's afterAll, after it records what the app holds (gate 3's NOTE-W)
let app: App;

test('P12: the real answer signs in, after another program\'s request and a wrong state were refused; the port closes; P15: the token is named OnlyWorlds app', async () => {
  app = await launchApp();
  await freshAtlas(app.page);
  const authorize = await press(app);
  expect(authorize.origin).toBe(KEEL);
  expect(authorize.href).not.toContain('localhost');
  const port = Number(new URL(authorize.searchParams.get('redirect_uri')!).port);
  expect((await fetch(`http://127.0.0.1:${port}/favicon.ico`)).status).toBe(404);
  expect((await fetch(`http://127.0.0.1:${port}/signin/callback?state=forged&code=forged`)).status).toBe(400);
  try {
    const { landed, text } = await inTheBrowser(authorize, true);
    console.log('the browser landed on', new URL(landed).origin + new URL(landed).pathname, '|', text.slice(0, 80));
    expect(text).toMatch(/go back to the app/i);
    await expect.poll(() => app.page.evaluate(() => Boolean((window as any).__atlasTestApi.getState().registry.account_token)), { timeout: 30000 }).toBe(true);
    expect(await fetch(`http://127.0.0.1:${port}/`).then(() => 'open', () => 'closed')).toBe('closed');
    const id = await noteHeld(app);
    const token = await app.page.evaluate(() => (window as any).__atlasTestApi.getState().registry.account_token as string);
    const rows = (await (await sdk(token)).listAccountTokens()) as TokenRow[];
    const held = rows.find(r => r.id === id);
    console.log('the token Sign in with OnlyWorlds got is named:', held?.name ?? '(not found)');
    expect(held?.name).toBe('OnlyWorlds app');
    const names = (await tokensNamed(token)).map(t => t.name);
    console.log('tokens on the account:', names.join(' | '));
    expect(names).toContain('OnlyWorlds app');
  } finally { await noteHeld(app); }
});

test('P12: a sign-in cancelled in the browser: keel\'s error reaches the page, the app says it was cancelled and offers it again', async () => {
  if (!app || app.proc.exitCode !== null) app = await launchApp();
  await freshAtlas(app.page);
  try {
    const authorize = await press(app);
    await inTheBrowser(authorize, false);
    await expect.poll(() => toasts(app), { timeout: 30000 }).toEqual(expect.arrayContaining([expect.stringContaining('cancelled')]));
    await expect(app.page.locator('[data-action="sign-in-onlyworlds"]').first()).toBeEnabled();
    expect(await app.page.evaluate(() => (window as any).__atlasTestApi.getState().registry.account_token ?? null)).toBeNull();
  } finally { await noteHeld(app); }
});

/**
 * What the run made on the test site, removed after by the ids it recorded (the owner's reply, 2a).
 * `held`: every token the app held, newest last, kept the moment the app holds it (each case's
 * `finally`, the gate's SHOULD-5), with its id once found: keel's `tokenId` where the app has it
 * (`account_token_id`), else the account's live row with its last four (the gate's NOTE-T).
 */
const made: { held: { token: string; id: string | null; by: 'tokenId' | 'last four' | null; clash?: number }[]; seats: { world: string; seat: string }[]; links: { world: string; link: string }[]; world: string | null } = { held: [], seats: [], links: [], world: null };

type TokenRow = { id: string; name: string; last4: string; last_used_at: string | null; revoked: boolean };
/**
 * The token the app holds, recorded for removal: only a token this run held itself, never one found
 * by a name or a time (the gate's SHOULD-1). The token is kept at once; its id is keel's `tokenId`
 * where the app holds one, else found by its last four on the account's live tokens (NOTE-T). Never
 * throws: a token whose id is not found yet is found again in the clean-up. Answers the id.
 */
async function noteHeld(a: App | undefined): Promise<string | null> {
  if (!a) return null;
  const reg = await a.page.evaluate(() => {
    const r = (window as any).__atlasTestApi.getState().registry;
    return { token: (r.account_token ?? null) as string | null, id: (r.account_token_id ?? null) as string | null };
  }).catch(() => ({ token: null, id: null }));
  if (!reg.token) return null;
  let h = made.held.find(x => x.token === reg.token);
  if (!h) { h = { token: reg.token, id: null, by: null }; made.held.push(h); }
  if (!h.id && reg.id) { h.id = reg.id; h.by = 'tokenId'; console.log(`recorded token ${h.id} by keel's tokenId`); }
  if (!h.id) await findByLastFour(h);
  return h.id;
}
/**
 * A token's id by its last four, only where exactly one live "OnlyWorlds app" row has them; two or
 * more is a clash, and no id is recorded (gate 3's NOTE-T): the clean-up then fails and names it.
 */
function byLastFour(rows: TokenRow[], token: string): { id: string | null; clash: number } {
  const same = rows.filter(r => !r.revoked && r.name === 'OnlyWorlds app' && r.last4 === token.slice(-4));
  return same.length === 1 ? { id: same[0].id, clash: 0 } : { id: null, clash: same.length > 1 ? same.length : 0 };
}
const clashSays = (token: string, n: number) => `${n} live "OnlyWorlds app" tokens end in ${token.slice(-4)}, so none was recorded by its last four`;
async function findByLastFour(h: { token: string; id: string | null; by: 'tokenId' | 'last four' | null; clash?: number }): Promise<void> {
  try {
    const rows = (await (await sdk(h.token)).listAccountTokens()) as TokenRow[];
    const { id, clash } = byLastFour(rows, h.token);
    h.clash = clash;
    if (id) { h.id = id; h.by = 'last four'; console.log(`recorded token ${h.id} by its last four (the app held no tokenId)`); }
  } catch { /* found again in the clean-up */ }
}

/** A fresh app on the account through Settings' own password form, as a person signs in there. */
async function signInWithThePasswordForm(a: App): Promise<string> {
  await a.page.evaluate(() => { location.hash = '#/settings/onlyworlds'; });
  const form = a.page.locator('[data-role="account-password-form"]');
  await expect(form, 'Settings, OnlyWorlds: the password form').toBeVisible({ timeout: 20000 });
  // set from inside the page, as typing sets them: a fill()'s value can be quoted in a failure's log,
  // and the account's login and password are never printed (the owner's reply, 2a)
  await expect(form.locator('input[name="account-login"]')).toBeEditable();
  await a.page.evaluate(({ login, password }) => {
    const set = (name: string, v: string) => {
      const el = document.querySelector<HTMLInputElement>(`[data-role="account-password-form"] input[name="${name}"]`)!;
      el.focus(); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    set('account-login', login); set('account-password', password);
  }, { login: LOGIN, password: PASSWORD });
  const press = form.locator('[data-action="account-sign-in-password"]');
  await expect(press).toBeEnabled();
  await press.click();
  // keel's test site may take some seconds after a quiet spell (the owner's reply, 2a)
  await expect.poll(async () => {
    const st = await a.page.evaluate(() => ({
      token: Boolean((window as any).__atlasTestApi.getState().registry.account_token),
      error: (document.querySelector('[data-role="account-token-error"]:not([hidden])') as HTMLElement | null)?.innerText ?? '',
    }));
    if (st.error) throw new Error(`the password sign-in was refused: ${st.error}`);
    return st.token;
  }, { timeout: 90000, intervals: [1000] }).toBe(true);
  return a.page.evaluate(() => (window as any).__atlasTestApi.getState().registry.account_token as string);
}

test('P15: the password sign-in asks for a token named OnlyWorlds app, never one read from the user agent', async () => {
  if (!app || app.proc.exitCode !== null) app = await launchApp();
  await freshAtlas(app.page);
  try {
    const t = await signInWithThePasswordForm(app);
    const id = await noteHeld(app);
    const rows = (await (await sdk(t)).listAccountTokens()) as TokenRow[];
    const held = rows.find(r => r.id === id);
    console.log('the token the app holds is named:', held?.name ?? '(not found)');
    expect(held, "the token the app holds, on the account's token list").toBeTruthy();
    expect(held!.name).toBe('OnlyWorlds app');
    expect(held!.name, 'no label read from the user agent').not.toMatch(/Edge|Chrome|browser/i);
  } finally { await noteHeld(app); }
});

test('P15: a seat the app makes is labelled OnlyWorlds app on the world\'s Members list', async () => {
  if (!app || app.proc.exitCode !== null) app = await launchApp();
  await freshAtlas(app.page);
  let owner: any = null;
  let world: { id: string; name: string } | undefined;
  let before: string[] | null = null;
  try {
    const t = await signInWithThePasswordForm(app);
    await noteHeld(app);
    owner = await sdk(t);
    // the account's own world on the test site, made by the owner and kept (Ask 3's reply): never made here
    const WORLD_ID = process.env.OW_SUITE_KEEL_WORLD || 'b8784e45-4ee2-4583-9f14-eea642314bfa';
    const worlds = (await owner.listAccountWorlds()) as { id: string; name: string }[];
    world = worlds.find(w => w.id === WORLD_ID);
    expect(world, `the account's world ${WORLD_ID}`).toBeTruthy();
    made.world = world!.id;
    console.log(`the account's world for the check: "${world!.name}" (${world!.id})`);
    // the AI link, its id read from the world's links before and after (the answer carries the code only)
    const linksBefore = ((await owner.listWorldLinks(world!.id)) as { id: string }[]).map(l => l.id);
    const link = (await owner.createWorldLink(world!.id, { reader: 'agent', days: 1 })) as { code: string; id?: string };
    const linksAfter = ((await owner.listWorldLinks(world!.id)) as { id: string }[]).map(l => l.id).filter(id => !linksBefore.includes(id));
    for (const id of link.id ? [link.id] : linksAfter.slice(0, 1)) made.links.push({ world: world!.id, link: id });
    console.log(`the link made: ${made.links.map(l => l.link).join(', ') || '(no id found)'}`);
    before = ((await owner.listSeats(world!.id)) as { id: string }[]).map(s => s.id);
    // the app's own join door, a home folder set (its world lands in a folder, P13)
    await app.page.evaluate(() => (window as any).__atlasTestApi.setupHomeFolder());
    await app.page.evaluate((code) => { location.hash = `#/join/${code}`; }, link.code);
    const open = app.page.locator('[data-modal="join-world"] [data-action="open"]');
    await expect(open, 'the join dialog').toBeVisible({ timeout: 60000 });
    await open.click();
    let seats: { id: string; name: string }[] = [];
    await expect.poll(async () => {
      seats = (await owner.listSeats(world!.id)) as { id: string; name: string }[];
      return seats.filter(s => !before!.includes(s.id)).length;
    }, { timeout: 90000, intervals: [2000] }).toBeGreaterThan(0);
    const fresh = seats.filter(s => !before!.includes(s.id));
    for (const s of fresh) made.seats.push({ world: world!.id, seat: s.id });
    console.log('the seat the app made:', fresh.map(s => s.name).join(' | '));
    expect(fresh.map(s => s.name)).toEqual(['OnlyWorlds app']);
  } finally {
    await noteHeld(app);
    // a seat that came after a failed wait is the run's too (the gate's SHOULD-5)
    if (owner && world && before) {
      const now = ((await owner.listSeats(world.id).catch(() => [])) as { id: string }[]).map(s => s.id);
      for (const id of now.filter(id => !before!.includes(id) && !made.seats.some(s => s.seat === id))) made.seats.push({ world: world.id, seat: id });
    }
  }
});

/**
 * The gate's SHOULD-1: a bystander, another sign-in on the account during the run (an owner's own, or
 * another crew's), named as the app names its token and used inside the run's window. The run must
 * never record it; it is revoked first in the clean-up, by its own id with its own token, whatever
 * else the run holds (the gate's SHOULD-5). Its id is keel's `tokenId` where sent, else its last four.
 */
const bystander: { token: string | null; id: string | null; by: string; clash: number } = { token: null, id: null, by: '', clash: 0 };
test.beforeAll(async () => {
  if (!LOGIN || !PASSWORD) return;
  const { OwV2Client } = await import('@onlyworlds/sdk');
  const who = LOGIN.includes('@') ? { email: LOGIN } : { username: LOGIN };
  const minted = await new OwV2Client({ baseUrl: `${KEEL}/api/v2`, client: 'atlas' }).signInWithPassword({ ...who, password: PASSWORD, tokenName: 'OnlyWorlds app' }) as { token: string; tokenId?: string };
  bystander.token = minted.token;
  if (minted.tokenId) { bystander.id = minted.tokenId; bystander.by = "keel's tokenId"; }
  // used inside the run's window, as another sign-in on the account would be
  const rows = (await (await sdk(minted.token)).listAccountTokens()) as TokenRow[];
  if (!bystander.id) { ({ id: bystander.id, clash: bystander.clash } = byLastFour(rows, minted.token)); bystander.by = 'its last four'; }
  console.log(`the bystander: ${bystander.id ?? '(no id found)'}, recorded by ${bystander.by}`);
});

test.afterAll(async () => {
  // 0. what the app holds, recorded before it closes: a case that timed out may not have run its own `finally` yet (gate 3's NOTE-W)
  await noteHeld(app);
  await app?.close().catch(() => app?.kill());
  const failed: string[] = [];
  // 1. the bystander first, by its own id with its own token, whatever else the run holds
  let bystanderLive: boolean | null = null;
  const recordedTheBystander = bystander.id !== null && made.held.some(h => h.id === bystander.id);
  if (bystander.token) {
    const mine = await sdk(bystander.token);
    if (!bystander.id) {
      const rows = (await mine.listAccountTokens().catch(() => [])) as TokenRow[];
      ({ id: bystander.id, clash: bystander.clash } = byLastFour(rows, bystander.token!));
    }
    if (!bystander.id) failed.push(bystander.clash ? `the bystander: ${clashSays(bystander.token!, bystander.clash)}; it was not revoked` : 'the bystander: its id was never found, so it could not be revoked');
    else {
      try {
        const rows = (await mine.listAccountTokens()) as TokenRow[];
        bystanderLive = rows.some(r => r.id === bystander.id && !r.revoked);
      } catch (e: any) { failed.push(`the bystander ${bystander.id}: its list failed (${e?.status ?? e})`); }
      await mine.revokeAccountToken(bystander.id).then(() => console.log(`revoked the bystander ${bystander.id}`), (e: any) => failed.push(`the bystander ${bystander.id}: revoke failed (${e?.status ?? e})`));
    }
  }
  // 2. what the run made goes, by the ids it recorded; the world stays (no world delete)
  for (const h of made.held) if (!h.id) await findByLastFour(h);
  for (const h of made.held) if (!h.id) failed.push(h.clash ? `a token the app held: ${clashSays(h.token, h.clash)}; it was not revoked` : `a token the app held (last four ${h.token.slice(-4)}): no live id found to revoke`);
  // the clean-up's own token: the newest the app held that keel still answers to; it is revoked last
  let owner: any = null;
  let own: string | null = null;
  for (const h of [...made.held].reverse()) {
    if (!h.id) continue;
    const c = await sdk(h.token);
    if (await c.listAccountTokens().then(() => true, () => false)) { owner = c; own = h.id; break; }
  }
  const tokenIds = [...new Set(made.held.map(h => h.id).filter((id): id is string => Boolean(id)))];
  if (!owner && (made.seats.length || made.links.length || tokenIds.length)) {
    failed.push(`no token the run held still answers, so these were not removed: ${[...made.seats.map(s => `seat ${s.seat}`), ...made.links.map(l => `link ${l.link}`), ...tokenIds.map(id => `token ${id}`)].join(', ')}`);
  } else if (owner) {
    for (const s of made.seats) await owner.removeSeat(s.world, s.seat).then(() => console.log(`removed seat ${s.seat}`), (e: any) => failed.push(`seat ${s.seat}: remove failed (${e?.status ?? e})`));
    for (const l of made.links) await owner.revokeWorldLink(l.world, l.link).then(() => console.log(`revoked link ${l.link}`), (e: any) => failed.push(`link ${l.link}: revoke failed (${e?.status ?? e})`));
    const order = tokenIds.sort((a, b) => Number(a === own) - Number(b === own));
    for (const id of order) {
      const by = made.held.find(h => h.id === id)?.by;
      await owner.revokeAccountToken(id).then(() => console.log(`revoked token ${id} (recorded by ${by})`), (e: any) => failed.push(`token ${id}: revoke failed (${e?.status ?? e})`));
    }
  }
  if (made.world) console.log(`kept: the world ${made.world} (the API has no world delete)`);
  if (failed.length) throw new Error(`the clean-up left something on the test site: ${failed.join('; ')}`);
  // SHOULD-1: the run never recorded the bystander, and it was live when the clean-up began
  expect(recordedTheBystander, 'the run recorded a token it did not make').toBe(false);
  if (bystander.token) expect(bystanderLive, 'a token the run did not make was live when the clean-up began').toBe(true);
});
