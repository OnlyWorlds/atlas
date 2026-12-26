/**
 * What a strand of five does on Home (Atlas 1.120.0; the older form since 1.144.0, begun no more: the
 * journeys from an empty world are strand-three.spec.ts): Edit writing only what changed; the ⋯ menu's Use
 * another; a pull that takes the strand; an established world's first Home; the writing room frame's Pick on
 * Home; the same place's menu at a phone's width; and the copy a whole one asks for.
 */
import { test, expect, type Page } from './engine';

const AT = '2026-10-31T00:00:00.000Z';
const N1 = '0192a000-0000-7000-8000-000000900001';
const E1 = '0192a000-0000-7000-8000-000000900011';
const L1 = '0192a000-0000-7000-8000-000000900021';
const L2 = '0192a000-0000-7000-8000-000000900022';
const C1 = '0192a000-0000-7000-8000-000000900031';
const C2 = '0192a000-0000-7000-8000-000000900032';
const GONE_L = '0192a000-0000-7000-8000-0000009000e2';

async function freshBoot(page: Page) {
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.evaluate(async () => { await (window as any).__atlasTestApi.resetAll(); });
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.waitForSelector('.atlas-shell');
}

/** A new browser world, on its Home. */
async function setupWorld(page: Page, name = 'Ember Hollow'): Promise<string> {
  await freshBoot(page);
  await page.evaluate(async () => {
    const api = (window as any).__atlasTestApi;
    const root = await navigator.storage.getDirectory();
    api.setNextDirectory(await root.getDirectoryHandle('strand-journey-root', { create: true }));
  });
  await page.evaluate(() => (window as any).__atlasTestApi.setupHomeFolder());
  await page.waitForSelector('[data-action="create-local"]');
  await page.click('[data-action="create-local"]');
  const dialog = page.locator('[data-modal="create-world"]');
  await page.locator('input[name="world-name"]').waitFor();
  // Firefox has no folder mode, so its dialog draws no choice: a browser world is the only kind there.
  const where = dialog.locator('input[name="where"][value="browser"]');
  if (await where.count()) await where.check();
  await page.fill('input[name="world-name"]', name);
  await dialog.locator('[data-action="pick"]').click();
  await page.waitForFunction(() => {
    const s = (window as any).__atlasTestApi.getState();
    return !!s.active?.worldId && !s.data.loading;
  });
  const wid = await page.evaluate(() => (window as any).__atlasTestApi.getState().active.worldId as string);
  await go(page, `#/w/${wid}/home`);
  await expect(page.locator('.atlas-world-home')).toBeVisible();
  return wid;
}

const go = (page: Page, hash: string) => page.evaluate((h) => { window.location.hash = h; }, hash);

/** Home opened again: another room, then back. */
async function reopenHome(page: Page, wid: string): Promise<void> {
  await go(page, `#/w/${wid}/settings`);
  await expect(page.locator('.atlas-world-home')).toHaveCount(0);
  await go(page, `#/w/${wid}`);
  await expect(page.locator('.atlas-world-home')).toBeVisible();
}

async function put(page: Page, type: string, id: string, name: string, extra: Record<string, unknown> = {}): Promise<void> {
  await page.evaluate(async ({ type, id, name, extra, at }) => {
    const api = (window as any).__atlasTestApi;
    const store = api.getActiveStore();
    await store.createElementVerbatim(type, { id, type, name, local_updated_at: at, ...extra });
    api.patchData(await store.listElements());
  }, { type, id, name, extra, at: AT });
}

async function setMark(page: Page, mark: unknown): Promise<void> {
  await page.evaluate(async (m) => {
    const api = (window as any).__atlasTestApi;
    await api.getActiveStore().writeWorldMeta({ x_strand: m });
    const { getState, patchActiveMeta } = await import('/src/core/state.ts');
    patchActiveMeta(getState().active!.worldId, { x_strand: m } as never);
  }, mark);
}

async function patchEntry(page: Page, patch: Record<string, unknown>): Promise<void> {
  await page.evaluate(async (p) => {
    const { getState, patchSlice } = await import('/src/core/state.ts');
    const reg = await import('/src/registry/registry.ts');
    const s = getState();
    const next = (reg as any).updateWorldEntry(s.registry, s.active!.worldId, p);
    (reg as any).saveRegistry(next);
    patchSlice('registry', next);
  }, patch);
}

