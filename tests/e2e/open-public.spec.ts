/**
 * The open door for a public world (1.123): a visitor with no account opens
 * `#/open/<world>/writing/<chapter>`, says Open to the ask (a card in the
 * middle of the page, the welcome dimmed behind it), and lands in a
 * view-only copy's writing room on that chapter, its scenes in order, no
 * setup and no edit control; the same link again opens the copy with one
 * keyless world read; the owner signed in takes the account path; a held
 * seat for the world stays held; a world the public cannot read keeps the
 * sign-in line. keel is played as its public reader answers today (its
 * api-v2-spec, "the public reader"): `?world=` on every keyless read,
 * `counts` on GET /world, `no-store`, one 404 for a world the public cannot
 * read, 401 on a keyless /changes. The narratives are Blood Meridian's
 * shape as keel serves it.
 */
import { test, expect, type Page, type Route } from './engine';

const V2 = 'https://www.onlyworlds.com/api/v2';
const PUB = '721d154b-43f3-4cc1-b7b4-7ea2b83c401e';
const PRIVATE = '33333333-4444-4555-8666-777777777777';
const TOKEN = 'ow_a_e2e0public0token00000000000000000000000';
const T = '2026-11-06T10:00:00.000Z';
const BOOK = '01a13c6f-8806-7cb5-b60e-b2e8c5787b33';
const CH1 = '01a1b17c-f4a2-7537-ba96-b51d6eb4cc6c';
const SCENES = ['The child', 'The night he was born', 'The way south', 'New Orleans', 'Divested', 'Texas'];
const SCENE_IDS = [
  '01a1b17c-f4a2-707d-bfa1-d6c78ef5f03e', '01a1b17c-f4a2-7d71-b2e6-0118c5e9d652', '01a1b17c-f4a2-761d-8c85-563aa9c6905c',
  '01a1b17c-f4a2-7d8b-b3ed-d9cd00a6b35a', '01a1b17c-f4a2-7e64-9a1b-735272ac08fb', '01a1b17c-f4a2-7349-b13b-75466eff3048',
];

const narr = (id: string, name: string, supertype: string, parent: string | null, order: number | null) =>
  ({ id, type: 'narrative', name, supertype, subtype: 'fictional', parent_narrative: parent, order, story: `${name}.`, updated_at: T, created_at: T });
// Keel's order is not the book's: the scenes come back shuffled, and their `order` sorts them.
const NARRATIVES = [
  narr('01a13c6f-8808-750f-8419-5cd103331b7b', 'My Confession', 'Memoir', null, null),
  narr(BOOK, 'Blood Meridian (the novel)', 'Book', null, null),
  narr('01a1942b-4e87-7c55-998b-72e1347d0ce5', "Green's revival in the rain", 'First page', null, null),
  narr(CH1, 'Chapter I', 'Chapter', BOOK, 1),
  ...[3, 0, 5, 1, 4, 2].map(i => narr(SCENE_IDS[i], SCENES[i], 'Scene', CH1, i + 1)),
  narr('01a1b17c-f4a2-722c-bce6-c9aa9d92ca06', "The father's telling", 'Telling', SCENE_IDS[1], 1),
];
const KID = '01a1b17c-0000-7000-8000-000000000001';
const CHARACTERS = [{ id: KID, type: 'character', name: 'The kid', supertype: 'Runaway', description: 'He can neither read nor write.', updated_at: T, created_at: T }];

interface Keel { worldReads: number; lists: number; keyed: number; requests: Array<{ method: string; url: string; key: boolean }> }

