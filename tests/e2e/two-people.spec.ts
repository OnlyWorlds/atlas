/**
 * Who a second person is to the first (1.150.0): on a new Character's page, in a word of one's own, written once
 * and read back from the file; then a line in the Web with that word on it, by mouse, keyboard and finger; taken
 * away again; and on the world's front page a line between the two squares, its word on it at rest.
 */
import { test, expect, type Page } from './engine';

const M = '0192a000-0000-7000-8000-0000005b0001';
const Q = '0192a000-0000-7000-8000-0000005b0002';

/** A new browser world that holds a Character and a Location, and a second Character made through New. */
async function twoPeople(page: Page): Promise<{ world: string; joren: string }> {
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
  const world = await page.evaluate(async ({ M, Q }) => {
    const api = (window as any).__atlasTestApi;
    const store = api.getActiveStore();
    await store.createElement('location', { id: Q, name: 'Hallow Quay', description: 'A harbour town.' });
    await store.createElement('character', { id: M, name: 'Marit Oske', description: 'Mends nets on the quay.' });
    const j = await store.createElement('character', { name: 'Joren Oske' });
    api.patchData(await store.listElements());
    return { world: api.getState().active.worldId as string, joren: j.id as string };
  }, { M, Q });
  await page.evaluate(h => { window.location.hash = h; }, `#/w/${world.world}/element/${world.joren}`);
  await expect(word(page)).toBeVisible();
  return world;
}

const word = (page: Page) => page.locator('.atlas-tie-word');
const rows = (page: Page) => page.locator('.atlas-tie-row');
/** The Relations as the folder holds them. */
const relations = (page: Page): Promise<Array<Record<string, unknown>>> => page.evaluate(async () => {
  const all = await (window as any).__atlasTestApi.getActiveStore().listElements();
  return all.filter((e: any) => e.type === 'relation').map((e: any) => ({ name: e.name, supertype: e.supertype, subtype: e.subtype, actor: e.actor, characters: e.characters }));
});
const web = (page: Page, world: string, id: string) => page.evaluate(async ({ world, id }) => {
  const { openWebOn } = await import('/src/ui/open-web.ts' as string);
  openWebOn(world, id);
}, { world, id });

for (const tag of ['', ' @firefox']) {
  test(`a word typed is one Relation, a line in the Web, and goes again${tag}`, async ({ page }) => {
    const { world, joren } = await twoPeople(page);
    await expect(page.locator('.atlas-tie-line')).toHaveText('is Marit Oske\'s');
    await word(page).click();
    await page.keyboard.type('debtor');
    await page.keyboard.press('Enter');
    await expect(page.locator('.atlas-tie-said')).toHaveText(['is Marit Oske\'s debtor']);
    // The focus goes on to what they want, and the box is empty for the next; leaving both writes nothing more.
    await expect(page.getByRole('textbox', { name: 'What does Joren Oske want?' })).toBeFocused();
    await expect(word(page)).toHaveValue('');
    await page.locator('.atlas-short-text').click();
    await expect.poll(() => relations(page)).toEqual([{ name: 'Joren Oske, debtor of Marit Oske', supertype: 'Personal', subtype: 'debtor', actor: joren, characters: [M] }]);

    await web(page, world, joren);
    const line = page.locator('.atlas-context-graph-tie-word');
    await expect(line).toHaveText('debtor of');
    await expect(line).toHaveAccessibleName('Joren Oske, debtor of Marit Oske. Open');
    // The head stands between the word and Marit, whom it is said to.
    const x = async (sel: string) => { const b = (await page.locator(sel).boundingBox())!; return [b.x + b.width / 2, b.y + b.height / 2]; };
    const far = (p: number[], q: number[]) => Math.hypot(p[0] - q[0], p[1] - q[1]);
    const head = await x('.atlas-context-graph-tie-head');
    expect(far(head, await x(`.atlas-context-graph-node[data-element-id="${M}"]`))).toBeLessThan(far(head, await x(`.atlas-context-graph-node[data-element-id="${joren}"]`)));
    // No dot for it: the two people alone.
    await expect(page.locator('.atlas-context-graph-node')).toHaveCount(2);

    // Taken away on the page, it is gone from the folder and from the Web.
    await page.getByRole('button', { name: 'Take away Joren Oske, debtor of Marit Oske' }).click();
    await expect(rows(page)).toHaveCount(0);
    await expect.poll(() => relations(page)).toEqual([]);
    await expect(line).toHaveCount(0);

    // A second word, said by leaving the line; its word in the Web opens it by keyboard.
    await word(page).fill('old friend');
    await page.locator('.atlas-short-text').click();
    await expect(rows(page)).toHaveCount(1);
    await expect(line).toHaveText('old friend');
    await expect(page.locator('.atlas-context-graph-tie-head')).toHaveCount(0);
    await line.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.atlas-middle [data-role="element-name"]')).toHaveText('Joren Oske, old friend of Marit Oske');
    // Its own page is short, and its Web the two people with the line between them, its word the one that is open.
    await expect(page.locator('.atlas-detail .atlas-detail-section [data-field]')).toHaveCount(1);
    await expect(page.locator('.atlas-context-graph-node')).toHaveCount(2);
    await expect(line).toHaveText('old friend');
    await expect(line).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('.atlas-context-preview-name, .atlas-context-preview-header').first()).toContainText('Joren Oske, old friend of Marit Oske');
  });
}

