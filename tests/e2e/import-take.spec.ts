/**
 * An evening's story brought back into its world (DESIGN_IMPORT.md, "Conflict UX"): the chat rewrote what
 * is over by now, and got one line wrong. Both texts of each stand in the review; one press takes all the
 * new ones, the wrong one is unticked, and the files hold what the review said. Once with the keyboard alone.
 */
import { test, expect, type Page } from './engine';

/** Twelve elements, two texts each: what the world says, and what the chat says after the evening. */
const TEXTS: Array<[type: string, name: string, field: string, mine: string, theirs: string]> = [
  ['Character', 'Thea Marsh', 'description', 'A ferrywoman of forty. She does not know who mends the nets at night.', 'A ferrywoman of forty. Since Friday she knows who mends the nets at night: Osric.'],
  ['Character', 'Thea Marsh', 'motivations', 'Wants to find out who comes to the boathouse.', 'Wants Osric to come in by the door from now on.'],
  ['Character', 'Osric Pell', 'description', 'He mends the nets at night and tells nobody.', 'He mends the nets by day now, on the open landing.'],
  ['Character', 'Osric Pell', 'reputation', 'People think he left the lake years ago.', 'People have seen him at the landing again.'],
  ['Character', 'Wenna Crake', 'description', 'Has not spoken to her sister Bessa since the wedding.', 'Speaks to her sister Bessa again since Friday evening.'],
  ['Character', 'Wenna Crake', 'motivations', 'Wants an excuse from Bessa first.', 'Wants to make up for eleven lost years.'],
  ['Character', 'Bessa Crake', 'description', 'Has not spoken to her sister Wenna since the wedding.', 'Speaks to her sister Wenna again since Friday evening.'],
  ['Character', 'Bessa Crake', 'motivations', 'Waits for Wenna to come to her.', 'Wants Wenna to stay over the winter.'],
  ['Character', 'Dov Lantry', 'description', 'Keeps the pump house and distrusts the new pump.', 'Keeps the pump house and is proud of the new pump.'],
  ['Character', 'Dov Lantry', 'reputation', 'Known for his bad temper.', 'Known for the evening he danced on the landing.'],
  ['Object', 'The old pump', 'description', 'It has run without a pause for thirty years, and the whole village sleeps to its sound.', 'It stands still since Friday. The village lay awake the first night without its sound.'],
  ['Object', 'The old pump', 'utility', 'Worn, but running.', 'Stopped for good.'],
  ['Object', 'The new pump', 'description', 'Stands under a sheet in the yard. Nobody has dared to switch it on.', 'Runs in the pump house since Friday. Thea switched it on.'],
  ['Object', 'The new pump', 'utility', 'Never used.', 'Running.'],
  ['Object', 'The night nets', 'description', 'Somebody mends them while the village sleeps.', 'Osric Pell mended them all these years.'],
  ['Object', 'The night nets', 'aesthetics', 'Mended with a green thread nobody sells here.', 'Mended with the green thread from Osric\'s old coat.'],
  ['Location', 'The boathouse', 'description', 'Locked at night, and yet the lamp is warm every morning.', 'Open at night since Friday, with a second key on the nail.'],
  ['Location', 'The pump house', 'description', 'A brick shed by the weir, full of the old pump\'s noise.', 'A brick shed by the weir, with the hum of the new pump.'],
  ['Location', 'The landing', 'description', 'Empty after dark.', 'Lit after dark, with a bench for whoever waits.'],
  ['Location', 'Lindmoor', 'description',
    'A village of forty houses on the north side of the lake. The road ends here. In winter the ferry is the only way out, and whoever misses the last one sleeps in the chapel. Everybody knows everybody, and nobody says so. The old pump keeps the lower houses dry, day and night, and has done so for thirty years. Two families have not shared a table since a wedding, and the village has arranged itself around that.',
    'A village of forty houses on the north side of the lake. The road ends here. In winter the ferry is the only way out, and whoever misses the last one sleeps in the chapel. Everybody knows everybody, and nobody says so. The new pump keeps the lower houses dry, day and night, and has done so since Friday. Two families share a table again, and the village has to arrange itself anew.'],
  ['Collective', 'The night watch', 'description', 'Three men who have never caught anybody.', 'Three men who thanked Osric Pell on the landing.'],
  ['Collective', 'The night watch', 'activity', 'Walks the shore with a lamp and a whistle.', 'Walks the shore with a lamp, a whistle and a key to the boathouse.'],
  ['Narrative', 'What the lake keeps', 'description', 'Open: who mends the nets?', 'Answered: Osric Pell mends the nets.'],
  // The one it got wrong: it was Osric she thanked.
  ['Relation', 'Thea and Osric', 'background', 'They have never met.', 'Thea thanked Dov Lantry for the nets.'],
];
const batch = (at: 3 | 4): Record<string, any[]> => {
  const out: Record<string, any[]> = {};
  for (const row of TEXTS) {
    const [type, name, field] = row;
    const list = (out[type] ??= []);
    let one = list.find(e => e.name === name);
    if (!one) list.push(one = { name });
    one[field] = row[at];
  }
  return out;
};
const FIRST = { World: { name: 'Lindmoor' }, ...batch(3) };
const AFTER = batch(4);
AFTER.Event = [{ name: 'The evening the old pump stopped', characters: ['Thea Marsh', 'Osric Pell', 'Dov Lantry'], description: 'Thea finds Osric in the boathouse.' }];
AFTER.Character[0].background = 'Took over the ferry from her aunt.';