async function playKeel(page: Page, opts: { ownerRows?: boolean; readerOff?: boolean; holdLists?: Promise<void> } = {}): Promise<Keel> {
  const keel: Keel = { worldReads: 0, lists: 0, keyed: 0, requests: [] };
  const noStore = { 'Cache-Control': 'no-store' };
  const notFound = (route: Route) => route.fulfill({ status: 404, headers: noStore, json: { error: { type: 'not_found', code: 'not_found', message: 'World not found.', param: null } } });
  await page.route(`${V2}/**`, async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace('/api/v2', '').replace(/\/$/, '');
    const headers = req.headers();
    const keyless = !headers['api-key'] && !headers['authorization'];
    keel.requests.push({ method: req.method(), url: req.url(), key: !keyless });
    if (keyless) {
      // keel with PUBLIC_READER off: a keyless `world` is today's 401 (api-v2-spec, "the public reader").
      if (opts.readerOff) return route.fulfill({ status: 401, json: { error: { type: 'authentication_error', code: 'invalid_credentials', message: 'No valid API-Key.', param: null, doc_url: 'https://onlyworlds.github.io/api/errors/#invalid_credentials' } } });
      const world = url.searchParams.get('world');
      if (!world || path === '/changes' || path === '/members' || path === '/me') {
        return route.fulfill({ status: 401, headers: noStore, json: { error: { type: 'authentication_error', code: 'invalid_credentials', message: 'No valid API-Key.', param: null } } });
      }
      if (req.method() !== 'GET') return route.fulfill({ status: 401, headers: noStore, json: { error: { type: 'authentication_error', code: 'invalid_credentials', message: 'No valid API-Key.', param: null } } });
      if (world !== PUB) return notFound(route);
      if (path === '/world') {
        keel.worldReads++;
        return route.fulfill({ headers: noStore, json: {
          id: PUB, name: 'Blood Meridian', description: 'The scalp country.', time_basic_unit: 'Year', time_range_current: 1850,
          public_read: true, owner_character: null, created_at: T, updated_at: T,
          counts: { total: NARRATIVES.length + CHARACTERS.length, types: { narrative: NARRATIVES.length, character: CHARACTERS.length } },
        } });
      }
      const [type, one] = path.split('/').filter(Boolean);
      const data = type === 'narrative' ? NARRATIVES : type === 'character' ? CHARACTERS : [];
      if (one) {
        const el = data.find(e => e.id === one);
        return el ? route.fulfill({ headers: noStore, json: el }) : notFound(route);
      }
      keel.lists++;
      await opts.holdLists;
      return route.fulfill({ headers: noStore, json: { data, has_more: false, next_cursor: null } });
    }
    keel.keyed++;
    if (path === '/account') return route.fulfill({ json: { username: 'e2e-owner' } });
    if (path === '/account/worlds') {
      return route.fulfill({ json: { data: opts.ownerRows
        ? [{ id: PUB, name: 'Blood Meridian', role: 'owner', member_role: null, public_read: true, keys: [] }]
        : [] } });
    }
    return route.fulfill({ json: { data: [], has_more: false, next_cursor: null } });
  });
  return keel;
}

async function freshBoot(page: Page) {
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.evaluate(async () => { await (window as any).__atlasTestApi.resetAll(); });
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.waitForSelector('.atlas-shell');
}

/** A fresh load of the app at a hash, the way a link from another site arrives. */
async function arriveAt(page: Page, hash: string) {
  await page.goto('about:blank');
  await page.goto('/' + hash);
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
}

function copies(page: Page) {
  return page.evaluate((id) => {
    const st = (window as any).__atlasTestApi.getState();
    const all = st.registry.worlds.filter((w: any) => w.copy_of?.world_id === id);
    return { count: all.length, ids: all.map((w: any) => w.id), active: st.active?.worldId ?? null, worlds: st.registry.worlds.length };
  }, PUB);
}

const ASK = 'Open a view-only copy of "Blood Meridian" in this browser?';

/** The ask: the house dialog in the middle of the page (1.123.1), never a corner toast. */
function askCard(page: Page) {
  return page.locator('[data-modal="public-ask"]', { hasText: ASK });
}

test.beforeEach(async ({ page }) => { await freshBoot(page); });

