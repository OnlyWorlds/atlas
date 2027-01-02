/**
 * THE LIVE FOLDER, end to end in real Chromium over OPFS: another tool
 * writes the world folder while Atlas is open, and Atlas shows it when the
 * window comes back into focus. The "other tool" is a `page.evaluate` that
 * writes through the OPFS handle directly, bypassing the store, exactly as an
 * AI agent or a text editor would reach the files.
 */
import { test, expect, Page } from '@playwright/test';
import { addWorld } from './add-world';

async function boot(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
}

async function setupWorld(page: Page, name: string): Promise<void> {
  await boot(page);
  await page.evaluate(async () => { await (window as any).__atlasTestApi.resetAll(); });
  await boot(page);
  await page.waitForSelector('.atlas-shell');
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const sub = await root.getDirectoryHandle('live-root', { create: true });
    (window as any).__atlasTestApi.setNextDirectory(sub);
  });
  await page.evaluate(() => (window as any).__atlasTestApi.setupHomeFolder());
  await addWorld(page, 'create-local');
  await page.fill('input[name="world-name"]', name);
  await page.click('[data-modal="create-world"] [data-action="pick"]');
  await expect(page.locator('[data-role="elements-search"]')).toBeVisible();
}

async function createElement(page: Page, type: string, data: Record<string, unknown>): Promise<string> {
  return page.evaluate(async ({ type, data }) => {
    const api = (window as any).__atlasTestApi;
    const store = api.getActiveStore();
    const el = await store.createElement(type, data);
    api.patchData(await store.listElements());
    return el.id as string;
  }, { type, data });
}

/** The other tool: rewrite an element's JSON file in place, bypassing Atlas. */
async function editFileOutside(page: Page, id: string, patch: Record<string, unknown>): Promise<void> {
  await page.evaluate(async ({ id, patch }) => {
    const tail = id.slice(-8);
    async function find(dir: FileSystemDirectoryHandle): Promise<FileSystemFileHandle | null> {
      for await (const [name, h] of (dir as any).entries()) {
        if (h.kind === 'directory') { const f = await find(h); if (f) return f; }
        else if (name.endsWith(`--${tail}.json`)) return h;
      }
      return null;
    }
    const root = await navigator.storage.getDirectory();
    const handle = await find(await root.getDirectoryHandle('live-root'));
    if (!handle) throw new Error('file not found');
    const body = JSON.parse(await (await handle.getFile()).text());
    const w = await handle.createWritable();
    await w.write(JSON.stringify({ ...body, ...patch }, null, 2) + '\n');
    await w.close();
  }, { id, patch });
}

async function comeBack(page: Page): Promise<void> {
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
}

test('an edit made outside Atlas shows in the open element and the list when the window regains focus', async ({ page }) => {
  await setupWorld(page, 'live world');
  const id = await createElement(page, 'character', { name: 'Aldric', description: 'written in atlas' });
  await page.evaluate((id) => {
    const s = (window as any).__atlasTestApi.getState();
    window.location.hash = `#/w/${s.active.worldId}/element/${id}`;
  }, id);
  await expect(page.locator('.atlas-middle-body')).toContainText('written in atlas');

  await editFileOutside(page, id, { name: 'Aldric the Grey', description: 'written by the agent' });
  await comeBack(page);

  await expect(page.locator('.atlas-middle-body')).toContainText('written by the agent');
  await expect(page.locator('.atlas-row[data-element-id="' + id + '"]')).toContainText('Aldric the Grey');
});