test('a sentence is written, and put right with a press on it', async ({ page }) => {
  await twoPeople(page);
  const one = (await word(page).boundingBox())!.height;
  await word(page).click();
  await page.keyboard.type('late husband\'s brother, who was steering the night he drowned, and never said a word of it to anybody aboard');
  // It grows with what is typed rather than scroll sideways, and Enter saves it.
  expect((await word(page).boundingBox())!.height).toBeGreaterThan(one + 10);
  await page.keyboard.press('Enter');
  await expect(rows(page)).toHaveCount(1);
  expect((await word(page).boundingBox())!.height).toBeCloseTo(one, 0);
  await page.locator('button.atlas-tie-said').click();
  await expect(word(page)).toBeFocused();
  await expect(word(page)).toHaveValue(/^late husband's brother/);
  await word(page).fill('brother-in-law');
  await page.keyboard.press('Enter');
  await expect(page.locator('.atlas-tie-said')).toHaveText(['is Marit Oske\'s brother-in-law']);
  expect((await relations(page)).map(r => [r.name, r.subtype])).toEqual([['Joren Oske, brother-in-law of Marit Oske', 'brother-in-law']]);
});

test('the next press takes the word with it, and lands', async ({ page }) => {
  await twoPeople(page);
  await word(page).fill('brother');
  // The press that leaves the box ticks what it was on.
  const tick = page.locator(`[data-tie="here"][data-tie-to="${Q}"]`);
  await tick.click();
  await expect(tick).toBeChecked();
  await expect(rows(page)).toHaveCount(1);
  expect(await relations(page)).toHaveLength(1);
});

for (const size of [{ name: 'desk', width: 1440, height: 900 }, { name: 'phone', width: 390, height: 844 }]) {
  test(`on the front page a line joins the two squares, its word on it with nobody pressed, ${size.name}`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    const { world, joren } = await twoPeople(page);
    await word(page).fill('debtor');
    await word(page).press('Enter');
    await expect(rows(page)).toHaveCount(1);
    await page.evaluate(h => { window.location.hash = h; }, `#/w/${world}`);
    const tab = (name: string) => page.locator('.atlas-home-tab', { hasText: name });
    await tab('Picture').click();
    await expect(page.locator('.atlas-home-grid-cell[data-grid-id]')).toHaveCount(3);
    const said = page.locator('.atlas-home-grid-tie');
    await expect(said).toBeVisible();
    await expect(said).toHaveText('debtor of');
    await expect(page.locator('.atlas-home-grid-tie-head')).toBeVisible();
    /** What its letters lie over: names, what the squares show, the head. */
    const covered = () => page.evaluate(() => {
      const all = (sel: string) => [...document.querySelectorAll(sel)];
      const rows = all('.atlas-home-grid-tie > span').flatMap(e => [...e.getClientRects()]);
      return all('.atlas-home-grid-name, .atlas-home-grid-square .material-symbols-outlined').filter(e => {
        const b = e.getBoundingClientRect();
        return rows.some(r => r.left < b.right - 0.5 && r.right > b.left + 0.5 && r.top < b.bottom - 0.5 && r.bottom > b.top + 0.5);
      }).map(e => e.textContent);
    });
    expect(await covered()).toEqual([]);

    // Drawn while the Strand is in front, words stand as soon as the picture is shown; a third person is right beside the second.
    await tab('How it began').click();
    await page.evaluate(async ({ joren, M }) => {
      const api = (window as any).__atlasTestApi;
      const store = api.getActiveStore();
      const [rel] = (await store.listElements()).filter((e: any) => e.type === 'relation');
      await store.updateElement(rel.id, { name: 'Joren Oske, brother of Marit Oske', subtype: 'brother', actor: joren, characters: [M] });
      const ebba = await store.createElement('character', { name: 'Ebba Lind' });
      await store.createElement('relation', { name: 'Ebba Lind, sister of Joren Oske', supertype: 'Personal', subtype: 'sister', actor: ebba.id, characters: [joren] });
      api.patchData(await store.listElements());
    }, { joren, M });
    await tab('Picture').click();
    await expect(said).toHaveText(['brother of', 'sister of']);
    await expect(said.first()).toBeVisible();
    await expect(said.last()).toBeVisible();
    await expect(page.locator('.atlas-home-grid-tie-head:visible')).toHaveCount(2);
    expect(await covered()).toEqual([]);
    // It lies over a square's edge, and there the press is the square's.
    const under = await said.last().evaluate(w => {
      const row = w.firstElementChild!.getClientRects()[0];
      return [...document.querySelectorAll('.atlas-home-grid-square')].flatMap(s => {
        const b = s.getBoundingClientRect();
        const [x, y] = [[Math.max(row.left, b.left), Math.min(row.right, b.right)], [Math.max(row.top, b.top), Math.min(row.bottom, b.bottom)]];
        return x[1] - x[0] > 1 && y[1] - y[0] > 1 ? [s.contains(document.elementFromPoint((x[0] + x[1]) / 2, (y[0] + y[1]) / 2))] : [];
      });
    });
    expect(under.length).toBeGreaterThan(0);
    expect(under).not.toContain(false);

    await page.locator(`[data-grid-id="${joren}"]`).click();
    await expect(said.first()).toBeVisible();
    await expect(said.last()).toBeVisible();
    await expect(page.locator('.atlas-home-grid-tie.is-asked')).toHaveCount(2);
  });
}