const shot = async (page: Page, name: string): Promise<void> => {
  if (process.env.TAKE_FRAMES) await page.screenshot({ path: `${process.env.TAKE_FRAMES}/${name}.png` });
};
/** Every element file of this browser's worlds, by name. */
const files = (page: Page): Promise<Record<string, any>> => page.evaluate(async () => {
  const out: Record<string, any> = {};
  const walk = async (dir: any): Promise<void> => {
    for await (const [name, h] of dir.entries()) {
      if (h.kind === 'directory') await walk(h);
      else if (/\.json$/.test(name)) {
        const body = JSON.parse(await (await h.getFile()).text());
        if (body?.type && body?.id && body?.name) out[`${body.type}|${body.name}`] = body;
      }
    }
  };
  await walk(await navigator.storage.getDirectory());
  return out;
});
const said = (all: Record<string, any>, [type, name, field]: readonly string[]): unknown => all[`${type.toLowerCase()}|${name}`][field];

async function theWorld(page: Page, first: unknown = FIRST, elements = 15): Promise<void> {
  test.slow(); // the files of fifteen elements, written twice
  await page.goto('/#/import');
  await page.fill('[data-role="paste"]', JSON.stringify(first));
  await page.click('[data-action="load"]');
  await page.click('[data-action="import"]');
  const ask = page.locator('[data-modal="where-ask"]');
  await expect(ask.or(page.locator('.atlas-world-home')).first()).toBeVisible();
  if (await ask.isVisible()) {
    await ask.locator('input[name="where"][value="browser"]').check();
    await ask.locator('[data-action="go"]').click();
  }
  await expect(page).toHaveURL(/#\/w\/[^/]+$/);
  await expect.poll(async () => Object.keys(await files(page)).length).toBe(elements);
  await page.evaluate(() => { window.location.hash = `${window.location.hash}/import`; });
  await expect(page.locator('[data-role="paste"]')).toBeVisible();
  // What was said of the new world lies over a phone's page and goes by itself, but not while the mouse rests on it.
  await page.mouse.move(2, 2);
  await expect(page.locator('.ow-toast')).toHaveCount(0, { timeout: 20_000 });
}
const counts = (page: Page) => page.locator('.atlas-import-preview');
const WRONG = 'Thea and Osric: background';
const pair = (page: Page, head: string) => page.locator('[data-pair]', { has: page.locator('.atlas-import-pair-head', { hasText: head }) });

/** What the files hold after the press: every new text, but the one that was wrong. */
async function holds(page: Page): Promise<void> {
  await expect(page.locator('.ow-toast', { hasText: '1 created, 14 added to, 1 unchanged, 23 new texts taken, 1 text left as yours' })).toBeVisible({ timeout: 60_000 }); // a browser's folder writes slowly on a busy machine
  const after = await files(page);
  for (const row of TEXTS) expect(said(after, row), `${row[1]}: ${row[2]}`).toBe(row[1] === 'Thea and Osric' ? row[3] : row[4]);
  expect(after['character|Thea Marsh'].background).toBe('Took over the ferry from her aunt.');
  expect(after['event|The evening the old pump stopped'].characters).toHaveLength(3);
}

for (const size of [{ name: 'desk', width: 1366, height: 650 }, { name: 'phone', width: 390, height: 664 }]) {
  for (const tag of ['', ' @firefox']) {
    test(`an evening brought back: all the new ones but the wrong one, ${size.name}${tag}`, async ({ page, browserName }) => {
      const frame = (name: string) => shot(page, `${name}-${size.name}-${browserName}`);
      await page.setViewportSize({ width: size.width, height: size.height });
      await theWorld(page);
      const before = await files(page);
      await page.fill('[data-role="paste"]', JSON.stringify(AFTER));
      await page.click('[data-action="load"]');
      await expect(page.locator('input[name="imp-conflict"][value="add"]')).toBeChecked();
      await expect(counts(page)).toContainText('24 texts left as yours');
      await frame('1-closed');

      await page.click('[data-action="left"]');
      await expect(page.locator('[data-pair]')).toHaveCount(24);
      await expect(page.locator('[data-pair] input:checked')).toHaveCount(0);
      // The words that differ, by more than colour.
      const mark = pair(page, 'Bessa Crake: description').locator('mark').first();
      await expect(mark).toBeVisible();
      expect(await mark.evaluate(m => getComputedStyle(m).textDecorationLine)).toContain('underline');
      await page.locator('[data-action="left"]').evaluate(e => e.scrollIntoView({ block: 'start' }));
      await frame('2-open');
      // Nothing on the page runs out of it sideways.
      expect(await page.locator('#imp-left').evaluate(l => [...l.querySelectorAll('*')].filter(e => e.getBoundingClientRect().right > window.innerWidth + 1).length)).toBe(0);
      // The long one is cut, and a press brings it whole.
      const long = pair(page, 'Lindmoor: description');
      await long.scrollIntoViewIfNeeded();
      await expect(long.locator('[data-action="pair-whole"]')).toBeVisible();
      await expect(pair(page, 'The landing: description').locator('[data-action="pair-whole"]')).toBeHidden();
      await frame('3-long');
      await long.locator('[data-action="pair-whole"]').click();
      await expect(long.locator('[data-side="theirs"]')).toContainText('A village of forty houses');
      await expect(long.locator('[data-side="theirs"]')).toContainText('arrange itself anew.');

      await page.click('[data-action="take-all"]');
      await expect(counts(page)).toContainText('24 new texts taken');
      await pair(page, WRONG).locator('input').click();
      await expect(counts(page)).toContainText('23 new texts taken');
      await expect(counts(page)).toContainText('1 text left as yours');
      await pair(page, WRONG).scrollIntoViewIfNeeded();
      await frame('4-one-kept');
      const press = page.locator('[data-action="import"]');
      await expect(press).toHaveText('Merge into Lindmoor and take 23 new texts');
      await press.scrollIntoViewIfNeeded();
      await frame('5-press');
      expect(await files(page)).toEqual(before); // nothing is written before Import
      await press.click();
      await holds(page);
      await frame('6-after');
    });
  }
}

/** A long text with a piece added, a chapter past what is compared, and halves of what goes together. */
const VILLAGE = TEXTS.find(t => t[1] === 'Lindmoor')![3];
const ADDED = 'Since Friday the new pump keeps the lower houses dry, and the village lay awake for a night because it missed the old sound. On Saturday the two sisters set one long table on the landing, and whoever had not spoken to the other for eleven years was made to pass the bread.';
const CHAPTER = Array.from({ length: 420 }, (_, k) => `On day ${k + 1} the ferry crossed the lake and came back empty.`).join(' ');
const LONG = {
  World: { name: 'Lindmoor' }, Location: [{ name: 'Lindmoor', description: VILLAGE }], Narrative: [{ name: 'What the lake keeps', story: CHAPTER }],
  Event: [{ name: 'The long winter', start_date: 1400, end_date: 1450 }, { name: 'The feud', start_date: 1400, end_date: 1450 }], Character: [{ name: 'Dov Lantry', supertype: 'Merchant', subtype: 'Spice trader' }],
};
const LONGER = {
  Location: [{ name: 'Lindmoor', description: `${VILLAGE} ${ADDED}` }], Narrative: [{ name: 'What the lake keeps', story: `${CHAPTER} Then somebody stood on the landing.` }],
  Event: [{ name: 'The long winter', start_date: 1420 }, { name: 'The feud', start_date: 1500 }], Character: [{ name: 'Dov Lantry', supertype: 'Knight' }],
};
/** The words stand inside what the cut leaves on the screen. */
const drawn = (page: Page, head: string, words: string): Promise<boolean> => pair(page, head).locator('[data-side="theirs"]').evaluate((box, w) => {
  const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const at = n.textContent!.indexOf(w);
    if (at < 0) continue;
    const range = document.createRange();
    range.setStart(n, at); range.setEnd(n, at + w.length);
    return range.getBoundingClientRect().bottom <= box.getBoundingClientRect().bottom + 2;
  }
  return false;
}, words);