async function markOnDisk(page: Page): Promise<unknown> {
  return page.evaluate(async () => ((await (window as any).__atlasTestApi.getActiveStore().readWorldMeta()).x_strand ?? null));
}
async function onDisk(page: Page, id: string): Promise<Record<string, unknown>> {
  return page.evaluate(async (i) => (await (window as any).__atlasTestApi.getActiveStore().listElements()).find((e: any) => e.id === i) ?? {}, id);
}
const head = (page: Page) => page.locator('[data-role="home-tabs"]');
const tab = (page: Page, t: 'picture' | 'strand') => page.locator(`[data-role="home-tabs"] [data-tab="${t}"]`);
const card = (page: Page) => page.locator('[data-role="strand-card"][data-mode="make"]');
const cardTitle = (page: Page) => card(page).locator('.atlas-home-strand-card-title > span:last-child');
const field = (page: Page, f: 'name' | 'text' | 'when') => card(page).locator(`[data-field="${f}"]`);
const box = (page: Page, slot: string) => page.locator(`[data-role="home-strand"] [data-box="${slot}"]`);
const boxName = (page: Page, slot: string) => box(page, slot).locator('.atlas-home-strand-name');
const cell = (page: Page, slot: string) => page.locator(`[data-role="home-strand"] [data-slot="${slot}"]`);
const said = (page: Page) => page.locator('[data-role="strand-say"]');
/** Edit here, from the box's menu (1.122.0: the box draws no row of buttons). */
async function editHere(page: Page, slot: string): Promise<void> {
  await box(page, slot).locator('[data-act="more"]').click();
  await box(page, slot).locator('.atlas-home-strand-menu [data-act="edit"]').click();
}
/** A world with a strand set and room around it, past its first opening. */
async function seeded(page: Page, mark: unknown, storyExtra: Record<string, unknown> = {}): Promise<string> {
  const wid = await setupWorld(page);
  await put(page, 'narrative', N1, 'The Long Road', { supertype: 'Book', events: [E1], ...storyExtra });
  await put(page, 'event', E1, 'The Fire', { locations: [L1], characters: [], description: 'Smoke over the hills.', start_date: 40 });
  await put(page, 'location', L1, 'The Harbour');
  await put(page, 'location', L2, 'The Lighthouse');
  await put(page, 'character', C1, 'Mira');
  await put(page, 'character', C2, 'Ilse');
  await setMark(page, mark);
  await page.evaluate(async () => { ((await import('/src/middle/home-strand.ts')) as any).resetStrandTabForTests(); });
  await reopenHome(page, wid);
  return wid;
}

test('Edit writes only the fields changed; a change meanwhile writes nothing and is said', async ({ page }) => {
  await seeded(page, { narrative: N1, event: E1, location: L1 });
  await expect(tab(page, 'strand')).toHaveAttribute('aria-selected', 'true');
  await editHere(page, 'event');
  const edit = page.locator('[data-role="strand-card"][data-mode="edit"]');
  await expect(edit.locator('[data-field="name"]')).toBeFocused();
  await expect(edit.locator('[data-field="when"]')).toHaveValue('40');
  await edit.locator('[data-field="name"]').fill('The Great Fire');
  await edit.locator('[data-act="save"]').click();
  await expect(boxName(page, 'event')).toHaveText('The Great Fire');
  await expect(boxName(page, 'event')).toBeFocused();
  expect(await onDisk(page, E1)).toMatchObject({ name: 'The Great Fire', description: 'Smoke over the hills.', start_date: 40 });

  await editHere(page, 'event');
  await edit.locator('[data-field="text"]').fill('Mine.');
  // Another tab or pane writes the description meanwhile.
  await page.evaluate(async (id) => {
    const api = (window as any).__atlasTestApi;
    await api.getActiveStore().updateElement(id, { description: 'Theirs.' });
  }, E1);
  await edit.locator('[data-act="save"]').click();
  await expect(said(page)).toHaveText('The Great Fire changed meanwhile. What you typed is kept: Save again to write it.');
  expect((await onDisk(page, E1)).description).toBe('Theirs.');
  await expect(edit.locator('[data-field="text"]')).toHaveValue('Mine.');
  // The second Save is a knowing choice: it writes (the code gate's C4).
  await edit.locator('[data-act="save"]').click();
  await expect(edit).toHaveCount(0);
  expect((await onDisk(page, E1)).description).toBe('Mine.');

  // Escape on an Edit: back to the box, the focus on Edit, nothing written.
  await editHere(page, 'event');
  await edit.locator('[data-field="text"]').fill('Never saved.');
  await edit.locator('[data-field="text"]').press('Escape');
  await expect(edit).toHaveCount(0);
  // Edit here sits in the closed menu: the focus on the menu's button (1.122.0).
  await expect(box(page, 'event').locator('[data-act="more"]')).toBeFocused();
  expect((await onDisk(page, E1)).description).toBe('Mine.');
});

