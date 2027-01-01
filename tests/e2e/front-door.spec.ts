/**
 * THE FRONT DOOR: a world folder opens on the very first visit.
 *
 * The OnlyWorlds toolkit tells people "open Atlas and pick the world folder
 * your AI made". Before the fix a first-visit pick of a world folder answered
 * with a hint naming a sidebar button that was not on screen yet. Now a world
 * folder opens in place from the landing, with no home folder; the home
 * folder is asked for when the user first makes a NEW world.
 */

import { test, expect, type Page } from './engine';

const WORLD_ID = '00000000-0000-4000-8000-00000000f00d';

async function freshBoot(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.evaluate(async () => { await (window as any).__atlasTestApi.resetAll(); });
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.waitForSelector('.atlas-shell');
}

/** A world folder you already have opens from Other ways in (the landing's own link moved there, 2026-10-27). */
async function openWorldFolderDoor(page: Page) {
  await page.click('[data-action="other-ways-in"]');
  await page.click('[data-modal="add-world"] [data-choice="open-folder"]');
}

/** A world folder as another tool writes it (world.json + one element), handed to the next picker. */
async function seedWorldFolderForPicker(page: Page, dirName: string): Promise<void> {
  await page.evaluate(async ({ dirName, worldId }) => {
    const api = (window as any).__atlasTestApi;
    const opfs = await navigator.storage.getDirectory();
    try { await opfs.removeEntry(dirName, { recursive: true }); } catch { /* fresh */ }
    const dir = await opfs.getDirectoryHandle(dirName, { create: true });
    const put = async (d: FileSystemDirectoryHandle, name: string, body: unknown) => {
      const w = await (await d.getFileHandle(name, { create: true })).createWritable();
      await w.write(JSON.stringify(body, null, 2) + '\n');
      await w.close();
    };
    await put(dir, 'world.json', { id: worldId, name: 'Agent World' });
    const chars = await (await dir.getDirectoryHandle('elements', { create: true }))
      .getDirectoryHandle('character', { create: true });
    await put(chars, 'gil.json', { id: '00000000-0000-4000-8000-0000000000a1', name: 'Gil the Agent' });
    api.setNextDirectory(dir);
  }, { dirName, worldId: WORLD_ID });
}

test('first visit: "open a world folder" opens the world in place, no home folder asked', async ({ page }) => {
  await freshBoot(page);
  await seedWorldFolderForPicker(page, 'agent-world');
  await openWorldFolderDoor(page);

  await expect(page.locator('h1', { hasText: 'Agent World' })).toBeVisible();
  await expect(page.getByText('Gil the Agent').first()).toBeVisible();
  const root = await page.evaluate(() => (window as any).__atlasTestApi.getState().atlasRoot);
  expect(root).toBeNull();
});

test('first visit: two doors, start a world and Moppetopia under it, then Watch how it works and other ways in', async ({ page }) => {
  // 1.17 (contract §8, lens C R2-c): "set up a folder" became "start a world",
  // whose dialog asks where; "other ways in" is the chooser.
  await freshBoot(page);
  const doors = page.locator('.atlas-landing-actions .atlas-landing-btn');
  // #127 (Titus's Q4): two doors; the rest is one quiet line of links,
  // the tour one click from the first screen (his Q5).
  await expect(doors).toHaveText(['Create a world', 'Explore']);
  await expect(page.locator('.atlas-landing-more-link')).toHaveText(['Watch how it works', 'Open or bring in a world']);
  // Stacked: Moppetopia sits under Start a world.
  const [startBox, demoBox] = [await doors.nth(0).boundingBox(), await doors.nth(1).boundingBox()];
  expect(demoBox!.y).toBeGreaterThan(startBox!.y + startBox!.height);
  await expect(page.locator('.atlas-landing-note')).toHaveText('Free, no account needed. A world kept in this browser is lost if you clear its data; in a folder it stays.');

  await page.click('[data-action="other-ways-in"]');
  const chooser = page.locator('[data-modal="add-world"]');
  await expect(chooser.locator('[data-choice]')).toHaveCount(8);
  await expect(chooser.locator('[data-choice="open-file"]')).toBeVisible();
  await expect(chooser.locator('[data-choice="bring-in"] strong')).toHaveText('Bring in a file, notes or JSON');
  await expect(chooser.locator('[data-choice="try-demo"] strong')).toHaveText('Explore Moppetopia');
});