test('a file created and one deleted outside Atlas appear and disappear after a pass', async ({ page }) => {
  await setupWorld(page, 'live world 2');
  const gone = await createElement(page, 'character', { name: 'Gone Soon' });
  await createElement(page, 'character', { name: 'Stays' });
  const newId = '11111111-1111-4111-8111-111111111111';
  await page.evaluate(async ({ gone, newId }) => {
    const root = await navigator.storage.getDirectory();
    const liveRoot = await root.getDirectoryHandle('live-root');
    let charDir: FileSystemDirectoryHandle | null = null;
    async function walk(dir: FileSystemDirectoryHandle): Promise<void> {
      for await (const [name, h] of (dir as any).entries()) {
        if (h.kind !== 'directory') continue;
        if (name === 'character') charDir = h; else await walk(h);
      }
    }
    await walk(liveRoot);
    const dir = charDir as unknown as FileSystemDirectoryHandle;
    for await (const [name] of (dir as any).entries()) {
      if (name.endsWith(`--${gone.slice(-8)}.json`)) await dir.removeEntry(name);
    }
    const f = await dir.getFileHandle('new-arrival--11111111.json', { create: true });
    const w = await f.createWritable();
    await w.write(JSON.stringify({ id: newId, type: 'character', name: 'New Arrival' }, null, 2) + '\n');
    await w.close();
  }, { gone, newId });

  await page.evaluate(() => (window as any).__atlasTestApi.rescanNow());
  await expect(page.locator(`.atlas-row[data-element-id="${newId}"]`)).toContainText('New Arrival');
  await expect(page.locator(`.atlas-row[data-element-id="${gone}"]`)).toHaveCount(0);
  // Titus: a removal outside Atlas is said, not silent.
  await expect(page.locator('.atlas-disk-notice')).toContainText('1 removed on disk');
  await expect(page.locator('.atlas-disk-notice .atlas-disk-notice-warn', { hasText: 'removed on disk' })).toHaveAttribute('title', /Gone Soon/);
});

async function openScene(page: Page, id: string): Promise<void> {
  await page.evaluate((id) => {
    const s = (window as any).__atlasTestApi.getState();
    window.location.hash = `#/w/${s.active.worldId}/writing/${id}`;
  }, id);
  await expect(page.locator('.atlas-writing-workspace-prose .ProseMirror')).toBeVisible({ timeout: 20000 });
}

async function storyOnDisk(page: Page, id: string): Promise<string> {
  return page.evaluate(async (id) => {
    const store = (window as any).__atlasTestApi.getActiveStore();
    return ((await store.getElement(id))?.story ?? '') as string;
  }, id);
}

test('the open scene reloads an outside edit to its story, even when Atlas keeps a rich-text copy', async ({ page }) => {
  test.slow(); // the editor chunk loads lazily
  await setupWorld(page, 'live scenes');
  const id = await createElement(page, 'narrative', { name: 'Scene', supertype: 'Book', story: 'The inn was quiet.' });
  await openScene(page, id);
  const pm = page.locator('.atlas-writing-workspace-prose .ProseMirror');
  await pm.click();
  await page.keyboard.press('End');
  await page.keyboard.type(' Rain fell.');
  // Atlas's save lands: story AND the rich-text copy now hold the typed text.
  await expect.poll(() => storyOnDisk(page, id), { timeout: 8000 }).toContain('Rain fell.');

  // The agent rewrites only `story`, the schema field it knows.
  await editFileOutside(page, id, { story: 'The inn burned down in the night.' });
  await comeBack(page);
  await expect(pm).toContainText('The inn burned down in the night.');
  await expect(pm).not.toContainText('Rain fell.');
});

/** A scene open with its third line half written, and another program's text in its file by then. */
async function bothWrote(page: Page, size = { width: 1366, height: 650 }): Promise<string> {
  await setupWorld(page, 'live scenes 2');
  const id = await createElement(page, 'narrative', { name: 'The crossing', supertype: 'Scene', story: Array.from({ length: 12 }, (_, i) => `Line ${i + 1}. The bell rang on the quay and nobody looked up from the nets.`).join('\n\n') });
  // A world is made at a desk: its list, which says it stands, is shut away on a phone.
  await page.setViewportSize(size);
  await openScene(page, id);
  await page.locator('.ProseMirror p').nth(2).click({ position: { x: 40, y: 8 } });
  await editFileOutside(page, id, { story: 'Written by the agent.' });
  await page.keyboard.type('Mine. ');
  await expect(theirs(page)).toBeVisible({ timeout: 8000 });
  return id;
}
const theirs = (page: Page) => page.locator('[data-role="writing-theirs"]');