test('C1 and C2: a reopened Edit takes a change made meanwhile; a typed name never crosses to the next main character', async ({ page }) => {
  await seeded(page, { narrative: N1, event: E1, location: L1 }, { protagonist: C1 });
  const edit = page.locator('[data-role="strand-card"][data-mode="edit"]');
  // C1: a name typed on the Event, another box's Edit opened and cancelled, the description changed elsewhere.
  await editHere(page, 'event');
  await edit.locator('[data-field="name"]').fill('The Great Fire');
  await editHere(page, 'character');
  await edit.locator('[data-act="cancel"]').click();
  await page.evaluate(async (id) => {
    const api = (window as any).__atlasTestApi;
    await api.getActiveStore().updateElement(id, { description: 'Ash everywhere.' });
    api.patchData(await api.getActiveStore().listElements());
  }, E1);
  await editHere(page, 'event');
  await expect(edit.locator('[data-field="text"]')).toHaveValue('Ash everywhere.');
  await edit.locator('[data-act="save"]').click();
  await expect(edit).toHaveCount(0);
  expect(await onDisk(page, E1)).toMatchObject({ name: 'The Great Fire', description: 'Ash everywhere.' });

  // C2: a name typed on Mira; the story's main character becomes Ilse elsewhere.
  await editHere(page, 'character');
  await edit.locator('[data-field="name"]').fill('Mira the Bold');
  await editHere(page, 'event');
  await edit.locator('[data-act="cancel"]').click();
  await page.evaluate(async ({ n, c }) => {
    const api = (window as any).__atlasTestApi;
    await api.getActiveStore().updateElement(n, { protagonist: c });
    api.patchData(await api.getActiveStore().listElements());
  }, { n: N1, c: C2 });
  await expect(boxName(page, 'character')).toHaveText('Ilse');
  await editHere(page, 'character');
  await expect(edit.locator('[data-field="name"]')).toHaveValue('Ilse');
  await edit.locator('[data-act="save"]').click();
  await expect(edit).toHaveCount(0);
  expect((await onDisk(page, C2)).name).toBe('Ilse');
  expect((await onDisk(page, C1)).name).toBe('Mira');
});

test('C3: a view-only world\'s pull takes its strand, and the head stays for the visit', async ({ page }) => {
  const wid = await seeded(page, { narrative: N1, event: E1, location: L1 });
  await patchEntry(page, { copy_of: { world_id: 'elsewhere' } });
  await reopenHome(page, wid);
  await expect(head(page)).toBeVisible();
  await expect(page.locator('[data-role="strand-read-only"]')).toBeVisible();
  // A pull takes the mark away.
  await page.evaluate(async () => {
    const { getState, patchActiveMeta } = await import('/src/core/state.ts');
    patchActiveMeta(getState().active!.worldId, { x_strand: undefined } as never);
  });
  await page.waitForTimeout(300);
  await expect(head(page)).toBeVisible();
  // Home's next opening reads afresh: nothing to show here, the picture alone.
  await reopenHome(page, wid);
  await expect(head(page)).toHaveCount(0);
});

test('the ⋯ menu\'s Use another: the promise first, the second press writes, the Event untouched', async ({ page }) => {
  await seeded(page, { narrative: N1, event: E1, location: L1 }, { protagonist: C1 });
  const more = box(page, 'character').locator('[data-act="more"]');
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  // Escape closes the menu, the focus back on ⋯.
  await page.keyboard.press('Escape');
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await expect(more).toBeFocused();
  await expect(page.locator('.atlas-world-home')).toBeVisible();
  await more.click();
  await box(page, 'character').getByRole('button', { name: 'Use another character' }).click();
  await box(page, 'character').locator('[data-act="pick"]').click();
  await box(page, 'character').locator('[data-role="strand-filter"]').fill('Ilse');
  await box(page, 'character').locator('[role="option"]', { hasText: 'Ilse' }).click();
  await expect(box(page, 'character').locator('[data-role="strand-promise"]')).toHaveText('Ilse will be the main character in place of Mira.');
  expect((await onDisk(page, N1)).protagonist).toBe(C1);
  await box(page, 'character').locator('[data-act="confirm"]').click();
  await expect(boxName(page, 'character')).toHaveText('Ilse');
  expect((await onDisk(page, N1)).protagonist).toBe(C2);
  expect((await onDisk(page, E1)).characters).toEqual([]);
});