for (const tag of ['', ' @firefox']) {
  test(`signed out, a public world's writing link opens a view-only copy on Chapter I, and again with one world read${tag}`, async ({ page }) => {
    const keel = await playKeel(page);
    await arriveAt(page, `#/open/${PUB}/writing/${CH1}`);
    expect(await page.evaluate(() => location.hash)).not.toContain('/open/');
    const ask = askCard(page);
    await expect(ask).toBeVisible();
    await expect(page.locator('.ow-toast', { hasText: ASK })).toHaveCount(0);
    await expect(ask).toHaveAttribute('role', 'dialog');
    await expect(ask.locator('[data-action="sign-in"]')).toBeVisible();
    // In the middle of the page, over the welcome, which is dimmed and inert behind it; focus on Open.
    const box = (await ask.boundingBox())!;
    const view = page.viewportSize()!;
    expect(Math.abs(box.x + box.width / 2 - view.width / 2)).toBeLessThan(2);
    expect(Math.abs(box.y + box.height / 2 - view.height / 2)).toBeLessThan(2);
    await expect.poll(() => page.evaluate(() => !!document.querySelector('.atlas-shell')?.closest('[inert]'))).toBe(true);
    await expect(ask.locator('[data-action="open"]')).toBeFocused();
    // Nothing made before Open: one world read, no list, no copy.
    expect(keel.worldReads).toBe(1);
    expect(keel.lists).toBe(0);
    expect((await copies(page)).count).toBe(0);
    await ask.locator('[data-action="open"]').click();
    await expect(ask).toHaveCount(0);

    await expect.poll(async () => (await copies(page)).count).toBe(1);
    const { ids: [copyId] } = await copies(page);
    expect(copyId).not.toBe(PUB);
    await expect.poll(() => page.evaluate(() => location.hash)).toBe(`#/w/${copyId}/writing/${CH1}`);
    await expect(page.locator('.ow-toast', { hasText: /Opened a view-only copy of "Blood Meridian" from .*\d{4}\./ })).toBeVisible();

    // The room reads with the default labels: no setup, Chapter I chosen, its six scenes in order.
    await expect(page.getByRole('heading', { name: 'Set up writing' })).toHaveCount(0);
    const rows = page.locator('.atlas-writing-tree-row');
    await expect(rows.filter({ hasText: 'Chapter I' })).toHaveClass(/active/);
    await expect.poll(async () => {
      const names = await rows.allInnerTexts();
      return names.map(s => s.trim()).filter(s => SCENES.some(n => s.includes(n))).map(s => SCENES.find(n => s.includes(n)));
    }).toEqual(SCENES);
    // The Telling, the Memoir and the First page are not in the tree.
    await expect(rows.filter({ hasText: "The father's telling" })).toHaveCount(0);
    await expect(rows.filter({ hasText: 'My Confession' })).toHaveCount(0);
    // View only: no create in the tree, no add on a row, no label edit.
    await expect(page.locator('.atlas-writing-sidebar-create-row')).toHaveCount(0);
    await expect(page.locator('.atlas-writing-tree-row-add')).toHaveCount(0);
    await expect(page.locator('.atlas-writing-landing-labels-edit')).toHaveCount(0);
    const entry = await page.evaluate((id) => (window as any).__atlasTestApi.getState().registry.worlds.find((w: any) => w.id === id), copyId);
    expect(entry.copy_of.world_id).toBe(PUB);
    expect(entry.api).toBeUndefined();

    // Nothing went up: every request to keel was a keyless GET naming the world.
    for (const r of keel.requests) {
      expect(r.method).toBe('GET');
      expect(r.key).toBe(false);
      expect(new URL(r.url).searchParams.get('world')).toBe(PUB);
    }
    // One type at a time, one page each: the world read twice (the ask, the build) and 22 lists.
    expect(keel.lists).toBe(22);
    expect(keel.worldReads).toBe(2);

    // The same link again opens the copy as it is: exactly one world read, no list, no second copy.
    await page.evaluate(async () => { await (window as any).__atlasTestApi.landed(); });
    const before = { reads: keel.worldReads, lists: keel.lists };
    await page.evaluate(() => { location.hash = '#/settings/general'; });
    await page.evaluate((id) => { location.hash = `#/open/${id}`; }, PUB);
    await expect.poll(() => page.evaluate(() => location.hash)).toBe(`#/w/${copyId}`);
    expect(keel.worldReads - before.reads).toBe(1);
    expect(keel.lists - before.lists).toBe(0);
    expect((await copies(page)).count).toBe(1);
    await expect(askCard(page)).toHaveCount(0);
  });

  test(`Not now, Escape and a move of the address put the card down, and nothing is made${tag}`, async ({ page }) => {
    const keel = await playKeel(page);
    await arriveAt(page, `#/open/${PUB}/writing/${CH1}`);
    await expect(askCard(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(askCard(page)).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => !!document.querySelector('.atlas-shell')?.closest('[inert]'))).toBe(false);
    // The same link again asks again; Not now puts it down too.
    await page.evaluate(() => { location.hash = '#/settings/general'; });
    await page.evaluate((id) => { location.hash = `#/open/${id}`; }, PUB);
    await expect(askCard(page)).toBeVisible();
    await askCard(page).locator('[data-action="not-now"]').click();
    await expect(askCard(page)).toHaveCount(0);
    // A move of the address (the Back button, another world) puts it down too, and frees the page.
    await page.evaluate(() => { location.hash = '#/settings/general'; });
    await page.evaluate((id) => { location.hash = `#/open/${id}`; }, PUB);
    await expect(askCard(page)).toBeVisible();
    await page.evaluate(() => { location.hash = '#/settings/general'; });
    await expect(askCard(page)).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => !!document.querySelector('.atlas-shell')?.closest('[inert]'))).toBe(false);
    expect(keel.lists).toBe(0);
    expect((await copies(page)).worlds).toBe(0);
  });
}