for (const size of [{ name: 'desk', width: 1366, height: 650 }, { name: 'phone', width: 390, height: 664 }]) {
  for (const tag of ['', ' @firefox']) {
    test(`a long text begins near what is new, and half a statement says what stays, ${size.name}${tag}`, async ({ page, browserName }) => {
      const frame = (name: string) => shot(page, `${name}-${size.name}-${browserName}`);
      await page.setViewportSize({ width: size.width, height: size.height });
      await theWorld(page, LONG, 5);
      await page.fill('[data-role="paste"]', JSON.stringify(LONGER));
      await page.click('[data-action="load"]');
      await page.click('[data-action="left"]');
      await expect(page.locator('[data-pair]')).toHaveCount(4);
      await page.locator('[data-action="left"]').evaluate(e => e.scrollIntoView({ block: 'start' }));
      await expect(page.locator('[data-role="pair-stays"]')).toHaveText(['End date 1450 stays.', 'Subtype Spice trader stays.']);
      await expect(page.locator('[data-role="left-plain"]')).toHaveText('The feud: start date (the start would come after the end)');
      await frame('7-half');
      expect(await drawn(page, 'Lindmoor: description', 'Since Friday the new')).toBe(true);
      await pair(page, 'Lindmoor: description').evaluate(e => e.scrollIntoView({ block: 'start' }));
      await frame('8-added');
      const chapter = pair(page, 'What the lake keeps: story');
      expect(await drawn(page, 'What the lake keeps: story', 'Then somebody stood')).toBe(true);
      await chapter.locator('[data-action="pair-whole"]').click();
      await expect(chapter.locator('[data-side="theirs"]')).toContainText('characters are the same) …');
      expect(await drawn(page, 'What the lake keeps: story', 'Then somebody stood')).toBe(true);
      await chapter.evaluate(e => e.scrollIntoView({ block: 'start' }));
      await frame('9-chapter-whole');
    });
  }
}