for (const size of [{ name: 'desk', width: 1440, height: 900 }, { name: 'phone', width: 390, height: 844 }]) {
  test(`every word on a line stands at rest, long ones and several, ${size.name}`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    const { world, joren } = await twoPeople(page);
    for (const words of [['brother'], ['pays hush money to'], ['the one who knows about'], ['old friend', 'debtor'], ['brother', 'debtor', 'rival']]) {
      await page.evaluate(async ({ words, joren, M }) => {
        const api = (window as any).__atlasTestApi;
        const store = api.getActiveStore();
        for (const e of await store.listElements()) if (e.type === 'relation') await store.deleteElement(e.id);
        for (const w of words) await store.createElement('relation', { name: `Joren Oske, ${w}${/ (to|about)$/.test(w) ? '' : ' of'} Marit Oske`, supertype: 'Personal', subtype: w, actor: joren, characters: [M] });
        api.patchData(await store.listElements());
      }, { words, joren, M });
      await web(page, world, M);
      const drawn = page.locator('.atlas-context-graph-tie-word');
      await expect(drawn).toHaveText(words.map(w => new RegExp(`^${w}`)));
      // Each is what a press at its middle meets, inside the picture.
      await expect.poll(() => drawn.evaluateAll(all => all.every(e => {
        const r = e.getBoundingClientRect();
        const pane = e.closest('.atlas-context-pane-graph')!.getBoundingClientRect();
        return !e.closest('.is-word-hidden') && r.left >= pane.left && r.right <= pane.right && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === e;
      })), { message: words.join(', ') }).toBe(true);
    }
  });
}

test('five people who are all tied show the words between neighbours, and none where lines run side by side', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { world, joren } = await twoPeople(page);
  await page.evaluate(async ({ joren, M, Q }) => {
    const api = (window as any).__atlasTestApi;
    const store = api.getActiveStore();
    await store.deleteElement(Q);
    const people = [[M, 'Marit Oske'], [joren, 'Joren Oske']];
    for (const name of ['Ebba Lind', 'Anders Holm', 'Sunniva Ravn']) people.push([(await store.createElement('character', { name })).id, name]);
    const words = ['brother', 'debtor', 'old friend', 'rival', 'teacher', 'sworn enemy', 'cousin', 'employer', 'confidant', 'guardian'];
    for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) {
      const w = words.shift()!;
      await store.createElement('relation', { name: `${people[i][1]}, ${w} of ${people[j][1]}`, supertype: 'Personal', subtype: w, actor: people[i][0], characters: [people[j][0]] });
    }
    api.patchData(await store.listElements());
  }, { joren, M, Q });
  await page.evaluate(h => { window.location.hash = h; }, `#/w/${world}`);
  await page.locator('.atlas-home-tab', { hasText: 'Picture' }).click();
  await expect(page.locator('.atlas-home-grid-tie')).toHaveCount(10);
  await expect(page.locator('.atlas-home-grid-tie:visible')).toHaveText(['brother of', 'teacher of', 'employer of', 'guardian of']);
  await expect(page.locator('.atlas-home-grid-tie-head:visible')).toHaveCount(4);
  // Pressed, each of one person's own is there and whole.
  await page.locator(`[data-grid-id="${joren}"]`).click();
  await expect(page.locator('.atlas-home-grid-tie.is-asked:visible')).toHaveText(['brother of', 'teacher of', 'sworn enemy', 'cousin']);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('the box and the presses take a finger, and the word in the Web opens on a tap', async ({ page }) => {
    const { world, joren } = await twoPeople(page);
    expect((await word(page).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await word(page).tap();
    await page.keyboard.type('rival');
    await page.keyboard.press('Enter');
    await expect(rows(page)).toHaveCount(1);
    for (const press of await rows(page).getByRole('button').all()) expect((await press.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await web(page, world, joren);
    const line = page.locator('.atlas-context-graph-tie-word');
    await expect(line).toBeVisible();
    // The drawer has come in: the word stands inside the window, and still.
    let b = (await line.boundingBox())!;
    await expect.poll(async () => { const was = b.x; b = (await line.boundingBox())!; return b.x === was && b.x < 390; }).toBe(true);
    // The finger lands under the word, inside the room it keeps.
    await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2 + 14);
    await expect(page.locator('.atlas-middle [data-role="element-name"]')).toHaveText('Joren Oske, rival of Marit Oske');
  });
});
