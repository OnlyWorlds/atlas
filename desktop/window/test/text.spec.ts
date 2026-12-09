/*
 * W13 (§2k): a name is only ever text. An AI app naming itself with markup in its name, title and
 * version, a world and an element named so, a search that holds it, a refusal's words and a path:
 * each is shown as its letters, and nothing of it runs or draws.
 */
import { test, expect } from 'playwright/test';
import { open, line } from './lib';
import { WID, FOLDER, state, world, att, read, ans, conn, change, problem, q, at, resetN } from './fx';

const M = '<img src=x onerror="window.__ran=1"><b>bold</b><script>window.__ran=2</script>';

test('W13: markup in every name is shown as its letters, and nothing runs or draws', async ({ page }) => {
  resetN();
  const w = world({ name: 'World ' + M, folder: 'C:\\Worlds\\<i>f</i>' });
  const a = att('a1', 'Shown ' + M, { name: 'name ' + M, version: 'v' + M, title: 'title ' + M });
  const lines = [conn('a1', 'Shown ' + M, 'connected', at(13, 53)),
    read('a1', 'Shown ' + M, 'search_elements', { query: 'q' + M }, at(13, 54), ans(at(13, 54), 1, ['Element ' + M])),
    read('a1', 'Shown ' + M, 'get_element', { id: 'id' + M }, at(13, 55), ans(at(13, 55), null, [], { refused: true, text: 'Refused ' + M })),
    change('Changed ' + M, 'character', 'new', at(13, 56)),
    problem('not_json', 'path ' + M + '.json', at(13, 57))];
  a.worlds[0].last_read = lines[1];
  await open(page, state({ worlds: [w], attachments: [a], questions: [q('q1', 'Q ' + M, { name: 'qn ' + M, version: M })], always: [{ name: 'name ' + M, world: WID }],
    open: { entry: 'e1', name: 'Atlas ' + M, kind: 'folder', folder: 'C:\\Worlds\\' + M, world: w, hold_error: null } }), lines);
  await page.waitForTimeout(300);
  for (const el of await page.locator('[data-a="line"]').all()) await el.click();
  await page.locator('[data-a="orow"]').click();
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => (window as unknown as { __ran?: number }).__ran)).toBeUndefined();
  expect(await page.locator('#panel img, #bar img, #strip img, #row img, #panel script, #panel b:text-is("bold")').count()).toBe(0);
  const t = await page.locator('body').innerText();
  // each value cut at 80 by the rule, but its first letters are there as letters
  for (const head of ['Shown <img src=x onerror=', 'World <img src=x', 'q<img src=x', 'Element <img', 'Refused <img src=x', 'Changed <img src=x', 'path <img src=x', 'It named itself “name <img src=x']) {
    expect(t, head).toContain(head);
  }
  expect(await page.title()).toContain('World <img src=x');
});