for (const tag of ['', ' @firefox']) {
  test(`the same with the keyboard alone${tag}`, async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 650 });
    await theWorld(page);
    const focused = (sel: string) => page.evaluate(s => !!document.activeElement?.matches(s), sel);
    const tabTo = async (sel: string, most = 80): Promise<void> => {
      for (let i = 0; i < most; i++) { if (await focused(sel)) return; await page.keyboard.press('Tab'); }
      throw new Error(`the keyboard never reached ${sel}`);
    };
    await page.locator('[data-role="paste"]').focus();
    await page.evaluate(text => { const box = document.activeElement as HTMLTextAreaElement; box.value = text; box.dispatchEvent(new Event('input', { bubbles: true })); }, JSON.stringify(AFTER));
    await tabTo('[data-action="load"]');
    await page.keyboard.press('Enter');
    await expect(counts(page)).toContainText('24 texts left as yours');
    await tabTo('[data-action="left"]');
    await page.keyboard.press('Enter');
    expect(await focused('[data-action="left"]')).toBe(true);
    await tabTo('[data-action="take-all"]', 3);
    await page.keyboard.press('Enter');
    await expect(counts(page)).toContainText('24 new texts taken');
    expect(await focused('[data-action="take-all"]')).toBe(true);
    await tabTo('[data-pair*="relation"] input');
    // The box is said with whose text it is.
    await expect(page.getByRole('checkbox', { name: `Take the new one ${WRONG}` })).toBeFocused();
    await page.keyboard.press('Space');
    await expect(counts(page)).toContainText('23 new texts taken');
    expect(await focused('[data-pair*="relation"] input')).toBe(true);
    await tabTo('[data-action="import"]');
    await page.keyboard.press('Enter');
    await holds(page);
  });
}

