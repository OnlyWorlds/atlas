/**
 * The fourth element of a small world (1.149.0): made through New, its page opens with Description to write in
 * and how it belongs to tick, and every field one press away. What is typed is saved at a pause and by leaving the box, also
 * when the next press is a tick, the name or another element, and the page says so without moving; a text another
 * hand wrote meanwhile is shown and never written over by itself; every write is read from the file itself. A page with more
 * in it, and one where somebody chose what empty fields do, are as they were.
 */
import { test, expect, type Page } from './engine';

const Q = '0192a000-0000-7000-8000-0000005a0001';
const N = '0192a000-0000-7000-8000-0000005a0002';
const M = '0192a000-0000-7000-8000-0000005a0003';

const go = (page: Page, hash: string) => page.evaluate(h => { window.location.hash = h; }, hash);

/** A new browser world that holds a Character, a Location and an Event, as Home's first cards leave it. */
async function worldOfThree(page: Page): Promise<string> {
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.evaluate(async () => { await (window as any).__atlasTestApi.resetAll(); });
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.evaluate(async () => {
    const { CreateWorldModal } = await import('/src/ui/create-world-modal.ts' as string);
    const { toastManager } = await import('/src/ui/toast-manager.ts' as string);
    new CreateWorldModal(toastManager).open();
  });
  const dialog = page.locator('[data-modal="create-world"]');
  await expect(dialog).toBeVisible();
  const where = dialog.locator('input[name="where"][value="browser"]');
  if (await where.count()) await where.check();
  await page.fill('input[name="world-name"]', 'Grey Shoal');
  await dialog.locator('[data-action="pick"]').click();
  await page.waitForFunction(() => {
    const s = (window as any).__atlasTestApi.getState();
    return !!s.active?.worldId && !s.data.loading;
  });
  return page.evaluate(async ({ Q, N, M }) => {
    const api = (window as any).__atlasTestApi;
    const store = api.getActiveStore();
    await store.createElement('character', { id: M, name: 'Marit Oske', description: 'Mends nets on the quay.' });
    await store.createElement('location', { id: Q, name: 'Hallow Quay', description: 'A harbour town.' });
    await store.createElement('event', { id: N, name: 'The night Joren left' });
    api.patchData(await store.listElements());
    return api.getState().active.worldId as string;
  }, { Q, N, M });
}

const heading = (page: Page) => page.locator('.atlas-middle [data-role="element-name"]');
/** An element made as a person makes one: New in the sidebar, its name, its kind. */
async function makeNew(page: Page, name: string, type = 'character'): Promise<string> {
  await page.locator('.atlas-create-word').click();
  const modal = page.locator('[data-modal="create-element"]');
  await modal.locator('input[name="element-name"]').fill(name);
  await modal.locator(`[data-type="${type}"]`).click();
  await modal.locator('[data-action="create"]').click();
  await expect(modal).toHaveCount(0);
  await expect(heading(page)).toHaveText(name);
  return page.evaluate(n => (window as any).__atlasTestApi.getState().data.elements.find((e: any) => e.name === n).id, name);
}

/** The element's own file, found in this browser's storage by the id in it. */
const file = (page: Page, id: string): Promise<Record<string, any>> => page.evaluate(async want => {
  const look = async (dir: any): Promise<any> => {
    for await (const h of dir.values()) {
      if (h.kind === 'directory') { const hit = await look(h); if (hit) return hit; continue; }
      if (!h.name.endsWith('.json')) continue;
      try { const o = JSON.parse(await (await h.getFile()).text()); if (o.id === want && o.type) return o; } catch { /* being written */ }
    }
    return null;
  };
  return (await look(await navigator.storage.getDirectory())) ?? {};
}, id);