test('first visit, browser storage refused on Chromium: no tour, and the doors left say only what works', async ({ page }) => {
  await page.addInitScript(() => {
    const storage = navigator.storage as any;
    storage.getDirectory = async () => { throw Object.assign(new Error('refused'), { name: 'SecurityError' }); };
  });
  await page.goto('/');
  await page.waitForSelector('.atlas-shell');
  await expect(page.locator('.atlas-landing-note')).toContainText('does not allow browser storage');
  await expect(page.locator('[data-action="start-tour"]')).toHaveCount(0);
  const notes = page.locator('.atlas-landing-choice-note');
  await expect(notes).toHaveText(['In a folder on your drive']);
  // The link line keeps Other ways in (the folder door is inside it), without a dangling separator.
  await expect(page.locator('.atlas-landing-more-link')).toHaveText(['Open or bring in a world']);
  await expect(page.locator('.atlas-landing-more-sep')).toHaveCount(0);
  await expect(page.locator('[data-action="other-ways-in"]')).toHaveAttribute('title', 'Download one from OnlyWorlds, view a shared world, or bring in a file, notes or JSON');
});

test('first visit: start a world asks where, folder first, and the browser row lands a world in this browser', async ({ page }) => {
  await freshBoot(page);
  await page.click('[data-action="start-world"]');
  const dialog = page.locator('[data-modal="create-world"]');
  await expect(dialog.locator('input[name="where"]')).toHaveCount(2);
  await expect(dialog.locator('input[name="where"]').first()).toHaveAttribute('value', 'folder');
  await dialog.locator('input[name="where"][value="browser"]').check();
  await dialog.locator('input[name="world-name"]').fill('Landing World');
  await dialog.locator('[data-action="pick"]').click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('[data-role="elements-search"]')).toBeVisible();
  const after = await page.evaluate(() => {
    const s = (window as any).__atlasTestApi.getState();
    const w = s.registry.worlds.find((x: any) => x.name === 'Landing World');
    return { root: s.atlasRoot, where: w?.where ?? null };
  });
  expect(after).toEqual({ root: null, where: 'browser' });
  // Set up now: the landing is gone for good after a reload.
  await page.goto('/');
  await page.waitForSelector('.atlas-shell');
  await expect(page.locator('[data-action="start-world"]')).toHaveCount(0);
  await expect(page.locator('.atlas-sidebar').getByText('Landing World').first()).toBeVisible();
});

test('first visit: start a world in a folder, pointed at a world folder for its home, opens that world instead', async ({ page }) => {
  await freshBoot(page);
  await seedWorldFolderForPicker(page, 'agent-world-2');
  await page.click('[data-action="start-world"]');
  const dialog = page.locator('[data-modal="create-world"]');
  await dialog.locator('input[name="where"][value="folder"]').check();
  await dialog.locator('input[name="world-name"]').fill('Never Made');
  await dialog.locator('[data-action="pick"]').click();
  await page.locator('[data-modal="home-folder"] [data-action="choose"]').click();

  await expect(page.locator('h1', { hasText: 'Agent World' })).toBeVisible();
  await expect(page.getByText('Gil the Agent').first()).toBeVisible();
  // It opened the WORLD; it did not make a home folder inside someone's
  // world, and it made no new one.
  const after = await page.evaluate(() => {
    const s = (window as any).__atlasTestApi.getState();
    return { root: s.atlasRoot, made: s.registry.worlds.some((w: any) => w.name === 'Never Made') };
  });
  expect(after).toEqual({ root: null, made: false });
});

test('a world opened without a home folder: a reload shows the world list, not the landing', async ({ page }) => {
  await freshBoot(page);
  await seedWorldFolderForPicker(page, 'agent-world-3');
  await openWorldFolderDoor(page);
  await expect(page.locator('h1', { hasText: 'Agent World' })).toBeVisible();

  await page.goto('/');
  await page.waitForSelector('.atlas-shell');
  await expect(page.locator('.atlas-landing-compact')).toHaveCount(0);
  await expect(page.locator('.atlas-sidebar').getByText('Agent World').first()).toBeVisible();
});

test('the first NEW world asks where worlds live, then creates it there', async ({ page }) => {
  await freshBoot(page);
  await seedWorldFolderForPicker(page, 'agent-world-4');
  await openWorldFolderDoor(page);
  await expect(page.locator('h1', { hasText: 'Agent World' })).toBeVisible();

  await page.goto('/#/');
  await page.waitForSelector('.atlas-shell');
  // 1.17: the create dialog asks where first; the folder row asks for a home
  // folder inside the Create click, then makes the world there.
  await page.locator('[data-action="create-local"]').click();
  const dialog = page.locator('[data-modal="create-world"]');
  await dialog.locator('input[name="where"][value="folder"]').check();
  await dialog.locator('input[name="world-name"]').fill('Folder World');
  await dialog.locator('[data-action="pick"]').click();
  const ask = page.locator('[data-modal="home-folder"]');
  await expect(ask).toBeVisible();

  await page.evaluate(async () => {
    const opfs = await navigator.storage.getDirectory();
    const home = await opfs.getDirectoryHandle('front-door-home', { create: true });
    (window as any).__atlasTestApi.setNextDirectory(home);
  });
  await ask.locator('[data-action="choose"]').click();
  await expect(dialog).toHaveCount(0);
  const after = await page.evaluate(() => {
    const s = (window as any).__atlasTestApi.getState();
    const w = s.registry.worlds.find((x: any) => x.name === 'Folder World');
    return { root: s.atlasRoot, where: w ? (w.where ?? 'folder') : null };
  });
  expect(after.root).not.toBeNull();
  expect(after.where).toBe('folder');
});