/** A chat that went on with the world is asked what is new: two presses, each with the page's real clipboard. */
for (const size of [{ name: 'desk', width: 1366, height: 650 }, { name: 'phone', width: 390, height: 664 }]) {
  for (const tag of ['', ' @firefox']) {
    test(`the question for a chat that has gone on, ${size.name}${tag}`, async ({ page, context, browserName }) => {
      const reads = browserName === 'chromium'; // the one engine whose clipboard a test may read back
      if (reads) await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      await page.setViewportSize({ width: size.width, height: size.height });
      await page.goto('/#/import');
      await expect(page.locator('[data-role="paste"]')).toBeVisible();
      await expect(page.locator('[data-role="ask"]')).toBeHidden(); // no world open: nobody to ask about
      await theWorld(page);
      const ask = page.locator('[data-role="ask"]');
      await expect(ask).toContainText('Has a chat gone on with Lindmoor since you saved it?');
      await ask.scrollIntoViewIfNeeded();
      await shot(page, `10-ask-${size.name}-${browserName}`);
      expect(await ask.evaluate(l => [l, ...l.querySelectorAll('*')].filter(e => e.getBoundingClientRect().right > window.innerWidth + 1).length)).toBe(0);
      const copied = page.locator('.ow-toast', { hasText: 'Question copied. Paste it into the chat' });

      await ask.locator('[data-action="ask-names-alone"]').click();
      await expect(copied).toHaveCount(1);
      if (reads) {
        const short = await page.evaluate(() => navigator.clipboard.readText());
        expect(short).toContain('Character: "Thea Marsh"');
        expect(short).not.toContain('A ferrywoman of forty');
      }
      await page.mouse.move(2, 2);
      await expect(page.locator('.ow-toast')).toHaveCount(0, { timeout: 20_000 });

      await ask.locator('[data-action="ask-whats-new"]').click();
      await expect(copied).toHaveCount(1);
      if (!reads) return;
      const whole = (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n'); // Windows' own line ends
      const copy = JSON.parse(whole.slice(whole.indexOf('My world as it stands:\n') + 'My world as it stands:\n'.length));
      const osric = copy.elements.character.find((c: any) => c.name === 'Osric Pell');
      expect(osric.description).toBe('He mends the nets at night and tells nobody.');

      // The chat's answer, by the id it was given: he is here once after it, with the new text.
      const before = Object.keys(await files(page));
      await page.fill('[data-role="paste"]', JSON.stringify({
        Character: [{ id: osric.id, name: 'Osric Pell', description: 'He mends the nets by day now.' }],
        Event: [{ name: 'The open landing', characters: ['Osric Pell', 'Thea Marsh'] }],
      }));
      await page.click('[data-action="load"]');
      await page.click('[data-action="left"]');
      await pair(page, 'Osric Pell: description').locator('input').click();
      await page.click('[data-action="import"]');
      await expect.poll(async () => (await files(page))['character|Osric Pell'].description).toBe('He mends the nets by day now.');
      const after = await files(page);
      expect(Object.keys(after).filter(k => !before.includes(k))).toEqual(['event|The open landing']);
      expect(after['event|The open landing'].characters).toHaveLength(2);
    });
  }
}
