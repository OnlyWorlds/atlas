/*
 * The owner's visible run 1 (OWNER-RUN-1.md), the page's part: N5 (a drag on the app's own bar
 * selects nothing) and N6 (for a screen reader: the question's box named by its sentence, a problem
 * line's parts read with spaces between them, each problem press named with its file).
 */
import { test, expect } from 'playwright/test';
import { open } from './lib';
import { state, world, problem, q, at, resetN } from './fx';

test('N5: a drag across the app\'s own bar selects none of its words', async ({ page }) => {
  await open(page, state({ worlds: [world({ name: 'Moppetopia' })] }));
  const bar = page.locator('#bar');
  const box = (await bar.boundingBox())!;
  await page.mouse.move(box.x + 4, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2, { steps: 12 });
  await page.mouse.up();
  expect(await page.evaluate(() => window.getSelection()?.toString() ?? '')).toBe('');
  // and its words are none of a double click's either
  await bar.locator('.wn').dblclick();
  expect(await page.evaluate(() => window.getSelection()?.toString() ?? '')).toBe('');
});

/** The accessibility tree over CDP: each node with its role, name, children and whether it is ignored. */
async function axTree(page: import('playwright/test').Page) {
  const cdp = await page.context().newCDPSession(page);
  const { nodes } = (await cdp.send('Accessibility.getFullAXTree')) as { nodes: Array<{ nodeId: string; ignored: boolean; role?: { value: string }; name?: { value: string }; childIds?: string[] }> };
  const by = new Map(nodes.map((n) => [n.nodeId, n]));
  return { nodes, by };
}

/** A node's text as a screen reader joins it (UI Automation's list item read in the owner's run): its leaves in order, a press by its name. */
function leaves(by: Map<string, any>, id: string, out: string[] = []): string[] {
  const n = by.get(id);
  if (!n) return out;
  const role = n.role?.value;
  if (!n.ignored && role === 'button') { out.push(n.name?.value ?? ''); return out; }
  if (!n.ignored && (role === 'StaticText' || role === 'text') && n.name?.value) { out.push(n.name.value); return out; }
  for (const c of n.childIds ?? []) leaves(by, c, out);
  return out;
}

test('N6: the question box named by its sentence; a problem line read with spaces at its joins; each problem press named with its file', async ({ page }) => {
  resetN();
  await open(page, state({ worlds: [world({ problems: 3, elements: 465 })], questions: [q('q1', 'Claude Code', { name: 'claude-code' })] }),
    [problem('not_json', 'elements/character/broken.json', at(19, 4)), problem('not_json', 'elements/location/mill.json', at(19, 5)),
      problem('world_unreadable', null, at(19, 6), { misnamed: { found: 'World.json', wanted: 'world.json' } })]);
  await page.waitForTimeout(500);
  const { nodes, by } = await axTree(page);
  // the question's box: a group whose name is its sentence
  const groups = nodes.filter((n) => !n.ignored && n.role?.value === 'group').map((n) => n.name?.value ?? '');
  expect(groups).toContain('Claude Code wants to read Moppetopia. Nothing has been read yet.');
  // a problem line, as one run (its parts joined as the reader joins them, with nothing put
  // between): the time, the sentence, the count and the presses, each apart by a space
  const items = nodes.filter((n) => !n.ignored && n.role?.value === 'listitem').map((n) => leaves(by, n.nodeId).join(''));
  const broken = items.find((l) => l.includes('broken.json'));
  expect(broken, 'the problem line of broken.json').toBe('19:04 The service could not read elements/character/broken.json: it is not valid JSON the other 465 elements read as before Read broken.json again Show the file broken.json');
  // each problem press named with its file; the world's problem by the world's name; the words seen unchanged
  const names = nodes.filter((n) => !n.ignored && n.role?.value === 'button').map((n) => n.name?.value ?? '');
  for (const want of ['Read broken.json again', 'Show the file broken.json', 'Read mill.json again', 'Show the file mill.json', 'Read Moppetopia again']) expect(names).toContain(want);
  expect(names).not.toContain('Read it again');
  expect(names).not.toContain('Show the file');
  await expect(page.locator('.stand [data-a="reread"]').first()).toHaveText('Read it again');
  await expect(page.locator('.stand [data-a="showfile"]').first()).toHaveText('Show the file');
});

test('N2 (gate of leg 8): a name holding $& and its kin is named as written in a press\'s name', async ({ page }) => {
  resetN();
  const W = 'Mop $& $` $\' $$ pe';
  await open(page, state({ worlds: [world({ name: W, problems: 2 })], questions: [q('q1', null)], open: { entry: 'e1', name: W, kind: 'folder', folder: 'C:\\Worlds\\Mop', world: world({ name: W, problems: 2 }), hold_error: null } }),
    [problem('not_json', 'elements/character/a$&b$$c.json', at(19, 4)), problem('world_unreadable', null, at(19, 6), { misnamed: { found: 'World.json', wanted: 'world.json' } })]);
  await page.waitForTimeout(500);
  const names = await page.evaluate(() => [...document.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') ?? ''));
  for (const want of ['Read a$&b$$c.json again', 'Show the file a$&b$$c.json', `Read ${W} again`, `Allow for an unnamed program, ${W}`, `Not now for an unnamed program, ${W}`]) expect(names, want).toContain(want);
});