test('cancelling the home-folder question creates nothing', async ({ page }) => {
  await freshBoot(page);
  await seedWorldFolderForPicker(page, 'agent-world-5');
  await openWorldFolderDoor(page);
  await expect(page.locator('h1', { hasText: 'Agent World' })).toBeVisible();
  await page.goto('/#/');
  await page.waitForSelector('.atlas-shell');
  await page.locator('[data-action="create-local"]').click();
  const dialog = page.locator('[data-modal="create-world"]');
  await dialog.locator('input[name="where"][value="folder"]').check();
  await dialog.locator('[data-action="pick"]').click();
  await page.locator('[data-modal="home-folder"] [data-action="cancel"]').click();
  await expect(page.locator('[data-modal="home-folder"]')).toHaveCount(0);
  // The create dialog stays, so the user can choose again (1.17); nothing is made.
  await expect(dialog).toBeVisible();
  const after = await page.evaluate(() => {
    const s = (window as any).__atlasTestApi.getState();
    return { root: s.atlasRoot, worlds: s.registry.worlds.length };
  });
  expect(after.root).toBeNull();
  expect(after.worlds).toBe(1); // only the world opened in place above
});

// The sidebar rebuilt its add-a-world buttons on every state change and
// hashchange, so a press on the old button and a release on its twin sent the
// click to their common ancestor, and the click was lost. A route to `#/` sets
// off a burst of those rebuilds: the race `cancelling the home-folder
// question` lost 5 of 20 runs to. Here the rebuild lands between the
// press and the release on purpose.
test('a click on Start a world survives a sidebar re-render between press and release', async ({ page }) => {
  await freshBoot(page);
  await seedWorldFolderForPicker(page, 'agent-world-8');
  await openWorldFolderDoor(page);
  await expect(page.locator('h1', { hasText: 'Agent World' })).toBeVisible();
  await page.goto('/#/');
  const button = page.locator('[data-action="create-local"]');
  await expect(button).toBeVisible();
  await page.waitForTimeout(500); // the route's own re-renders settle; only ours lands inside the click
  const box = (await button.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.evaluate(() => window.dispatchEvent(new HashChangeEvent('hashchange')));
  await page.mouse.up();
  await expect(page.locator('[data-modal="create-world"]')).toBeVisible();
});

// The family of the test above: the worlds list was rebuilt the same way.
test('a click on a world row survives a sidebar re-render between press and release', async ({ page }) => {
  await freshBoot(page);
  await seedWorldFolderForPicker(page, 'agent-world-9');
  await openWorldFolderDoor(page);
  await expect(page.locator('h1', { hasText: 'Agent World' })).toBeVisible();
  await page.goto('/#/');
  const row = page.locator('[data-world-id]').first();
  await expect(row).toBeVisible();
  await page.waitForTimeout(500);
  const box = (await row.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.evaluate(() => window.dispatchEvent(new HashChangeEvent('hashchange')));
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => window.location.hash)).not.toBe('#/');
});

/**
 * Press on `selector`, re-render everything that listens to the hash or the
 * store (a sync publish patches the `sync` slice on every engine step), release.
 */