test('an established world\'s first Home is as before: the head, the Picture tab, its picture', async ({ page }) => {
  const wid = await setupWorld(page);
  await put(page, 'character', C1, 'Mira');
  await put(page, 'location', L1, 'The Harbour');
  await put(page, 'event', E1, 'The Fire');
  await page.evaluate(async () => { ((await import('/src/middle/home-strand.ts')) as any).resetStrandTabForTests(); });
  await reopenHome(page, wid);
  await expect(head(page)).toBeVisible();
  await expect(tab(page, 'picture')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#atlas-home-tabpanel [data-role="home-grow-picture"], #atlas-home-tabpanel [data-role="home-picture"]')).toHaveCount(1);
  await expect(page.locator('[data-role="home-strand"]')).toHaveCount(0);
  // Strand pressed: the first question, what the world holds offered over it (1.144.0), nothing written.
  await tab(page, 'strand').click();
  await expect(cardTitle(page)).toHaveText('Start with a story, or something that happened.');
  await expect(page.locator('[data-role="strand-first"]')).toContainText('Your world already has The Fire, Mira and The Harbour.');
  expect(await markOnDisk(page)).toBeNull();
});

test('the writing room frame\'s Pick on Home asks for that part, its Name focused', async ({ page }) => {
  const wid = await seeded(page, { narrative: N1, event: E1, location: GONE_L });
  await patchEntry(page, { writing_initialized: true });
  await go(page, `#/w/${wid}/writing/${N1}`);
  await page.locator('.atlas-tab[data-tab-kind="context"]').click();
  const frame = page.locator('[data-role="strand-frame"]');
  await expect(frame.locator('[data-slot="character"] [data-action="strand-pick-on-home"]')).toHaveText('Pick on Home');
  await frame.locator('[data-slot="location"] [data-action="strand-pick-on-home"]').click();
  await expect(page.locator('.atlas-world-home')).toBeVisible();
  // The main character would be asked first (1.121.0); the frame asked for where it happened.
  await expect(card(page)).toHaveAttribute('data-card-slot', 'location');
  await expect(field(page, 'name')).toBeFocused();
  await expect(cardTitle(page)).toHaveText('Where did The Fire happen?');
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('C6: the same line\'s ⋯ menu stays on screen at 390 with a long place name', async ({ page }) => {
    const wid = await seeded(page, { narrative: N1, event: E1, location: L1 }, { protagonist: C1 });
    await page.evaluate(async ({ l1, c1 }) => {
      const api = (window as any).__atlasTestApi;
      const store = api.getActiveStore();
      await store.updateElement(l1, { name: 'The Long Harbour Under the Seven Grey Lighthouses of Saltmere' });
      await store.updateElement(c1, { location: l1 });
      api.patchData(await store.listElements());
    }, { l1: L1, c1: C1 });
    await reopenHome(page, wid);
    const more = cell(page, 'now').locator('[data-act="more"]');
    await more.click();
    const menu = cell(page, 'now').locator('.atlas-home-strand-menu');
    await expect(menu).toBeVisible();
    const r = await menu.evaluate(el => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, w: window.innerWidth }; });
    expect(r.left).toBeGreaterThanOrEqual(0);
    expect(r.right).toBeLessThanOrEqual(r.w);
    await expect(menu.getByRole('button', { name: 'Use another location' })).toBeVisible();
  });
});

test('a whole strand in a small browser world asks for a copy, though its story has no text; one without a Character does not', async ({ page }) => {
  await setupWorld(page, 'Quiet Ferry');
  const ids = { n: '00000000-0000-4000-8000-0000000000a1', e: '00000000-0000-4000-8000-0000000000a2', l: '00000000-0000-4000-8000-0000000000a3', c: '00000000-0000-4000-8000-0000000000a4', now: '00000000-0000-4000-8000-0000000000a5' };
  const keepsafe = page.locator('[data-role="keepsafe"]');
  await put(page, 'location', ids.l, 'Saltmere Quay');
  await put(page, 'location', ids.now, 'The Drowned Library');
  await put(page, 'event', ids.e, 'The night crossing', { locations: [ids.l] });
  await put(page, 'narrative', ids.n, 'The Lantern Ferry', { events: [ids.e] });
  await put(page, 'character', ids.c, 'Odile Varn', { location: ids.now });
  await setMark(page, { narrative: ids.n, event: ids.e, location: ids.l });
  // The story names no main character yet. Five elements, no text, no map: nothing asks.
  await expect(page.locator('[data-role="home-strand"]')).toBeVisible();
  await expect(keepsafe).toHaveCount(0);
  // The story's main character, already somewhere: the strand is whole, and the copy is asked.
  await page.evaluate(async ({ n, c }) => {
    const api = (window as any).__atlasTestApi;
    await api.getActiveStore().updateElement(n, { protagonist: c });
    api.patchData(await api.getActiveStore().listElements());
  }, { n: ids.n, c: ids.c });
  await expect(boxName(page, 'character')).toHaveText('Odile Varn');
  await expect(boxName(page, 'now')).toHaveText('The Drowned Library');
  await expect(boxName(page, 'event')).toHaveText('The night crossing');
  await expect(boxName(page, 'location')).toHaveText('Saltmere Quay');
  await expect(keepsafe).toBeVisible();
  await expect(keepsafe).toContainText('This world lives only in this browser');
});
