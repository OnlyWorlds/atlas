/**
 * What the editor can't show stays in the story (1.162.1), as a person meets it: a story from elsewhere with a table, a
 * comment, a picture and ticks is opened in the writing room, a letter is typed at its end, it is saved, left and opened
 * again. The file has every byte of it, the letter too; the table stands on the screen as typed, inside the text's own
 * width, and says so. No picture is fetched. At a desk and on a phone; the phone's in the other engines too.
 */
import { test, expect, type Page } from './engine';
import { ADD_WORLD } from './add-world';

const TABLE = '| who | *where* | what was said there, at some length |\n|:----|--:|---|\n| Kira | the_mill  | "Nobody has ground corn here since the flood." |';
const STORY = `Kira came home.\n\n${TABLE}\n\n<!-- check the year -->\n\nSee ![the mill](https://example.com/m_1.png "At dusk") from the road.\n\n- [ ] ask her\n- [x] cross the river\n\nIt rained.`;

async function openStory(page: Page): Promise<string> {
  const boot = async (): Promise<void> => {
    await page.goto('/');
    await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  };
  await boot();
  await page.evaluate(async () => { await (window as any).__atlasTestApi.resetAll(); });
  await boot();
  await page.evaluate(async () => {
    const api = (window as any).__atlasTestApi;
    const root = await navigator.storage.getDirectory();
    api.setNextDirectory(await root.getDirectoryHandle('kept-as-typed-root', { create: true }));
    await api.setupHomeFolder();
  });
  await page.locator(ADD_WORLD).waitFor({ state: 'attached' });
  await page.locator(ADD_WORLD).evaluate((b: HTMLElement) => b.click());
  await page.locator('[data-modal="add-world"] [data-choice="create-local"]').click();
  await page.fill('input[name="world-name"]', 'kept as typed');
  await page.click('[data-modal="create-world"] [data-action="pick"]');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi.getActiveStore()));
  return page.evaluate(async (story) => {
    const api = (window as any).__atlasTestApi;
    const store = api.getActiveStore();
    const { id } = await store.createElement('narrative', { name: 'The mill', supertype: 'Scene', story });
    api.patchData(await store.listElements());
    return id;
  }, STORY);
}

async function go(page: Page, path: string): Promise<void> {
  await page.evaluate((p) => { window.location.hash = `#/w/${/#\/w\/([^/]+)/.exec(window.location.hash)![1]}/${p}`; }, path);
}

const inFile = (page: Page, id: string): Promise<string> => page.evaluate(async (nid) => {
  const all = await (window as any).__atlasTestApi.getActiveStore().listElements();
  return all.find((e: any) => e.id === nid).story;
}, id);

async function stands(page: Page): Promise<void> {
  const prose = page.locator('.atlas-writing-workspace-prose .ProseMirror');
  await expect(prose).toBeVisible();
  const kept = prose.locator('pre.atlas-as-typed');
  await expect(kept).toHaveCount(2);
  expect(await kept.first().evaluate(el => el.textContent)).toBe(TABLE);
  expect(await kept.first().evaluate(el => getComputedStyle(el, '::before').content)).toBe('"Kept as typed"');
  expect(await kept.first().evaluate(el => el.scrollWidth - el.clientWidth), 'nothing of it stands past its side').toBeLessThanOrEqual(1);
  await expect(prose.locator('.atlas-kept-picture')).toHaveText('the mill');
  await expect(prose.locator('li').first()).toHaveText('[ ] ask her');
}

for (const [where, width, height, tag] of [['at a desk', 1440, 900, ''], ['on a phone', 390, 844, ''], ['on a phone', 390, 844, ' @firefox']] as const) {
  test(`a letter typed in a story with a table takes nothing out of it, ${where}${tag}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    let fetched = 0;
    await page.route('https://example.com/**', (route) => { fetched++; return route.fulfill({ status: 204, body: '' }); });
    const id = await openStory(page);
    await go(page, `writing/${id}`);
    await stands(page);

    await page.locator('.atlas-writing-workspace-prose .ProseMirror > p', { hasText: 'It rained.' }).click();
    await page.keyboard.press('End');
    await page.keyboard.type('Q');
    await expect.poll(() => inFile(page, id)).toBe(`${STORY}Q`);

    await go(page, 'home');
    await expect(page.locator('.atlas-writing-workspace')).toHaveCount(0);
    await go(page, `writing/${id}`);
    await stands(page);

    // Typed in the block itself: it is written as it stands.
    await page.evaluate(() => {
      const code = document.querySelector('pre.atlas-as-typed code')!;
      (code.closest('.ProseMirror') as HTMLElement).focus();
      const text = document.createTreeWalker(code, NodeFilter.SHOW_TEXT).nextNode()!;
      window.getSelection()!.collapse(text, 2);
    });
    await page.keyboard.type('*a_b* ');
    await expect.poll(() => inFile(page, id)).toBe(`${STORY}Q`.replace('| who', '| *a_b* who'));
    expect(fetched).toBe(0);
  });
}