async function clickAcrossRerender(page: Page, selector: string): Promise<void> {
  const target = page.locator(selector).first();
  await expect(target).toBeVisible();
  // The target sits still first: the strip's opening settle rebuilds it, takes
  // its labels off and slides every room left (by design, 420 ms, later under
  // load), and a press across it is released over another spot.
  await expect.poll(async () => {
    const a = JSON.stringify(await target.boundingBox());
    await page.waitForTimeout(250);
    return a !== 'null' && a === JSON.stringify(await target.boundingBox());
  }).toBe(true);
  await target.scrollIntoViewIfNeeded(); // a raw mouse press lands only on what is in the viewport
  await page.waitForTimeout(500); // the route's own re-renders settle; only ours lands inside the click
  const box = (await target.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.evaluate(() => {
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    const api = (window as any).__atlasTestApi;
    api.patchSlice('sync', { ...api.getState().sync });
  });
  await page.mouse.up();
}

// The re-render census's first two rows:
// the room strip and the sidebar's mode toggle, both always on screen.
test('a click on a room in the strip survives a re-render between press and release', async ({ page }) => {
  await freshBoot(page);
  await seedWorldFolderForPicker(page, 'agent-world-10');
  await openWorldFolderDoor(page);
  await expect(page.locator('h1', { hasText: 'Agent World' })).toBeVisible();
  await clickAcrossRerender(page, '.atlas-room-nav-btn[data-room="knowledge"]');
  await expect.poll(() => page.evaluate(() => window.location.hash)).toContain('knowledge');
});

test('a click on the sidebar mode toggle survives a re-render between press and release', async ({ page }) => {
  await freshBoot(page);
  await seedWorldFolderForPicker(page, 'agent-world-11');
  await openWorldFolderDoor(page);
  await expect(page.locator('h1', { hasText: 'Agent World' })).toBeVisible();
  const before = await page.evaluate(() => (window as any).__atlasTestApi.getState().ui.sidebarMode);
  const other = before === 'worlds' ? 'mode-elements' : 'mode-worlds';
  await clickAcrossRerender(page, `[data-action="${other}"]`);
  await expect.poll(() => page.evaluate(() => (window as any).__atlasTestApi.getState().ui.sidebarMode)).not.toBe(before);
});

// Row 3: the element page, where most of a world's editing happens.
test('a click on the element page survives a re-render between press and release', async ({ page }) => {
  await freshBoot(page);
  await seedWorldFolderForPicker(page, 'agent-world-12');
  await openWorldFolderDoor(page);
  await expect(page.locator('h1', { hasText: 'Agent World' })).toBeVisible();
  await page.evaluate(() => { window.location.hash = `#/w/${(window as any).__atlasTestApi.getState().active.worldId}/element/00000000-0000-4000-8000-0000000000a1`; });
  const toggle = page.locator('.atlas-empty-fields-toggle button').first();
  const before = await toggle.getAttribute('data-action');
  await clickAcrossRerender(page, `.atlas-empty-fields-toggle button[data-action="${before}"]`);
  await expect(toggle).not.toHaveAttribute('data-action', before!);
});

// Row 4: the settings room's tabs. From General: the OnlyWorlds tab's waypoint
// count moves on its own when a waypoint lands, a real change, not the class.
test('a click on a settings tab survives a re-render between press and release', async ({ page }) => {
  await freshBoot(page);
  await seedWorldFolderForPicker(page, 'agent-world-13');
  await openWorldFolderDoor(page);
  await expect(page.locator('h1', { hasText: 'Agent World' })).toBeVisible();
  await page.evaluate(() => { window.location.hash = `#/w/${(window as any).__atlasTestApi.getState().active.worldId}/settings/general`; });
  await clickAcrossRerender(page, '.atlas-settings-tab[data-settings-tab="storage"]');
  await expect.poll(() => page.evaluate(() => window.location.hash)).toContain('storage');
});

// The guide's switch lives outside the store, so Settings redraws on its own
// event: with redraws keyed (1.51.5), nothing else would show the switch moved.
test('the OnlyWorlds tab redraws when the notes are switched from another place', async ({ page }) => {
  await freshBoot(page);
  await seedWorldFolderForPicker(page, 'agent-world-16');
  await openWorldFolderDoor(page);
  await expect(page.locator('h1', { hasText: 'Agent World' })).toBeVisible();
  await page.evaluate(() => { window.location.hash = `#/w/${(window as any).__atlasTestApi.getState().active.worldId}/settings/onlyworlds`; });
  const sw = page.locator('[data-action="guide-notes-switch"]');
  await expect(sw).toHaveText('Notes after what you do: On');
  await page.waitForTimeout(500);
  // Switched off elsewhere (another tab, a note's own path): only the event tells Settings.
  await page.evaluate(async () => { const { setNotesOff } = await import('/src/core/guide.ts'); setNotesOff(true); });
  await expect(sw).toHaveText('Notes after what you do: Off');
});

// Row 5: the right pane's tab bar, and the badges on the sync pill, where a
// click across a redraw fell to the pill and refreshed instead.
test('a click on a right pane tab survives a re-render between press and release', async ({ page }) => {
  await freshBoot(page);
  await seedWorldFolderForPicker(page, 'agent-world-14');
  await openWorldFolderDoor(page);
  await expect(page.locator('h1', { hasText: 'Agent World' })).toBeVisible();
  const before = await page.evaluate(() => (window as any).__atlasTestApi.getState().ui.rightActiveIndex);
  const other = await page.evaluate((b) => (window as any).__atlasTestApi.getState().ui.rightTabs.findIndex((_: unknown, i: number) => i !== b), before);
  await clickAcrossRerender(page, `.atlas-tab[data-tab-index="${other}"]`);
  await expect.poll(() => page.evaluate(() => (window as any).__atlasTestApi.getState().ui.rightActiveIndex)).toBe(other);
});

/** Open the seeded world and add one element of `type` through the active store. */
async function openWorldWith(page: Page, dir: string, type: string, fields: Record<string, unknown>): Promise<string> {
  await freshBoot(page);
  await seedWorldFolderForPicker(page, dir);
  await openWorldFolderDoor(page);
  await expect(page.locator('h1', { hasText: 'Agent World' })).toBeVisible();
  return await page.evaluate(async ({ type, fields }) => {
    const api = (window as any).__atlasTestApi;
    const store = api.getActiveStore();
    const created = await store.createElement(type, fields);
    api.patchData(await store.listElements());
    return created.id as string;
  }, { type, fields });
}

// Rows 6 to 8: the elements filter strip, the writing tree, the map index.
test('a click on a type in the elements filter strip survives a re-render between press and release', async ({ page }) => {
  await openWorldWith(page, 'agent-world-18', 'location', { name: 'The Harbour' });
  await page.evaluate(() => {
    const api = (window as any).__atlasTestApi;
    api.patchSlice('ui', { ...api.getState().ui, sidebarMode: 'elements' });
  });
  await clickAcrossRerender(page, '.atlas-filter-btn[data-filter-type="character"]');
  await expect.poll(() => page.evaluate(() => (window as any).__atlasTestApi.getState().ui.elementFilters.has('character'))).toBe(true);
});

test('a click on a row in the writing tree survives a re-render between press and release', async ({ page }) => {
  const id = await openWorldWith(page, 'agent-world-19', 'narrative', { name: 'Book One', supertype: 'Book' });
  await page.evaluate(() => { window.location.hash = `#/w/${(window as any).__atlasTestApi.getState().active.worldId}/writing`; });
  await clickAcrossRerender(page, '.atlas-writing-tree-row-body');
  await expect.poll(() => page.evaluate(() => window.location.hash)).toContain(id);
});

test('a click on a map in the map index survives a re-render between press and release', async ({ page }) => {
  const id = await openWorldWith(page, 'agent-world-20', 'map', { name: 'Coast' });
  await page.evaluate(() => {
    const api = (window as any).__atlasTestApi;
    const ui = api.getState().ui;
    api.patchSlice('ui', { ...ui, rightActiveIndex: ui.rightTabs.findIndex((t: any) => t.kind === 'map-index') });
  });
  await clickAcrossRerender(page, `.atlas-map-tree-row[data-map-id="${id}"]`);
  await expect.poll(() => page.evaluate((mapId) => (window as any).__atlasTestApi.getState().ui.rightTabs.some((t: any) => t.kind === 'map' && t.mapId === mapId), id)).toBe(true);
});

// Row 9: the chart room's control bar.
test('a click on the chart room\'s Set now time survives a re-render between press and release', async ({ page }) => {
  await openWorldWith(page, 'agent-world-22', 'event', { name: 'The Founding', start_date: 120 });
  await page.evaluate(() => { window.location.hash = `#/w/${(window as any).__atlasTestApi.getState().active.worldId}/timeline`; });
  await clickAcrossRerender(page, '[data-action="set-now"]');
  await expect.poll(() => page.evaluate(() => (window as any).__atlasTestApi.getState().active.meta.time_current ?? null)).not.toBeNull();
});

// The collapsed maps live outside the store: the chevron's redraw must still run.
test('the map index chevron folds a parent map', async ({ page }) => {
  const parent = await openWorldWith(page, 'agent-world-21', 'map', { name: 'Realm' });
  const child = await page.evaluate(async (parentId) => {
    const api = (window as any).__atlasTestApi;
    const store = api.getActiveStore();
    const created = await store.createElement('map', { name: 'Province', parent_map: parentId });
    api.patchData(await store.listElements());
    return created.id as string;
  }, parent);
  await page.evaluate(() => {
    const api = (window as any).__atlasTestApi;
    const ui = api.getState().ui;
    api.patchSlice('ui', { ...ui, rightActiveIndex: ui.rightTabs.findIndex((t: any) => t.kind === 'map-index') });
  });
  await expect(page.locator(`.atlas-map-tree-row[data-map-id="${child}"]`)).toBeVisible();
  await page.locator(`.atlas-map-tree-row[data-map-id="${parent}"] .atlas-map-tree-chevron`).click();
  await expect(page.locator(`.atlas-map-tree-row[data-map-id="${child}"]`)).toHaveCount(0);
});

test('a click on the sync pill\'s conflict badge stays on the badge across a re-render', async ({ page }) => {
  await freshBoot(page);
  await seedWorldFolderForPicker(page, 'agent-world-15');
  await openWorldFolderDoor(page);
  await expect(page.locator('h1', { hasText: 'Agent World' })).toBeVisible();
  // The pill's linked branch with two conflicts (no server: the UI branch only).
  await page.evaluate(() => {
    const api = (window as any).__atlasTestApi;
    const s = api.getState();
    const worlds = s.registry.worlds.map((w: any) => w.id === s.active.worldId
      ? { ...w, state: 'api-linked', api: { world_id: 'fake-server-id', api_key: 'fake-key' } } : w);
    api.patchSlice('registry', { ...s.registry, worlds });
    api.patchSlice('sync', { ...api.getState().sync, activeConflictsCount: 2 });
    (window as any).__clickTargets = [];
    document.addEventListener('click', (e) => (window as any).__clickTargets.push((e.target as HTMLElement).dataset.role ?? null), true);
  });
  await clickAcrossRerender(page, '[data-role="review-conflicts"]');
  await expect.poll(() => page.evaluate(() => (window as any).__clickTargets)).toEqual(['review-conflicts']);
});

for (const tag of ['', ' @firefox']) {
  test(`the sync pill's actions are buttons a keyboard reaches: Enter on the conflict badge is its press${tag}`, async ({ page }) => {
    await freshBoot(page);
    // A new world, the way both engines make one (Firefox keeps it in the browser).
    await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      (window as any).__atlasTestApi.setNextDirectory(await root.getDirectoryHandle('pill-keys-root', { create: true }));
    });
    await page.evaluate(() => (window as any).__atlasTestApi.setupHomeFolder());
    await page.click('[data-action="create-local"]');
    await page.fill('input[name="world-name"]', 'pillworld');
    await page.click('[data-modal="create-world"] [data-action="pick"]');
    await expect(page.locator('[data-role="elements-search"]')).toBeVisible();
    // The pill's linked branch with two conflicts (no server: the UI branch only). Conflicts come only from a
    // running engine, so the world has its PIN: with none, the pill is Add PIN and its button asks for it (1.125.0).
    await page.evaluate(() => {
      const api = (window as any).__atlasTestApi;
      const s = api.getState();
      const worlds = s.registry.worlds.map((w: any) => w.id === s.active.worldId
        ? { ...w, state: 'api-linked', api: { world_id: 'fake-server-id', api_key: 'fake-key' } } : w);
      api.patchSlice('registry', { ...s.registry, worlds, pin: '1234' });
      api.patchSlice('sync', { ...api.getState().sync, activeConflictsCount: 2 });
    });
    const badge = page.locator('[data-role="sync-pill"] [data-role="review-conflicts"]');
    await expect(badge).toBeVisible();
    // The conflict review opens from this badge alone: as a span no keyboard could reach it.
    await expect(badge).toHaveJSProperty('tagName', 'BUTTON');
    await expect(badge).toHaveAccessibleName('Review 2 conflicts');
    const refresh = page.locator('[data-role="sync-pill"] [data-role="refresh"]');
    await expect(refresh).toHaveJSProperty('tagName', 'BUTTON');
    await expect(refresh).toHaveAccessibleName('Refresh from OnlyWorlds');
    // No engine runs here, so the review itself declines; what is under test is that Enter is the badge's press.
    await page.evaluate(() => {
      (window as any).__clickTargets = [];
      document.addEventListener('click', (e) => (window as any).__clickTargets.push((e.target as HTMLElement).dataset.role ?? null), true);
    });
    // Reached by the keyboard: Shift+Tab from the refresh button lands on the badge.
    await refresh.focus();
    await page.keyboard.press('Shift+Tab');
    await expect(badge).toBeFocused();
    // A rewrite of the pill (here a third conflict) keeps focus on the badge, never the page.
    await page.evaluate(() => {
      const api = (window as any).__atlasTestApi;
      api.patchSlice('sync', { ...api.getState().sync, activeConflictsCount: 3 });
    });
    await expect(badge).toHaveAccessibleName('Review 3 conflicts');
    await expect(badge).toBeFocused();
    await page.keyboard.press('Enter');
    await expect.poll(() => page.evaluate(() => (window as any).__clickTargets)).toEqual(['review-conflicts']);
  });

  test(`the sync pill's refresh button is named for what its press does, and a badge that goes leaves focus on it${tag}`, async ({ page }) => {
    await freshBoot(page);
    await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      (window as any).__atlasTestApi.setNextDirectory(await root.getDirectoryHandle('pill-names-root', { create: true }));
    });
    await page.evaluate(() => (window as any).__atlasTestApi.setupHomeFolder());
    await page.click('[data-action="create-local"]');
    await page.fill('input[name="world-name"]', 'pillnames');
    await page.click('[data-modal="create-world"] [data-action="pick"]');
    await expect(page.locator('[data-role="elements-search"]')).toBeVisible();
    // The linked branch, synced, with one conflict (no server: the UI branch only).
    await page.evaluate(() => {
      const api = (window as any).__atlasTestApi;
      const s = api.getState();
      const worlds = s.registry.worlds.map((w: any) => w.id === s.active.worldId
        ? { ...w, state: 'api-linked', api: { world_id: 'fake-server-id', api_key: 'fake-key' } } : w);
      api.patchSlice('registry', { ...s.registry, worlds });
      api.patchSlice('sync', { ...api.getState().sync, activeSync: { kind: 'idle', last_sync_at: new Date().toISOString() }, activeConflictsCount: 1 });
    });
    const pill = page.locator('[data-role="sync-pill"]');
    const badge = pill.locator('[data-role="review-conflicts"]');
    const refresh = pill.locator('[data-role="refresh"]');
    await expect(badge).toHaveAccessibleName('Review 1 conflict');
    // One name per badge: its title is the same words, with no "click".
    await expect(badge).toHaveAttribute('title', 'Review 1 conflict');
    // "Review 1" is the label too; it is not said twice.
    await expect(pill.locator('span', { hasText: 'Review 1' })).toHaveAttribute('aria-hidden', 'true');
    await expect(refresh).toHaveAccessibleName('Refresh from OnlyWorlds');
    // The conflict settled while its badge had focus: focus stays in the pill, on refresh.
    await badge.focus();
    await page.evaluate(() => {
      const api = (window as any).__atlasTestApi;
      api.patchSlice('sync', { ...api.getState().sync, activeConflictsCount: 0 });
    });
    await expect(badge).toHaveCount(0);
    await expect(refresh).toBeFocused();
    // A save waiting: the press pushes it now, and the name says so.
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('atlas:pending-push', { detail: { scheduledAt: Date.now() + 60_000, debounceMs: 60_000 } })));
    await expect(refresh).toHaveAccessibleName('Save to OnlyWorlds now');
    // One verb for the waiting save: the pill's title says save too.
    await expect(pill).toHaveAttribute('title', /^Saving to OnlyWorlds in \d+s · click to save now$/);
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('atlas:pending-push', { detail: { scheduledAt: null, debounceMs: 5000 } })));
    // A round running: a press does nothing, and the button and title say so.
    await page.evaluate(() => {
      const api = (window as any).__atlasTestApi;
      api.patchSlice('sync', { ...api.getState().sync, activeSync: { kind: 'syncing', phase: 'pull' } });
    });
    // One verb in the label, the title and the name (Fetching for a pull, Saving for a push).
    await expect(pill).toContainText('Fetching…');
    await expect(refresh).toHaveAccessibleName('Fetching from OnlyWorlds now');
    await expect(refresh).toHaveAttribute('aria-disabled', 'true');
    await expect(pill).toHaveAttribute('title', 'Fetching from OnlyWorlds');
    await expect(refresh).toBeFocused();
    await page.evaluate(() => {
      const api = (window as any).__atlasTestApi;
      api.patchSlice('sync', { ...api.getState().sync, activeSync: { kind: 'syncing', phase: 'push', progress: { done: 3, total: 10 } } });
    });
    await expect(pill).toContainText('Saving…');
    await expect(refresh).toHaveAccessibleName('Saving to OnlyWorlds now');
    await expect(pill).toHaveAttribute('title', 'Saving to OnlyWorlds, 3 of 10');
    // Under focus while unavailable, the ring shows whole: the button is not left at a quarter.
    // Tab away and back, as a person on the keyboard would (focus by script after a mouse is not :focus-visible),
    // with the mouse resting on the pill: its hover rule must not hold the ring at a quarter.
    await pill.hover();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    // Polled: the button's opacity eases over 140 ms.
    await expect.poll(() => refresh.evaluate(el => [document.activeElement === el, el.matches(':focus-visible'), getComputedStyle(el).opacity].join(' '))).toBe('true true 1');
    // Sync in an error: the press opens Settings, and the label and the name say one thing.
    await page.evaluate(() => {
      const api = (window as any).__atlasTestApi;
      api.patchSlice('sync', { ...api.getState().sync, activeSync: { kind: 'error', message: 'The PIN was not accepted.', recoverable: true } });
    });
    await expect(refresh).toHaveAccessibleName('See why in Settings');
    await expect(refresh).not.toHaveAttribute('aria-disabled', 'true');
    await expect(pill.locator('span', { hasText: 'Sync stopped' })).toBeVisible();
    await expect(pill).not.toContainText('Error');
    await expect(pill).toHaveAttribute('title', 'The PIN was not accepted. · click to see why in Settings');
    await expect(refresh).toBeFocused();
  });
}