const box = (page: Page) => page.locator('.atlas-short-text');
const tick = (page: Page, id: string) => page.locator(`[data-role="belong"] [data-tie-to="${id}"]`);
const row = (page: Page, id: string) => page.locator('[data-role="belong"] label', { has: page.locator(`[data-tie-to="${id}"]`) });
const showAll = (page: Page) => page.locator('[data-action="show-all-fields"]');
const rows = (page: Page) => page.locator('.atlas-detail .atlas-detail-section [data-field]');
const top = async (page: Page, id: string): Promise<number> => (await row(page, id).boundingBox())!.y;
/** A press as a hand makes it: down where the row is now, a moment, then up there, with no waiting for it to stand still. */
async function press(page: Page, id: string): Promise<void> {
  const b = (await row(page, id).boundingBox())!;
  await page.mouse.move(b.x + 30, b.y + b.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(250);
  await page.mouse.up();
}

for (const tag of ['', ' @firefox']) {
  test(`a Character through New: a line, a Location and an Event, each on disk${tag}`, async ({ page }) => {
    await worldOfThree(page);
    const joren = await makeNew(page, 'Joren Oske');
    await expect(page.locator('[data-role="belong"] legend')).toHaveText('How does Joren Oske belong? Tick all that fit.');
    await expect(page.locator('[data-role="belong"] label')).toHaveText(['was involved in The night Joren left', 'is in Hallow Quay now']);
    await expect(rows(page)).toHaveCount(1);
    await expect(box(page)).not.toBeFocused();
    // One place asks about a Location: no note offers one.
    await expect(page.locator('[data-role="guide-note"][data-note="place-offer"]')).toHaveCount(0);

    // Straight from the box to a tick: the text is saved while the press is down, and the tick still lands.
    await box(page).click();
    await page.keyboard.type('Her brother, who left.');
    const before = [await top(page, N), await top(page, Q)];
    await press(page, Q);
    await expect(tick(page, Q)).toBeChecked();
    await expect.poll(async () => (await file(page, joren)).location).toBe(Q);
    expect((await file(page, joren)).description).toBe('Her brother, who left.');
    // And from one tick to the next.
    await press(page, N);
    await expect(tick(page, N)).toBeChecked();
    await expect.poll(async () => (await file(page, N)).characters).toEqual([joren]);
    await expect(tick(page, Q)).toBeChecked();
    await expect(box(page)).toHaveValue('Her brother, who left.');
    expect([await top(page, N), await top(page, Q)]).toEqual(before);

    // Unticked, what the tick wrote is gone.
    await press(page, Q);
    await expect.poll(async () => (await file(page, joren)).location ?? null).toBeNull();
  });

  test(`a bell at the end of a wall: an Object says where it is and whose, a Phenomenon where it happens, each on disk${tag}`, async ({ page }) => {
    await worldOfThree(page);
    const bell = await makeNew(page, 'The bell', 'object');
    await expect(page.locator('[data-role="belong"] legend')).toHaveText('How does The bell belong? Tick all that fit.');
    await expect(page.locator('[data-role="belong"] label')).toHaveText(['was part of The night Joren left', 'is in Hallow Quay now', 'belongs to Marit Oske']);
    await press(page, Q);
    await expect.poll(async () => (await file(page, bell)).location).toBe(Q);
    await press(page, M);
    await expect.poll(async () => (await file(page, M)).objects).toEqual([bell]);
    const tide = await makeNew(page, 'The high tide', 'phenomenon');
    await press(page, Q);
    await expect.poll(async () => (await file(page, tide)).environments).toEqual([Q]);
    await expect(tick(page, Q)).toBeChecked();
    await press(page, Q);
    await expect.poll(async () => (await file(page, tide)).environments ?? []).toEqual([]);
    if (process.env.LOOK) await page.screenshot({ path: process.env.LOOK });
  });

  test(`typed, then another element pressed in the sidebar: the text is on disk${tag}`, async ({ page }) => {
    await worldOfThree(page);
    const joren = await makeNew(page, 'Joren Oske');
    await box(page).click();
    await page.keyboard.type('Owes the harbour a favour.');
    await page.locator(`.atlas-row[data-element-id="${M}"]`).click();
    await expect(heading(page)).toHaveText('Marit Oske');
    await expect.poll(async () => (await file(page, joren)).description).toBe('Owes the harbour a favour.');
    await page.locator(`.atlas-row[data-element-id="${joren}"]`).click();
    await expect(page.locator('[data-field="description"]')).toContainText('Owes the harbour a favour.');
  });
}

for (const size of [{ name: 'desk', width: 1366, height: 650 }, { name: 'phone', width: 390, height: 844 }]) {
  test(`Saved comes by the label and moves nothing; another hand's text waits under the box, ${size.name}`, async ({ page }) => {
    await worldOfThree(page);
    const joren = await makeNew(page, 'Joren Oske');
    await page.setViewportSize({ width: size.width, height: size.height });
    const saved = page.locator('[data-role="short-saved"]');
    const theirs = page.locator('[data-role="short-theirs"]');
    const at = async () => [(await box(page).boundingBox())!, await top(page, N), await top(page, Q)];
    // The page takes a new width a moment after the window has it.
    let before = await at();
    await expect.poll(async () => { const was = before; before = await at(); return JSON.stringify(before) === JSON.stringify(was); }, { intervals: [250] }).toBe(true);
    await box(page).click();
    await page.keyboard.type('Her brother.');
    await page.locator('.atlas-detail-meta').click();
    await expect(saved).toHaveText('Saved in this browser');
    expect(await at()).toEqual(before);
    const [word, label] = [(await saved.boundingBox())!, (await page.getByText('Description', { exact: true }).boundingBox())!];
    // On a phone beside the label, on a wide page under it, over nothing.
    if (size.name === 'phone') expect(word.x).toBeGreaterThanOrEqual(label.x + label.width);
    else expect(word.y).toBeGreaterThanOrEqual(label.y + label.height - 1);
    await expect(page.getByRole('textbox', { name: 'Description', exact: true })).toHaveValue('Her brother.');
    await box(page).click();
    await page.keyboard.press('End');
    await page.keyboard.type(' He left.');
    await expect(saved).toHaveText('');

    // Another writer, then the tab put away: the browser's blur and the page's own word for it, one after the other.
    await page.evaluate(id => (window as any).__atlasTestApi.getActiveStore().updateElement(id, { description: 'Not her brother.' }), joren);
    await page.evaluate(() => {
      (document.activeElement as HTMLElement).blur();
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(theirs).toContainText('Somebody changed this meanwhile:');
    await expect(theirs).toContainText('Not her brother.');
    expect((await file(page, joren)).description).toBe('Not her brother.');
    // Gone away and back again: the draft and their text are still there.
    await page.evaluate(m => { location.hash = location.hash.replace(/element\/.*/, `element/${m}`); }, M);
    await expect(heading(page)).toHaveText('Marit Oske');
    await page.evaluate(j => { location.hash = location.hash.replace(/element\/.*/, `element/${j}`); }, joren);
    await expect(box(page)).toHaveValue('Her brother. He left.');
    await theirs.getByRole('button', { name: 'Save mine' }).click();
    await expect(saved).toHaveText('Saved in this browser');
    await expect(theirs).toBeEmpty();
    expect((await file(page, joren)).description).toBe('Her brother. He left.');
  });
}

for (const size of [{ name: 'desk', width: 1366, height: 650 }, { name: 'phone', width: 390, height: 844 }]) {
  test(`a pause saves with the caret still in the box, and moves nothing: typing, the caret, the scroll and Ctrl+Z go on, ${size.name}`, async ({ page }) => {
    await worldOfThree(page);
    const joren = await makeNew(page, 'Joren Oske');
    await page.setViewportSize({ width: size.width, height: size.height });
    const saved = page.locator('[data-role="short-saved"]');
    const node = await box(page).elementHandle();
    await box(page).click();
    const long = 'Her brother, who left.\n'.repeat(9);
    await box(page).fill(long);
    await page.keyboard.press('Control+End');
    await page.keyboard.type('He owes the harbour a favour.');
    // The caret in the middle of what is there, the box scrolled to it.
    await box(page).evaluate(e => { const t = e as HTMLTextAreaElement; t.setSelectionRange(30, 34); t.scrollTop = 20; });
    const at = () => box(page).evaluate(e => {
      const t = e as HTMLTextAreaElement;
      const r = t.getBoundingClientRect();
      return { caret: [t.selectionStart, t.selectionEnd], inner: t.scrollTop, box: [r.x, r.y, r.width, r.height], page: document.querySelector('.atlas-middle-body')!.scrollTop, focus: document.activeElement === t };
    });
    const before = await at();
    await expect(saved).toHaveText('Saved in this browser');
    expect((await file(page, joren)).description).toBe(`${long}He owes the harbour a favour.`);
    expect(await at()).toEqual(before);
    expect(await box(page).evaluate((e, was) => e === was, node)).toBe(true);
    // On the label's line, whole, over nothing.
    const [word, label, view] = [(await saved.boundingBox())!, (await page.getByText('Description', { exact: true }).boundingBox())!, page.viewportSize()!];
    expect(word.x + word.width).toBeLessThanOrEqual(view.width);
    if (size.name === 'phone') expect(Math.abs(word.y + word.height - label.y - label.height)).toBeLessThan(6);

    // Ctrl+Z takes back what was typed before the save too, and the next pause writes that.
    await page.keyboard.press('Control+End');
    await page.keyboard.type(' Or two.');
    await expect(saved).toHaveText('');
    await expect(saved).toHaveText('Saved in this browser');
    for (let i = 0; i < 40 && (await box(page).inputValue()) !== long; i++) await page.keyboard.press('Control+z');
    expect(await box(page).inputValue()).toBe(long);
    await expect(saved).toHaveText('Saved in this browser');
    expect((await file(page, joren)).description).toBe(long);
    // Escape takes back only what was typed since.
    await page.keyboard.type('x');
    await page.keyboard.press('Escape');
    await expect(box(page)).toHaveValue(long);
    await expect(heading(page)).toHaveText('Joren Oske');
  });
}

test('from the box straight to the name: the text is saved and the rename opens', async ({ page }) => {
  await worldOfThree(page);
  const joren = await makeNew(page, 'Joren Oske');
  await box(page).click();
  await page.keyboard.type('Her brother.');
  const b = (await heading(page).boundingBox())!;
  await page.mouse.move(b.x + 8, b.y + b.height / 2);
  await page.mouse.down();
  await expect.poll(async () => (await file(page, joren)).description).toBe('Her brother.');
  await page.waitForTimeout(150);
  await page.mouse.up();
  await expect(heading(page).locator('input')).toBeVisible();
});

test('Show all fields opens the rest below itself, for this one element, and chooses nothing', async ({ page }) => {
  await worldOfThree(page);
  await makeNew(page, 'Joren Oske');
  const before = [(await box(page).boundingBox())!.y, await top(page, N), await top(page, Q)];
  await showAll(page).click();
  await expect(page.locator('[data-action="hide-empty-fields"]')).toHaveText('Hide empty fields');
  expect(await rows(page).count()).toBeGreaterThan(30);
  expect([(await box(page).boundingBox())!.y, await top(page, N), await top(page, Q)]).toEqual(before);
  expect(await page.evaluate(() => (window as any).__atlasTestApi.getState().registry.editor_settings?.hide_empty_fields)).toBeUndefined();
  await page.locator(`.atlas-row[data-element-id="${N}"]`).click();
  await expect(heading(page)).toHaveText('The night Joren left');
  await expect(showAll(page)).toBeVisible();
});

test('five filled fields: the empty ones come at a press; a choice about them is as it was', async ({ page }) => {
  const wid = await worldOfThree(page);
  const five = await page.evaluate(async () => {
    const api = (window as any).__atlasTestApi;
    const store = api.getActiveStore();
    const el = await store.createElement('character', { name: 'Oda', description: 'a', supertype: 'b', physicality: 'c', mentality: 'd', background: 'e' });
    api.patchData(await store.listElements());
    return el.id as string;
  });
  const choose = (hide: boolean) => page.evaluate(async h => {
    const { setEditorSettings, saveRegistry } = await import('/src/registry/registry.ts' as string);
    const { getState, patchSlice } = await import('/src/core/state.ts' as string);
    const next = setEditorSettings(getState().registry, { hide_empty_fields: h });
    saveRegistry(next);
    patchSlice('registry', next);
  }, hide);
  const own = page.locator('[data-role="belong"], .atlas-short-text, [data-action="show-all-fields"]');
  const all = page.locator('[data-action="hide-empty-fields"]');

  await go(page, `#/w/${wid}/element/${five}`);
  await expect(rows(page)).toHaveCount(5);
  // The second of a double press lands where "Show them on every page" comes to stand, and was never meant for it.
  await page.locator('[data-action="show-empty-fields"]').dblclick();
  await expect(all).toBeVisible();
  expect(await page.evaluate(() => (window as any).__atlasTestApi.getState().registry.editor_settings?.hide_empty_fields)).toBeUndefined();
  const whole = await rows(page).count();
  expect(whole).toBeGreaterThan(30);
  await expect(own).toHaveCount(0);

  // Settings reads the choice nobody made as off.
  await go(page, `#/w/${wid}/settings/elements`);
  await expect(page.locator('input[name="hide-empty-fields"]')).not.toBeChecked();

  await choose(true);
  await go(page, `#/w/${wid}/element/${M}`);
  await expect(page.locator('.atlas-empty-fields-toggle')).toHaveText(/^\d+ empty fields hidden · Show them$/);
  await expect(rows(page)).toHaveCount(1);
  await expect(own).toHaveCount(0);

  await choose(false);
  await expect(all).toBeVisible();
  await expect(rows(page)).toHaveCount(whole);
  await expect(own).toHaveCount(0);
});

test('Recent says when on a phone, the first element\'s own words on a wide screen, and a long name keeps eight letters', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await worldOfThree(page);
  await page.evaluate(async ({ Q, N, M }) => {
    const api = (window as any).__atlasTestApi;
    const store = api.getActiveStore();
    await store.deleteElement(Q);
    await store.deleteElement(N);
    await store.updateElement(M, { name: 'Marit Oske of the Quay, who mends nets' });
    api.patchData(await store.listElements());
  }, { Q, N, M });
  const row = page.locator('.atlas-home-continue-row');
  await expect(row).toHaveCount(1);
  const time = row.locator('.atlas-home-continue-time:visible');
  await expect(time).toHaveText('just now');
  /** What of the name is drawn, against eight of its own letters. */
  const room = () => row.locator('.atlas-home-continue-name').evaluate(e => {
    const eight = document.createElement('span');
    eight.style.font = getComputedStyle(e).font;
    eight.textContent = 'Marit Os…';
    document.body.append(eight);
    const w = eight.getBoundingClientRect().width;
    eight.remove();
    return e.getBoundingClientRect().width - w;
  });
  expect(await room()).toBeGreaterThanOrEqual(0);
  await row.evaluate(e => { e.parentElement!.style.width = '240px'; });
  expect(await room()).toBeGreaterThanOrEqual(0);
  expect(await row.evaluate(e => e.scrollWidth - e.clientWidth)).toBe(0);
  await row.evaluate(e => { e.parentElement!.style.width = ''; });
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(time).toHaveText('your first element · click here to edit');
});

test('a page\'s header has no sign beside the bin in a world of this browser', async ({ page }) => {
  await worldOfThree(page);
  await makeNew(page, 'Joren Oske');
  await expect(page.locator('.atlas-middle-header [data-action="delete-element"]')).toBeVisible();
  await expect(page.locator('[data-role="element-sync-dot"]')).toHaveCount(0);
  const [bar, bin] = [(await page.locator('.atlas-middle-header').first().boundingBox())!, (await page.locator('[data-action="delete-element"]').boundingBox())!];
  expect(bar.x + bar.width - bin.x - bin.width).toBeLessThan(20);
});