test.describe('on a touch phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('the card\'s buttons, every toast action, the close and Details take a finger: 44 px or more', async ({ page }) => {
    await playKeel(page);
    await arriveAt(page, `#/open/${PUB}/writing/${CH1}`);
    await expect(askCard(page)).toBeVisible();
    const heights = (sel: string) => page.locator(sel).evaluateAll(els => els.map(e => Math.round(e.getBoundingClientRect().height * 10) / 10));
    const card = await heights('[data-modal="public-ask"] .atlas-modal-actions button');
    expect(card).toHaveLength(3);
    expect(Math.min(...card)).toBeGreaterThanOrEqual(44);
    await askCard(page).locator('[data-action="not-now"]').click();
    // Every kind of toast action: a door's action, and a problem's Copy details and Send feedback.
    await page.evaluate(async () => {
      const { toastManager } = await import('/src/ui/toast-manager.ts');
      toastManager.show('Open "Blood Meridian", from your worlds on OnlyWorlds?', 'info', 0, { actions: [{ label: 'Open', run: () => {} }, { label: 'Sign in', run: () => {} }] });
      toastManager.show('Atlas could not save.', 'error', 0, { actions: [{ label: 'Retry', run: () => {} }], details: 'trace' });
    });
    await page.locator('.ow-toast-details summary').click();
    const toast = await heights('.ow-toast .ow-toast-action');
    expect(toast).toHaveLength(5);
    expect(Math.min(...toast)).toBeGreaterThanOrEqual(44);
    // The close (x) and Details too: the close at least 44 by 44.
    const closeH = await heights('.ow-toast .ow-toast-close');
    const closeW = await page.locator('.ow-toast .ow-toast-close').evaluateAll(els => els.map(e => Math.round(e.getBoundingClientRect().width * 10) / 10));
    const details = await heights('.ow-toast-details summary');
    expect(closeH).toHaveLength(2);
    expect(details).toHaveLength(1);
    expect(Math.min(...closeH, ...closeW, ...details)).toBeGreaterThanOrEqual(44);
    console.log(`[touch] close ${closeW.map((w, i) => `${w}x${closeH[i]}`).join(', ')} | details ${details.join(', ')}`);
    // The smallest measured is the size reported.
    console.log(`[touch] card ${card.join(', ')} | toast actions ${toast.join(', ')}`);
  });

  // The buttons drew their words at the house buttons' 12 px; on a phone the floor is 14 (1.125.3).
  test('both open-link cards draw their button words at 14 px or more, each press 44 px tall', async ({ page }) => {
    await playKeel(page);
    const measure = (modal: string) => page.locator(`[data-modal="${modal}"] .atlas-modal-actions button`).evaluateAll(els =>
      els.map(e => ({ size: parseFloat(getComputedStyle(e).fontSize), height: e.getBoundingClientRect().height })));
    for (const [modal, link, count] of [['public-ask', `#/open/${PUB}/writing/${CH1}`, 3], ['open-sign-in', `#/open/${PRIVATE}/writing`, 2]] as const) {
      await arriveAt(page, link);
      await expect(page.locator(`[data-modal="${modal}"]`)).toBeVisible();
      const buttons = await measure(modal);
      expect(buttons, modal).toHaveLength(count);
      expect(Math.min(...buttons.map(b => b.size)), modal).toBeGreaterThanOrEqual(14);
      expect(Math.min(...buttons.map(b => b.height)), modal).toBeGreaterThanOrEqual(44);
      console.log(`[touch] ${modal}: ${buttons.map(b => `${b.size}px/${Math.round(b.height)}`).join(', ')}`);
    }
  });
});