test('"add a world" opens the chooser; its open-a-world row opens a picked world', async ({ page }) => {
  await freshBoot(page);
  await seedWorldFolderForPicker(page, 'agent-world-6');
  await openWorldFolderDoor(page);
  await expect(page.locator('h1', { hasText: 'Agent World' })).toBeVisible();

  // A second world folder, through the chooser this time.
  await page.evaluate(async () => {
    const opfs = await navigator.storage.getDirectory();
    const dir = await opfs.getDirectoryHandle('agent-world-7', { create: true });
    const w = await (await dir.getFileHandle('world.json', { create: true })).createWritable();
    await w.write(JSON.stringify({ id: '00000000-0000-4000-8000-00000000f00e', name: 'Second World' }));
    await w.close();
    (window as any).__atlasTestApi.setNextDirectory(dir);
  });
  await page.locator('[data-action="add-world"]').click();
  const chooser = page.locator('[data-modal="add-world"]');
  // Six ways in since 1.17 (the sixth opens a world file, contract §5.2); the
  // seventh since 1.18 is the demo world (#113); the eighth brings in a file, notes or JSON (#856).
  await expect(chooser.locator('[data-choice]')).toHaveCount(8);
  await expect(chooser.locator('[data-choice="open-file"] strong')).toHaveText('Open a world file');
  await chooser.locator('[data-choice="open-folder"]').click();
  await expect(page.locator('h1', { hasText: 'Second World' })).toBeVisible();
});