for (const size of [{ name: 'desk', width: 1366, height: 650 }, { name: 'phone', width: 390, height: 844 }]) {
  test(`a letter typed over another program's text writes nothing over it: a block asks, and the caret and the lines stay, ${size.name}`, async ({ page }) => {
    test.slow();
    const id = await bothWrote(page, { width: size.width, height: size.height });
    expect(await storyOnDisk(page, id)).toBe('Written by the agent.');
    const pm = page.locator('.atlas-writing-workspace-prose .ProseMirror');
    await expect(pm).toBeFocused();
    // Typing goes on where it was.
    await page.keyboard.type('Still mine. ');
    await expect(page.locator('.ProseMirror p').nth(2)).toContainText('Mine. Still mine.');
    /** Where the written line stands, against the block over it. */
    const at = () => page.evaluate(() => {
      const line = document.querySelectorAll('.ProseMirror p')[2].getBoundingClientRect();
      const body = document.querySelector('.atlas-writing-workspace-body')!.getBoundingClientRect();
      const block = document.querySelector('[data-role="writing-theirs"]')!.getBoundingClientRect();
      return { line: Math.round(line.top), under: body.top >= block.bottom, wide: block.left >= 0 && block.right <= innerWidth };
    });
    const shut = await at();
    expect(shut).toMatchObject({ under: true, wide: true });
    await page.locator('[data-action="theirs-see"]').click();
    await expect(theirs(page)).toContainText('Written by the agent.');
    expect((await at()).under).toBe(true);
    await page.locator('[data-action="theirs-see"]').click();
    // A page near its top has no scroll to give: the line comes back to where it stood.
    expect(await at()).toEqual(shut);
    await page.locator('[data-action="theirs-mine"]').click();
    await expect.poll(() => storyOnDisk(page, id)).toContain('Still mine.');
    await expect(theirs(page)).toHaveCount(0);
    await expect(page.locator('[data-role="writing-saved"]')).toHaveText(/^Saved/);
  });
}

for (const size of [{ name: 'a phone on its side', width: 844, height: 340 }, { name: 'a small phone with its keyboard up', width: 360, height: 300 }]) {
  test(`the choice shows its line and its presses whole, ${size.name}`, async ({ page }) => {
    await bothWrote(page, size);
    await expect(theirs(page)).toBeVisible();
    const seen = () => page.evaluate(() => {
      const block = document.querySelector('[data-role="writing-theirs"]')!;
      const view = block.parentElement!.getBoundingClientRect();
      return [block.querySelector('.atlas-writing-notice-line')!, ...block.querySelectorAll('button')].map(e => {
        const r = e.getBoundingClientRect();
        return r.height > 0 && r.top >= view.top - 1 && r.bottom <= Math.min(view.bottom, window.innerHeight) + 1;
      });
    });
    expect(await seen()).toEqual([true, true, true, true]);
    await theirs(page).getByRole('button', { name: 'See theirs' }).click();
    expect(await seen()).toEqual([true, true, true, true]);
  });
}

test('the tab closed with the choice open: my text and the block stand there again, and theirs is kept with a press', async ({ page }) => {
  test.slow();
  const id = await bothWrote(page);
  await page.keyboard.type('And on.');
  await page.reload();
  await expect(theirs(page)).toBeVisible({ timeout: 20000 });
  const pm = page.locator('.atlas-writing-workspace-prose .ProseMirror');
  await expect(pm).toContainText('Mine. And on.');
  expect(await storyOnDisk(page, id)).toBe('Written by the agent.');
  await page.locator('[data-action="theirs-keep"]').focus();
  await page.keyboard.press('Enter');
  await expect(pm).toHaveText('Written by the agent.');
  await expect(pm).toBeFocused();
  await expect(page.locator('[data-role="writing-mine"]')).toBeVisible();
  await page.locator('[data-action="yours-see"]').click();
  await expect(page.locator('[data-role="writing-mine"]')).toContainText('Mine. And on.');
  // Chosen once: nothing waits any more.
  await page.reload();
  await expect(pm).toHaveText('Written by the agent.', { timeout: 20000 });
  await expect(theirs(page)).toHaveCount(0);
});