// The ask comes up with the page: its Not now leaves focus on Home's first control, never the page body (1.125.3).
for (const tag of ['', ' @firefox']) {
  test(`the public ask's Not now leaves focus on Home's first control${tag}`, async ({ page }) => {
    await playKeel(page);
    await arriveAt(page, `#/open/${PUB}/writing/${CH1}`);
    const ask = askCard(page);
    await expect(ask.locator('[data-action="open"]')).toBeFocused();
    await ask.locator('[data-action="not-now"]').focus();
    await page.keyboard.press('Enter');
    await expect(ask).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => {
      const a = document.activeElement;
      const pane = document.querySelector('.atlas-shell .atlas-middle-content');
      const first = pane && Array.from(pane.querySelectorAll<HTMLElement>(
        'button:not([disabled]), a[href]:not([target="_blank"]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])'))
        .find(el => !el.closest('[hidden], [inert]') && el.getClientRects().length > 0);
      return !!a && a !== document.body && a === first;
    })).toBe(true);
  });
}

test('signed in as the owner, the account path opens it, and no copy is offered', async ({ page }) => {
  const keel = await playKeel(page, { ownerRows: true });
  await page.evaluate((token) => {
    const reg = JSON.parse(localStorage.getItem('atlas_worlds_registry') ?? '{"worlds":[]}');
    reg.account_token = token;
    reg.account_username = 'e2e-owner';
    localStorage.setItem('atlas_worlds_registry', JSON.stringify(reg));
  }, TOKEN);
  await arriveAt(page, `#/open/${PUB}/writing/${CH1}`);
  // No world open, the folder picker here (1.125.0, R2): the named where-question at once. Was the Open toast.
  await expect(page.locator('[data-modal="where-ask"] .atlas-modal-title')).toHaveText('Open "Blood Meridian", from your worlds on OnlyWorlds');
  await expect(page.locator('.ow-toast', { hasText: 'from your worlds on OnlyWorlds?' })).toHaveCount(0);
  await expect(page.locator('.ow-toast', { hasText: ASK })).toHaveCount(0);
  await expect(page.locator('[data-modal="public-ask"]')).toHaveCount(0);
  expect(keel.worldReads).toBe(0);
  expect((await copies(page)).count).toBe(0);
});