test('Settings can hide the add-world icons; "add a world" stays, across a reload', async ({ page }) => {
  await freshBoot(page);
  await seedWorldFolderForPicker(page, 'agent-world-8');
  await openWorldFolderDoor(page);
  await expect(page.locator('h1', { hasText: 'Agent World' })).toBeVisible();
  await expect(page.locator('.atlas-worlds-header [data-action="create-local"]')).toBeVisible();

  // Through the real toggle (the old test patched state).
  const worldId = await page.evaluate(() => (window as any).__atlasTestApi.getState().active.worldId);
  await page.evaluate((id) => { window.location.hash = `#/w/${id}/settings/general`; }, worldId);
  const toggle = page.locator('input[name="worlds-add-icons"]');
  await expect(toggle).toBeChecked();
  await toggle.uncheck();
  await page.evaluate((id) => { window.location.hash = `#/w/${id}`; }, worldId);
  await expect(page.locator('.atlas-worlds-header [data-action="create-local"]')).toHaveCount(0);
  await expect(page.locator('.atlas-worlds-header [data-action="add-world"]')).toBeVisible();

  await page.reload();
  await page.waitForSelector('.atlas-shell');
  await expect(page.locator('.atlas-worlds-header [data-action="add-world"]')).toBeVisible();
  await expect(page.locator('.atlas-worlds-header [data-action="create-local"]')).toHaveCount(0);
});