test('with nothing unsaved the new text comes with the caret and the scroll where they were, and one line says so', async ({ page }) => {
  test.slow();
  await page.setViewportSize({ width: 1366, height: 650 });
  await setupWorld(page, 'live scenes 3');
  const lines = Array.from({ length: 30 }, (_, i) => `Line ${i + 1}. The bell rang on the quay and nobody looked up from the nets.`);
  const id = await createElement(page, 'narrative', { name: 'The crossing', supertype: 'Scene', story: lines.join('\n\n') });
  await openScene(page, id);
  await page.locator('.ProseMirror p').nth(18).click({ position: { x: 40, y: 8 } });
  const at = () => page.evaluate(() => {
    const p = document.querySelectorAll('.ProseMirror p')[18];
    return { top: Math.round(p.getBoundingClientRect().top), caret: getSelection()!.anchorOffset, here: p.contains(getSelection()!.anchorNode), focus: document.activeElement === document.querySelector('.ProseMirror') };
  });
  const before = await at();
  await editFileOutside(page, id, { story: lines.map((l, i) => (i === 25 ? 'Rewritten by the agent.' : l)).join('\n\n') });
  await comeBack(page);
  await expect(page.locator('[data-role="writing-notice"]')).toHaveText('This scene was changed elsewhere. You see the new text.');
  await expect(page.locator('.ProseMirror')).toContainText('Rewritten by the agent.');
  const after = await at();
  expect(after).toMatchObject({ caret: before.caret, here: true, focus: true });
  expect(Math.abs(after.top - before.top)).toBeLessThanOrEqual(2);
  await page.keyboard.type('x');
  await expect(page.locator('[data-role="writing-notice"]')).toHaveCount(0);
  await expect.poll(() => storyOnDisk(page, id), { timeout: 8000 }).toContain('Rewritten by the agent.');
});

test('the open knowledge entry reloads an outside edit', async ({ page }) => {
  test.slow();
  await setupWorld(page, 'live knowledge');
  const id = await createElement(page, 'narrative', { name: 'rumor', subtype: 'knowledge', story: 'The count is away.' });
  await page.evaluate((id) => {
    const s = (window as any).__atlasTestApi.getState();
    window.location.hash = `#/w/${s.active.worldId}/knowledge/${id}`;
  }, id);
  const pm = page.locator('.atlas-knowledge-prose-rich .ProseMirror');
  await expect(pm).toContainText('The count is away.', { timeout: 20000 });
  await editFileOutside(page, id, { story: 'The count has returned.' });
  await comeBack(page);
  await expect(pm).toContainText('The count has returned.');
});

test('the element list marks what changed on disk: a count, a filter, a dot until opened', async ({ page }) => {
  await setupWorld(page, 'live marks');
  const a = await createElement(page, 'character', { name: 'Aster' });
  await createElement(page, 'character', { name: 'Birch' });
  await page.click('.atlas-mode-btn[data-action="mode-elements"]');
  await editFileOutside(page, a, { description: 'the agent was here' });
  await page.evaluate(() => (window as any).__atlasTestApi.rescanNow());

  const bar = page.locator('.atlas-disk-notice');
  await expect(bar).toHaveAttribute('data-active', 'true');
  await expect(bar).toContainText('1 changed on disk');
  await expect(page.locator(`.atlas-row[data-element-id="${a}"]`)).toHaveAttribute('data-disk-changed', 'true');

  // "show" narrows the list to what changed; "show all" brings the rest back.
  await bar.locator('[data-disk-action="show"]').click();
  await expect(page.locator('.atlas-list .atlas-row')).toHaveCount(1);
  await bar.locator('[data-disk-action="show"]').click();
  await expect(page.locator('.atlas-list .atlas-row')).toHaveCount(2);

  // Opening the element clears its mark, and with it the notice.
  await page.locator(`.atlas-row[data-element-id="${a}"]`).click();
  await expect(page.locator(`.atlas-row[data-element-id="${a}"]`)).not.toHaveAttribute('data-disk-changed', 'true');
  await expect(bar).toHaveAttribute('data-active', 'false');
});