test('a held seat for the world stays held beside a public copy of it', async ({ page }) => {
  await playKeel(page);
  const seatKey = `atlas-held-seat:${PUB}`;
  const seat = { v: 1, world_id: PUB, world_name: 'Blood Meridian', kind: 'player', key: 'ow_r_' + 'P'.repeat(32), character: { id: CHARACTERS[0].id, name: 'The kid' }, held_at: T, code_tail: 'ab12' };
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [seatKey, JSON.stringify(seat)] as const);
  await arriveAt(page, `#/open/${PUB}`);
  const ask = askCard(page);
  await expect(ask).toBeVisible();
  await ask.locator('[data-action="open"]').click();
  await expect.poll(async () => (await copies(page)).count).toBe(1);
  await page.evaluate(async () => { await (window as any).__atlasTestApi.landed(); });
  // A fresh load settles held seats again against the registry with the copy in it.
  await page.reload();
  await page.waitForSelector('.atlas-shell');
  expect(await page.evaluate((k) => localStorage.getItem(k), seatKey)).toBe(JSON.stringify(seat));
  await expect(page.locator('.ow-toast', { hasText: 'is unused now' })).toHaveCount(0);
});

// Was: the sign-in toast over Settings' login field. Since 1.125.0 (R1): the sign-in card, Settings not opened.
test('a world the public cannot read gets the sign-in card, and nothing is made', async ({ page }) => {
  const keel = await playKeel(page);
  await arriveAt(page, `#/open/${PRIVATE}/writing`);
  await expect(page.locator('[data-modal="open-sign-in"]')).toContainText('This link opens a world on onlyworlds.com. Sign in to Atlas with your OnlyWorlds account and it opens here.');
  await expect(page.locator('input[name="account-login"]')).toHaveCount(0);
  await expect(page.locator('.ow-toast', { hasText: 'view-only copy' })).toHaveCount(0);
  await expect(page.locator('[data-modal="public-ask"]')).toHaveCount(0);
  expect(keel.lists).toBe(0);
  expect((await copies(page)).worlds).toBe(0);
});

test('with keel\'s public reader switched off, a signed-out link gets the sign-in card', async ({ page }) => {
  const keel = await playKeel(page, { readerOff: true });
  await arriveAt(page, `#/open/${PUB}/writing/${CH1}`);
  await expect(page.locator('[data-modal="open-sign-in"]')).toContainText('This link opens a world on onlyworlds.com. Sign in to Atlas with your OnlyWorlds account and it opens here.');
  await expect(page.locator('input[name="account-login"]')).toHaveCount(0);
  await expect(page.locator('.ow-toast', { hasText: 'view-only copy' })).toHaveCount(0);
  await expect(page.locator('[data-modal="public-ask"]')).toHaveCount(0);
  await expect(page.locator('.ow-toast', { hasText: 'could not reach OnlyWorlds' })).toHaveCount(0);
  expect(keel.lists).toBe(0);
  expect((await copies(page)).worlds).toBe(0);
});

test('the public ask\'s Sign in opens the sign-in card, named, with nothing made and Settings not opened (2026-11-22)', async ({ page }) => {
  const keel = await playKeel(page);
  await arriveAt(page, `#/open/${PUB}`);
  const ask = askCard(page);
  await ask.locator('[data-action="sign-in"]').click();
  const card = page.locator('[data-modal="open-sign-in"]');
  await expect(card).toContainText('Sign in to Atlas with your OnlyWorlds account to open "Blood Meridian" here.');
  await expect(ask).toHaveCount(0);
  await expect(page.locator('input[name="account-login"]')).toHaveCount(0);
  expect(keel.lists).toBe(0);
  expect((await copies(page)).worlds).toBe(0);
});