test('the open-a-world door does not switch an existing home folder', async ({ page }) => {
  await freshBoot(page);
  // A home folder first.
  await page.evaluate(async () => {
    const opfs = await navigator.storage.getDirectory();
    const home = await opfs.getDirectoryHandle('door-home-1', { create: true });
    (window as any).__atlasTestApi.setNextDirectory(home);
  });
  await page.evaluate(() => (window as any).__atlasTestApi.setupHomeFolder());
  await page.waitForFunction(() => !!(window as any).__atlasTestApi.getState().atlasRoot);
  const before = await page.evaluate(() => (window as any).__atlasTestApi.getState().atlasRoot.folderName);

  // Then the open-a-world door pointed at ANOTHER folder that keeps worlds.
  await page.evaluate(async () => {
    const opfs = await navigator.storage.getDirectory();
    const other = await opfs.getDirectoryHandle('door-home-2', { create: true });
    const wrap = await other.getDirectoryHandle('onlyworlds-atlas', { create: true });
    const w = await (await wrap.getFileHandle('.atlas-root', { create: true })).createWritable();
    await w.write('{"version":1}'); await w.close();
    (window as any).__atlasTestApi.setNextDirectory(other);
  });
  await page.locator('.atlas-worlds-header [data-action="open-folder"]').click();
  await expect(page.locator('.ow-toast', { hasText: 'Settings, then Storage' })).toBeVisible();
  const after = await page.evaluate(() => (window as any).__atlasTestApi.getState().atlasRoot);
  expect(after.folderName).toBe(before);
});