// Convention 103: a thing a row reads joins the list memo's inputs. The arrival
// flash repaints the list on its own, so only a change to the marks ALONE
// (the dismiss) proves the marks are an input.
test('dismissing the notice clears the row marks, with nothing else changing', async ({ page }) => {
  await setupWorld(page, 'live dismiss');
  const b = await createElement(page, 'character', { name: 'Birch' });
  await page.click('.atlas-mode-btn[data-action="mode-elements"]');
  await editFileOutside(page, b, { description: 'outside' });
  await page.evaluate(() => (window as any).__atlasTestApi.rescanNow());
  const row = page.locator(`.atlas-row[data-element-id="${b}"]`);
  await expect(row).toHaveAttribute('data-disk-changed', 'true');
  await expect(row).not.toHaveAttribute('data-flash', 'true', { timeout: 5000 }); // the flash has ended
  await page.locator('.atlas-disk-notice [data-disk-action="dismiss"]').click();
  await expect(row).not.toHaveAttribute('data-disk-changed', 'true');
});

test('"reload from disk" in Ctrl+K runs a pass and says what it found', async ({ page }) => {
  await setupWorld(page, 'live command');
  const a = await createElement(page, 'character', { name: 'Cedar' });
  await editFileOutside(page, a, { description: 'outside' });
  await page.keyboard.press('Control+k');
  await page.locator('[data-role="cmdk-input"]').fill('reload');
  await expect(page.locator('.atlas-cmdk-row[data-kind="action"]')).toContainText('Reload from disk');
  await page.keyboard.press('Enter');
  await expect(page.locator('.ow-toast', { hasText: '1 element changed on disk.' })).toBeVisible();
  await page.keyboard.press('Control+k');
  await page.locator('[data-role="cmdk-input"]').fill('reload');
  await page.keyboard.press('Enter');
  await expect(page.locator('.ow-toast', { hasText: 'Nothing changed on disk.' })).toBeVisible();
});

// The world's notes travel in its folder.
async function prefsOnDisk(page: Page): Promise<any> {
  return page.evaluate(async () => {
    async function find(dir: FileSystemDirectoryHandle): Promise<FileSystemFileHandle | null> {
      for await (const [name, h] of (dir as any).entries()) {
        if (h.kind === 'directory') { const f = await find(h); if (f) return f; }
        else if (name === 'world-prefs.json') return h;
      }
      return null;
    }
    const root = await navigator.storage.getDirectory();
    const h = await find(await root.getDirectoryHandle('live-root'));
    return h ? JSON.parse(await (await h.getFile()).text()) : null;
  });
}

test('world notes are written to the folder, and a browser that lost them gets them back from it', async ({ page }) => {
  await setupWorld(page, 'noted world');
  await page.click('[data-action="open-notes"]');
  await page.locator('.atlas-notes-textarea').fill('The ferryman owes us two silver.');
  await expect.poll(async () => (await prefsOnDisk(page))?.notes, { timeout: 5000 }).toBe('The ferryman owes us two silver.');

  // This browser forgets (site data cleared for the registry's copy): the
  // folder still has them, and the next open brings them back.
  await page.evaluate(() => {
    const reg = JSON.parse(localStorage.getItem('atlas_worlds_registry')!);
    delete reg.worlds[0].notes;
    localStorage.setItem('atlas_worlds_registry', JSON.stringify(reg));
    localStorage.removeItem('atlas_world_prefs_synced');
  });
  await page.reload();
  await page.waitForSelector('.atlas-shell');
  await page.click('.atlas-mode-btn[data-action="mode-worlds"]');
  await page.click('.atlas-row[data-world-id]:has-text("noted world")');
  await expect.poll(() => page.evaluate(() => (window as any).__atlasTestApi.getState().registry.worlds[0].notes), { timeout: 5000 })
    .toBe('The ferryman owes us two silver.');
});