for (const tag of ['', ' @firefox']) {
  test(`a link to one element shows it while the rest of the world comes down, then opens on its page${tag}`, async ({ page }) => {
    let letGo = (): void => {};
    const keel = await playKeel(page, { holdLists: new Promise<void>(r => { letGo = r; }) });
    await page.goto(`/#/open/${PUB}/element/${KID}?type=character`);
    await page.locator('[data-modal="public-ask"] [data-action="open"]').click();
    const card = page.locator('[data-role="loading-overlay"] [data-role="early-element"]');
    await expect(card).toBeVisible();
    // No list has answered: the element was read by itself.
    await expect(card.locator('h2')).toHaveText('The kid');
    await expect(card).toContainText('He can neither read nor write.');
    await expect(card).toContainText('The rest of "Blood Meridian" is on its way.');
    await expect(page.locator('[data-role="loading-status"]')).toHaveText('Asking OnlyWorlds for it…');
    letGo();
    await expect(page.locator('[data-role="loading-overlay"]')).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`/element/${KID}$`));
    await expect(page.locator('.atlas-middle-header')).toContainText('The kid');
    // The one who was reading it by keyboard goes on from its name on its page.
    await expect(page.locator('[data-role="element-name"]')).toBeFocused();
    expect(keel.keyed).toBe(0);
  });
}

test('a link that does not say what its element is shows it as its own list lands', async ({ page }) => {
  await playKeel(page);
  // Every list but the character's waits; without a type nothing is read by itself.
  let letGo = (): void => {};
  const held = new Promise<void>(r => { letGo = r; });
  const alone: string[] = [];
  await page.route(`${V2}/**`, async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.includes(KID)) alone.push(path);
    if (!/\/(world|character)\//.test(path)) await held;
    await route.fallback();
  });
  await page.goto(`/#/open/${PUB}/element/${KID}`);
  await page.locator('[data-modal="public-ask"] [data-action="open"]').click();
  await expect(page.locator('[data-role="early-element"] h2')).toHaveText('The kid');
  await expect(page.locator('[data-role="loading-status"]')).toHaveText(`Downloading 1 of ${NARRATIVES.length + 1} elements…`);
  letGo();
  await expect(page).toHaveURL(new RegExp(`/element/${KID}$`));
  expect(alone).toEqual([]);
});

test('the overlay goes on saying it waits while lists already asked for land', async ({ page }) => {
  await playKeel(page);
  let turnedAway = false;
  await page.route(`${V2}/**`, async route => {
    const path = new URL(route.request().url()).pathname;
    if (/\/narrative\//.test(path) && !turnedAway) {
      turnedAway = true;
      return route.fulfill({ status: 429, headers: { 'Retry-After': '3', 'Access-Control-Expose-Headers': 'Retry-After' }, json: { error: { type: 'rate_limit_error', code: 'rate_limited', message: 'Slow down.', param: null } } });
    }
    if (/\/character\//.test(path)) await new Promise(r => setTimeout(r, 600));
    await route.fallback();
  });
  await page.goto(`/#/open/${PUB}/element/${KID}`);
  await page.locator('[data-modal="public-ask"] [data-action="open"]').click();
  const status = page.locator('[data-role="loading-status"]');
  await expect(status).toContainText('asked Atlas to wait');
  // The character's list lands inside the wait: its element shows, and the line stays.
  await expect(page.locator('[data-role="early-element"] h2')).toHaveText('The kid');
  await expect(status).toContainText('asked Atlas to wait');
  // A screen reader hears the wait and its length.
  await expect(page.getByRole('status').filter({ hasText: 'asked Atlas to wait 3 seconds' })).toHaveCount(1);
  await expect(page).toHaveURL(new RegExp(`/element/${KID}$`), { timeout: 15_000 });
});

test('a card whose code does not load leaves the open as it was', async ({ page }) => {
  await playKeel(page);
  await page.route(/early-element/, route => route.abort());
  await page.goto(`/#/open/${PUB}/element/${KID}?type=character`);
  await page.locator('[data-modal="public-ask"] [data-action="open"]').click();
  await expect(page).toHaveURL(new RegExp(`/element/${KID}$`));
  await expect(page.locator('.atlas-middle-header')).toContainText('The kid');
});