// The reload remount keeps the writer's place.
test('a scene reloaded from disk keeps the editor focused', async ({ page }) => {
  test.slow();
  await setupWorld(page, 'live focus');
  const id = await createElement(page, 'narrative', { name: 'Scene', supertype: 'Book', story: 'Line one.' });
  await openScene(page, id);
  const pm = page.locator('.atlas-writing-workspace-prose .ProseMirror');
  await pm.click();
  await expect(pm).toBeFocused();
  await editFileOutside(page, id, { story: 'Line one, rewritten by the agent.' });
  await comeBack(page);
  await expect(pm).toContainText('rewritten by the agent');
  await expect(page.locator('.atlas-writing-workspace-prose .ProseMirror')).toBeFocused();
});

for (const size of [{ name: 'desk', width: 1366, height: 650 }, { name: 'phone', width: 390, height: 844 }]) {
  test(`an open knowledge entry shows another program's text, and with something unsaved asks, ${size.name}`, async ({ page }) => {
    test.slow();
    await setupWorld(page, 'live entries');
    const lines = Array.from({ length: 30 }, (_, i) => `Line ${i + 1}. The tithe is due on the quay and nobody has paid it yet.`);
    const id = await createElement(page, 'narrative', { name: 'The debt', subtype: 'knowledge', story: lines.join('\n\n') });
    await page.setViewportSize({ width: size.width, height: size.height });
    await page.evaluate((id) => {
      const s = (window as any).__atlasTestApi.getState();
      window.location.hash = `#/w/${s.active.worldId}/knowledge/${id}`;
    }, id);
    const pm = page.locator('.atlas-knowledge-prose-rich .ProseMirror');
    await expect(pm).toBeVisible({ timeout: 20000 });
    await page.locator('.ProseMirror p').nth(18).click({ position: { x: 40, y: 8 } });
    const line = () => page.evaluate(() => Math.round(document.querySelectorAll('.ProseMirror p')[18].getBoundingClientRect().top));
    const stood = await line();

    // Nothing unsaved: the new text comes, its lines where they were, and one line says so, in sight.
    await editFileOutside(page, id, { story: [...lines.slice(0, 29), 'And the last one.'].join('\n\n') });
    await comeBack(page);
    const notice = page.locator('[data-role="writing-notice"]');
    await expect(notice).toHaveText('This entry was changed elsewhere. You see the new text.');
    await expect(notice).toBeInViewport({ ratio: 1 });
    await expect(pm).toContainText('And the last one.');
    await expect(pm).toBeFocused();
    expect(Math.abs(await line() - stood)).toBeLessThanOrEqual(2);

    // Half a sentence unsaved: a block asks, over the prose and in sight, and takes nothing.
    await editFileOutside(page, id, { story: 'Written by the agent.' });
    await page.keyboard.type('Mine. ');
    await expect(theirs(page)).toBeVisible({ timeout: 8000 });
    await expect(theirs(page)).toContainText('Somebody changed this entry meanwhile. Yours is not saved yet.');
    await expect(theirs(page)).toBeInViewport({ ratio: 1 });
    expect(await storyOnDisk(page, id)).toBe('Written by the agent.');
    const at = await page.evaluate(() => {
      const block = document.querySelector('[data-role="writing-theirs"]')!.getBoundingClientRect();
      const body = document.querySelector('.atlas-knowledge-detail')!.getBoundingClientRect();
      return { under: body.top >= block.bottom, wide: block.left >= 0 && block.right <= innerWidth, scrolls: document.querySelector('.atlas-knowledge-room')!.scrollTop };
    });
    expect(at).toEqual({ under: true, wide: true, scrolls: 0 });

    // By keyboard: theirs is kept, and mine stands to be copied.
    await page.locator('[data-action="theirs-keep"]').focus();
    await page.keyboard.press('Enter');
    await expect(pm).toHaveText('Written by the agent.');
    await expect(pm).toBeFocused();
    await page.locator('[data-action="yours-see"]').click();
    await expect(page.locator('[data-role="writing-mine"]')).toContainText('Mine.');
    await page.screenshot({ path: test.info().outputPath(`entry-${size.name}.png`) });
  });
}
