/*
 * W5 and W12 against the stand-in: each state of SENTENCES.md this job builds (all but 7, 8, 11
 * and 18), and each sentence the spec quotes, reached from the facts the service would send, read
 * letter for letter from the page. Where SENTENCES.md and the spec differ, the spec's form is read
 * (§0's six rows). Values are the stand-in's facts, never the mock's.
 */
import { test, expect, type Page } from 'playwright/test';
import { open, text, event, line, setState, fixed, calls } from './lib';
import { RUN, WID, FOLDER, state, world, att, read, ans, conn, change, problem, q, at, resetN } from './fx';

async function has(page: Page, sentences: string[], sel = 'body') {
  await expect.poll(async () => {
    const t = await text(page, sel);
    return sentences.filter((s) => !t.includes(s));
  }, { message: 'sentences missing from the page' }).toEqual([]);
}
async function hasNot(page: Page, sentences: string[], sel = 'body') {
  const t = await text(page, sel);
  expect(sentences.filter((s) => t.includes(s))).toEqual([]);
}

test.beforeEach(() => resetN());

const CC = 'Claude Code';
const ALWAYS = [{ name: 'claude-code', world: WID }];

function idle() {
  const lines = [
    conn('a1', CC, 'connected', at(13, 53)),
    read('a1', CC, 'get_me', {}, at(13, 54), ans(at(13, 54))),
    read('a1', CC, 'list_worlds', {}, at(13, 55), ans(at(13, 55)), { world: null }),
    read('a1', CC, 'list_element_types', {}, at(13, 56), ans(at(13, 56)), { world: null }),
    read('a1', CC, 'search_elements', { query: 'mill' }, at(13, 57), ans(at(13, 57), 3, ['Puddleby Mill', 'The mill race', 'Old Moss'])),
    read('a1', CC, 'get_element', { id: 'c1', type: 'character' }, at(13, 58), ans(at(13, 58), 1, ['Bramble Thorne'])),
    read('a1', CC, 'list_elements', { type: 'character' }, at(14, 2), ans(at(14, 2), 24, ['Bramble Thorne', 'Old Moss', 'Pip Tallow', 'Hetty Ferrule', 'Dabble', 'Nim Odd', 'Granny Sorrel', 'Tobias Puddle', 'Wick Ashby', 'Mother Goose', 'Fen Larkin'])),
  ];
  return { lines, a: att('a1', CC, { last_read: lines[6] }) };
}

test('s1: no world open', async ({ page }) => {
  await open(page, state({ open: null }));
  await has(page, ['No world open', 'No world is open. Once one is, these can attach to it, and every request they make shows here.', 'Service', 'Running', 'this computer only', 'Stop',
    'Attached', 'Connect an AI', 'Your AI', 'Claude Code, Codex or Claude Desktop connects through the local service, on this computer only, and may read the world. The first time, you are asked.',
    'An Obsidian vault and a game engine project come later.', 'Service running · this computer only']);
  await hasNot(page, ['Sign in', 'Switch world']);
  expect(await page.title()).toBe('OnlyWorlds');
});

test('s2: a world open, nothing attached, changes today', async ({ page }) => {
  const lines = [change('Puddleby Mill', 'location', 'changed', at(12, 41))];
  await open(page, state(), lines);
  await has(page, ['Nothing is attached to Moppetopia. These can attach, and every request they make will show here, newest first, with each file in the folder that changes.',
    'Connect Claude Code', 'Connect Codex', 'Connect Claude Desktop', 'Copy the setup', 'For any other AI: a few lines for its MCP settings', 'Changes today', 'Puddleby Mill changed',
    'No AI is allowed always: each is asked when it first connects.', 'Moppetopia 214 elements', 'Folder', FOLDER,
    'Your AI will list this as onlyworlds-local. If it already lists onlyworlds, keep both: that one reaches worlds kept at onlyworlds.com, this one reaches worlds in folders on this computer.']);
  expect(await page.title()).toBe('Moppetopia · OnlyWorlds');
});

test('s2: what happened today stands above what could be connected, and a new file is one line', async ({ page }) => {
  const day = 'The Day Olympiodoros Fell';
  const lines = [
    change('Puddleby Mill', 'location', 'changed', at(12, 41)),
    // a new file: read with the whole folder, then once more when it has settled
    change('A new Event', 'event', 'new', at(12, 50, 0), 'event/day.json'), change(day, 'event', 'changed', at(12, 50, 1), 'event/day.json'),
    // and one that somebody did change, a while after it came
    change('Ada Vane', 'character', 'new', at(12, 51, 0)), change('Ada Vane', 'character', 'changed', at(12, 52, 0)),
  ];
  await open(page, state(), lines);
  await has(page, ['Changes today', `${day} added`, 'Ada Vane added', 'Ada Vane changed', 'Puddleby Mill changed']);
  await hasNot(page, [`${day} changed`, 'A new Event']);
  const top = (text: string) => page.getByText(text, { exact: true }).first().evaluate((e) => e.getBoundingClientRect().top);
  expect(await top('Changes today')).toBeLessThan(await top('Your AI'));
  expect(await page.locator('[data-a="line"]').count()).toBe(4);
});

test('s3: one AI attached, idle, its lines opened', async ({ page }) => {
  const { lines, a } = idle();
  lines.push(change('The Lower Moppet', 'map', 'new', at(17, 5, 1)));
  await open(page, state({ attachments: [a], always: ALWAYS }), lines);
  await has(page, ['Attached · last read 14:02 · listed characters', 'Read', 'Write later', 'What touched this world', 'All', 'Reads', 'Changes', 'Problems', 'Today',
    'Claude Code listed characters', 'Claude Code read Bramble Thorne', 'Claude Code searched for “mill”', 'Claude Code asked about this world', 'Claude Code listed the worlds',
    'Claude Code read the element types', 'Claude Code connected', 'The Lower Moppet added', 'Allowed always:', 'Reset', 'Claude Code Attached']);
  // the list's line opened: Tool, World, Answered, Names (at most ten, then and <n> more)
  await page.locator('[data-a="line"]', { hasText: 'listed characters' }).click();
  await has(page, ['Tool:', 'list_elements', 'World:', 'Moppetopia', 'Answered:', '14:02 · 24 characters', 'Names:', 'Bramble Thorne, Old Moss, Pip Tallow', 'and 14 more']);
  await expect(page.locator('.day', { hasText: 'Yesterday' })).toHaveCount(1);
});

test('s4: a row opened, a row that went', async ({ page }) => {
  const { lines, a } = idle();
  const codex = att('a2', 'Codex', { allowed: 'once', version: '0.48', since: at(11, 18) });
  await open(page, state({ attachments: [a, codex], always: ALWAYS }), lines);
  await page.waitForTimeout(200);
  // Codex disconnects itself
  const d = conn('a2', 'Codex', 'disconnected', at(11, 24), 'itself');
  await line(page, d);
  await event(page, { kind: 'attachment', gone: 'a2' });
  await page.locator('[data-row="a1"] .arow').click();
  await has(page, ['May do', 'Can read this world. Cannot change it.', 'Reaches by', 'The local service', 'Asked first', 'Allowed always', 'It named itself “claude-code 2.1.4” when it connected; a name proves nothing.',
    'Show what it did', 'Disconnected · 11:24', 'Codex disconnected', 'Codex Disconnected']);
  // a1 is allowed always: Ask again would change nothing, so it is not offered
  await hasNot(page, ['Ask again', 'Its next read asks you first.'], '[data-row="a1"]');
  expect(await page.locator('[data-a="disconnect"][data-v="a1"]').count()).toBe(0);
  await page.locator('[data-a="line"]', { hasText: 'Codex disconnected' }).click();
  await has(page, ['By:', 'Codex itself']);
  await page.locator('[data-a="who"][data-v="a1"]').click();
  await has(page, ['What Claude Code did', 'Show all']);
  await hasNot(page, ['Codex disconnected'], '.rec');
});

test('s5, s28: reading now, calls not answered yet', async ({ page }) => {
  const { lines, a } = idle();
  const codex = att('a2', 'Codex', { allowed: 'once', reading: true, since: at(14, 31) });
  const live = [
    read('a1', CC, 'list_elements', { type: 'location' }, at(14, 32), null),
    read('a1', CC, 'get_element', { id: 'Old Moss' }, at(14, 32), null),
    read('a1', CC, 'search_elements', { query: 'ferry' }, at(14, 31), null),
    read('a2', 'Codex', 'get_me', {}, at(14, 32), null),
    read('a2', 'Codex', 'list_worlds', {}, at(14, 32), null, { world: null }),
    read('a2', 'Codex', 'get_element_schema', { type: 'character' }, at(14, 32), null, { world: null }),
    read('a2', 'Codex', null, null, at(14, 32), null, { uri: 'onlyworlds://world' }),
  ];
  const reading = { ...a, worlds: [{ ...a.worlds[0], reading: true }] };
  await open(page, state({ attachments: [reading, codex], always: ALWAYS }), [...lines, ...live]);
  await has(page, ['Reading now · searching for “ferry”', 'Claude Code is listing locations', 'Claude Code is reading Old Moss', 'Claude Code is searching for “ferry”', 'Codex is asking about this world',
    'Codex is listing the worlds', 'Codex is reading the element types', "Codex is reading the world's details", 'Claude Code Reading now']);
  await page.locator('[data-a="line"]', { hasText: 'is listing locations' }).click();
  await has(page, ['Answered:', 'not yet: the answer comes whole', 'Asked:', '14:32']);
});

test('W5: a read in flight shows Reading now until its answer, then the last read', async ({ page }) => {
  const { lines, a } = idle();
  await open(page, state({ attachments: [a], always: ALWAYS }), lines);
  const l = read('a1', CC, 'list_elements', { type: 'location' }, at(14, 32), null);
  await line(page, l);
  await event(page, { kind: 'attachment', attachment: { ...a, worlds: [{ ...a.worlds[0], reading: true }] } });
  await has(page, ['Reading now · listing locations']);
  const done = { ...l, answered: ans(at(14, 33), 18, ['Puddleby Mill']) };
  await line(page, done);
  await event(page, { kind: 'attachment', attachment: { ...a, worlds: [{ ...a.worlds[0], reading: false, last_read: done }] } });
  await has(page, ['Attached · last read 14:33 · listed locations']);
  await hasNot(page, ['Reading now']);
});

test('s6, s40, s41: the questions, for this world and another', async ({ page }) => {
  const other = world({ id: 'w-old', name: 'Moppetopia', folder: 'D:\\Writing\\Moppetopia old' });
  await open(page, state({ worlds: [world(), other], questions: [q('q1', CC, { name: 'Claude Code', version: '2.1.4' }), q('q2', null), q('q3', 'Codex', { name: 'Codex', version: '0.48', world: 'w-old' })] }));
  await has(page, ['Claude Code wants to read Moppetopia. Nothing has been read yet.', 'Allow', 'Allow always for Claude Code', 'Not now',
    'It named itself “Claude Code 2.1.4” when it connected; a name proves nothing. This question is a courtesy: the token locks the door, and any program can give itself a name.',
    'An unnamed program wants to read Moppetopia. Nothing has been read yet.', 'Codex wants to read Moppetopia. Nothing has been read yet.', 'D:\\Writing\\Moppetopia old']);
  // the unnamed program: Allow and Not now, and the note without its first sentence
  const anon = page.locator('[data-q="q2"]');
  await expect(anon.locator('button')).toHaveText(['Allow', 'Not now']);
  await expect(anon.locator('.note')).toHaveText('This question is a courtesy: the token locks the door, and any program can give itself a name.');
});

test('s6: a row that wants to read, its strip word, its record line', async ({ page }) => {
  const a = att('a1', CC, { allowed: 'asking', since: at(14, 32) });
  const lines = [conn('a1', CC, 'connected', at(14, 32)), conn('a1', CC, 'asked', at(14, 32), null, WID)];
  await open(page, state({ attachments: [a], questions: [q('q1', CC)] }), lines);
  await has(page, ['Wants to read Moppetopia', 'Claude Code wants to read Moppetopia', 'Claude Code Asks to connect']);
});

test('s9, s30: problems, the six reasons, a world and the service', async ({ page }) => {
  const { lines, a } = idle();
  lines.push(problem('not_json', 'character/Old Moss.json', at(14, 31)));
  await open(page, state({ attachments: [a], always: ALWAYS }), lines);
  await has(page, ['The service could not read character/Old Moss.json: it is not valid JSON', 'the other 214 elements read as before', 'Read it again', 'Show the file', '1 problem',
    '1 problem: character/Old Moss.json']);
  for (const [i, [r, p]] of ([['no_id', 'character/Nettle.json'], ['duplicate', 'character/Old Moss (2).json'], ['too_deep', 'a.json'], ['number_out_of_range', 'b.json'], ['extension', 'c.JSON']] as const).entries()) {
    await line(page, { ...problem(r, p, at(14, 32 + i)) });
  }
  await line(page, problem('world_unreadable', null, at(14, 40)));
  await line(page, problem('world_unreadable', null, at(14, 41), { misnamed: { found: 'World.json', wanted: 'world.json' } }));
  await line(page, problem('world_unreadable', null, at(14, 42), { worldFault: 'too_deep' }));
  await line(page, problem('same_world_held', null, at(14, 43)));
  await line(page, problem('node_failed', null, at(14, 44)));
  await line(page, problem('not_json', null, at(14, 45)));
  await has(page, ['The service could not read character/Nettle.json: it has no id', 'The service could not read character/Old Moss (2).json: another file already holds its id',
    'The service could not read a.json: its text is nested more than 200 levels deep', 'The service could not read b.json: it holds a number too large or too small to read',
    'The service could not read c.JSON: its name should end in .json, in small letters', "This world's world.json cannot be read.",
    "This world's folder holds World.json where it needs world.json. Rename World.json to world.json, then read the world again.",
    "This world's world.json cannot be read: its text is nested more than 200 levels deep.", 'Another folder open here has the same world id.',
    'The service keeps stopping while it reads this world.', 'The service could not read Moppetopia: it is not valid JSON', '12 problems', 'Problems 12']);
  // the service's own problem has no press
  await expect(page.locator('.re.stand', { hasText: 'keeps stopping' }).locator('button')).toHaveCount(0);
});

test('W5: a mended file takes its problem away', async ({ page }) => {
  const { lines, a } = idle();
  const p = problem('not_json', 'character/Old Moss.json', at(14, 31));
  lines.push(p);
  await open(page, state({ attachments: [a], always: ALWAYS }), lines);
  await has(page, ['1 problem: character/Old Moss.json']);
  await line(page, { ...p, cleared_at: at(14, 35) });
  await expect(page.locator('.re.stand')).toHaveCount(0);
  await hasNot(page, ['1 problem']);
  await has(page, ['Problems 0']);
});

test('s10, s38, s39: the service stopped, three cut off; a window opened after the stop', async ({ page }) => {
  const { lines, a } = idle();
  const b = att('a2', 'Codex', { since: at(14, 0), allowed: 'once' });
  const c = att('a3', 'Claude Desktop', { since: at(14, 1), allowed: 'once' });
  await open(page, state({ attachments: [a, b, c], always: ALWAYS }), lines);
  await page.click('[data-a="stop"]');
  await has(page, ['Stop the service? Claude Code, Codex and Claude Desktop will lose their OnlyWorlds tools until you start it again. Your folder stays as it is.', 'Stop the service', 'Cancel']);
  await page.click('[data-a="stopno"]');
  // the service's Stop, as it sends it
  for (const [id, n] of [['a1', CC], ['a2', 'Codex'], ['a3', 'Claude Desktop']]) {
    await line(page, conn(id, n, 'disconnected', at(14, 32), 'service'));
    await event(page, { kind: 'attachment', gone: id });
  }
  await event(page, { kind: 'world', world: world({ state: 'stopped', elements: null, snapshot_at: null }) });
  await event(page, { kind: 'service', state: 'stopped' });
  await has(page, ['Stopped', 'Start', 'Stopped. No AI reaches this world through OnlyWorlds now. Your folder is unchanged.',
    'Claude Code, Codex and Claude Desktop are cut off from their OnlyWorlds tools. It stays stopped until you press Start.', 'Cut off', 'Service stopped', 'Claude Code Cut off']);
  await expect(page.locator('.ar .aw', { hasText: 'Cut off' })).toHaveCount(3);
  await page.locator('[data-a="line"]', { hasText: 'Codex disconnected' }).first().click();
  await has(page, ['By:', 'the service stopped']);
  // one cut off
  await page.reload();
});

test('s10: one cut off; s39: opened after the stop', async ({ page }) => {
  const { lines, a } = idle();
  await open(page, state({ attachments: [a], always: ALWAYS }), lines);
  await line(page, conn('a1', CC, 'disconnected', at(14, 32), 'service'));
  await event(page, { kind: 'attachment', gone: 'a1' });
  await event(page, { kind: 'service', state: 'stopped' });
  await has(page, ['Claude Code is cut off from its OnlyWorlds tools. It stays stopped until you press Start.']);
  const page2 = await page.context().newPage();
  await open(page2, state({ look: 'stopped', worlds: [world({ state: 'stopped', elements: null })], always: ALWAYS }), lines);
  await has(page2, ['Stopped. No AI reaches this world through OnlyWorlds now. Your folder is unchanged.', 'No AI can attach. It stays stopped until you press Start.']);
});

test('stopped with no door, not running, starting, could not be started', async ({ page }) => {
  await open(page, state({ look: 'stopped', door: false }));
  await has(page, ['Stopped. No AI reaches this world through OnlyWorlds now. Your folder is unchanged.', 'No AI can attach. It stays stopped until you press Start.', 'Attached', 'Connect an AI']);
  await setState(page, state({ look: 'not_running', door: false }));
  await has(page, ['Not running', 'The service is not running. No AI reaches this world through OnlyWorlds now. Your folder is unchanged.', 'Service not running', 'Connect an AI']);
  await setState(page, state({ look: 'starting', door: false }));
  await has(page, ['Starting', 'Service starting']);
  await expect(page.locator('[data-a="start"]')).toHaveAttribute('aria-busy', 'true');
  for (const [code, said] of [
    ['not_running', 'It did not start within 10 seconds. Press Start to try again.'],
    ['not_ours', "Another program already holds the service's place on this computer, so it cannot start. Close any other copy of OnlyWorlds, then press Start."],
    ['elevated', 'OnlyWorlds was started as an administrator, so the service did not start. Close OnlyWorlds and open it again as yourself.'],
    ['system', 'The system cannot find the file specified.'],
  ]) {
    await setState(page, state({ look: code === 'system' ? 'missing' : 'failed', door: false, reason: { code, text: code === 'system' ? 'The system cannot find the file specified.' : null } }));
    await has(page, ['Not running', 'The service could not be started, so no AI can read this world. Atlas works as usual.', said, 'Service not running']);
  }
});

test('s4: an attached row asked first offers Ask again', async ({ page }) => {
  const a = att('a1', CC, { allowed: 'once', since: at(14, 31) });
  await open(page, state({ attachments: [a] }), [conn('a1', CC, 'connected', at(14, 31))]);
  await page.locator('[data-row="a1"] .arow').click();
  await has(page, ['Ask again', 'Its next read asks you first.'], '[data-row="a1"]');
  await hasNot(page, ['Disconnect', 'It may connect again.'], '[data-row="a1"]');
  expect(await page.locator('[data-a="disconnect"][data-v="a1"]').getAttribute('aria-label')).toBe('Ask again for Claude Code');
});

test('s21: a row told not now', async ({ page }) => {
  const a = att('a1', CC, { allowed: 'not_now', since: at(14, 31) });
  const lines = [conn('a1', CC, 'connected', at(14, 31)), conn('a1', CC, 'asked', at(14, 31), null, WID), conn('a1', CC, 'not_now', at(14, 32), 'person', WID)];
  await open(page, state({ attachments: [a] }), lines);
  await has(page, ['Not now · asked again when it reconnects', 'Claude Code was told not now', 'Claude Code Not now']);
  await page.locator('[data-row="a1"] .arow').click();
  await hasNot(page, ['May do'], '[data-row="a1"]');
});

test('s22: changes, a file removed, groups of several', async ({ page }) => {
  const { lines, a } = idle();
  lines.push(change('Nim Odd', 'character', 'removed', at(14, 18, 0, 0)), change('Fen Larkin', 'character', 'removed', at(14, 18, 0, 1)));
  lines.push(change('Brine Lane', 'location', 'new', at(14, 20, 0, 0)), change('Rook Hill', 'location', 'new', at(14, 20, 0, 1)), change('The Weir', 'location', 'new', at(14, 20, 0, 2)));
  for (let i = 0; i < 6; i++) lines.push(change('C' + i, 'character', 'changed', at(14, 25, 0, i % 2)));
  lines.push(change('Hollin Wood', 'location', 'removed', at(14, 28), 'location/Hollin Wood.json'));
  await open(page, state({ attachments: [a], always: ALWAYS }), lines);
  await has(page, ['Hollin Wood removed', '6 characters changed', '3 locations added', '2 characters removed']);
  await page.locator('[data-a="line"]', { hasText: 'Hollin Wood removed' }).click();
  await has(page, ['File:', 'location/Hollin Wood.json', 'Who:', 'the file does not say']);
  await page.locator('[data-a="filter"][data-v="change"]').click();
  await has(page, ['Changes 4']);
});

test('s23, s24, s34: the world missing, unreadable, reading; the hold not answered yet', async ({ page }) => {
  const { lines, a } = idle();
  await open(page, state({ attachments: [a], always: ALWAYS }), lines);
  await event(page, { kind: 'world', world: world({ state: 'missing', elements: null }) });
  await has(page, ["This world's folder is not there right now. It comes back here when the folder does."]);
  await event(page, { kind: 'world', world: world({ state: 'unreadable', elements: null }) });
  await has(page, ['This folder cannot be read as a world right now, so no AI can read it.']);
  await event(page, { kind: 'world', world: world({ state: 'reading' }) });
  await has(page, ["OnlyWorlds is reading this world's folder."]);
  await setState(page, state({ attachments: [a], always: ALWAYS, open: { entry: 'e1', name: 'Moppetopia', kind: 'folder', folder: FOLDER, world: null, hold_error: null } }));
  await has(page, ["OnlyWorlds is reading this world's folder."]);
});

test('s25, s31, s32, s33: a world kept in the app, the hold refused, tried again', async ({ page }) => {
  await open(page, state({ open: { entry: 'e2', name: 'Harrow Fen', kind: 'browser', folder: null, world: null, hold_error: null } }));
  await has(page, ['This world is kept inside the app, not in a folder, so no AI can read it here.', 'Attached 0', 'Connect an AI', 'Harrow Fen']);
  await hasNot(page, ['Folder', 'What touched this world', 'elements']);
  expect(await page.title()).toBe('Harrow Fen · OnlyWorlds');
  for (const [code, said] of [['not_a_world', 'OnlyWorlds finds no world in this folder, so no AI can read it.'], ['same_world_held', 'Another folder open here has the same world id, so no AI can read this one.'], ['write_failed', 'No AI can read this folder yet. OnlyWorlds will try again.'], ['unreadable', 'No AI can read this folder yet. OnlyWorlds will try again.']]) {
    await setState(page, state({ open: { entry: 'e3', name: 'Somewhere', kind: 'folder', folder: 'C:\\Somewhere', world: null, hold_error: code } }));
    await has(page, [said, 'Attached 0', 'Somewhere']);
    await hasNot(page, ['What touched this world', 'elements']);
  }
  // an address with no registry entry: no name, the no-folder look, the strip's right part empty
  await setState(page, state({ open: { entry: 'e9', name: null, kind: 'browser', folder: null, world: null, hold_error: null } }));
  await has(page, ['This world is kept inside the app, not in a folder, so no AI can read it here.']);
  expect(await page.title()).toBe('OnlyWorlds');
  expect((await text(page, '#strip .seg2.r')).trim()).toBe('');
});

test('s27: new lines while reading down', async ({ page }) => {
  const { lines, a } = idle();
  for (let i = 0; i < 80; i++) lines.push(change('E' + i, i % 2 ? 'location' : 'character', 'changed', at(10, i % 60, 0, 0)));
  await open(page, state({ attachments: [a], always: ALWAYS }), lines);
  await page.locator('#pscroll').evaluate((el) => { el.scrollTop = 900; el.dispatchEvent(new Event('scroll')); });
  await page.waitForTimeout(100);
  for (let i = 0; i < 3; i++) await line(page, read('a1', CC, 'get_element', { id: 'x' + i }, at(14, 40 + i), ans(at(14, 40 + i), 1, ['X' + i])));
  await has(page, ['3 new']);
  await page.click('[data-a="totop"]');
  await hasNot(page, ['3 new']);
});

test('s29: a refused call, disconnects, the world details', async ({ page }) => {
  const { lines, a } = idle();
  lines.push(read('a1', CC, 'get_element', { id: 'm1' }, at(14, 20), ans(at(14, 20), null, [], { refused: true, text: 'Old Moss could not be read: its file is not valid JSON' })));
  lines.push(read('a1', CC, null, null, at(14, 15), ans(at(14, 15)), { uri: 'onlyworlds://world' }));
  lines.push(conn('a3', 'Claude Desktop', 'disconnected', at(10, 40), 'person'), conn('a1', CC, 'disconnected', at(10, 12), 'service'));
  lines.push(conn('a3', 'Claude Desktop', 'allowed', at(10, 6), 'person', WID), conn('a1', CC, 'allowed_always', at(9, 51), 'person', WID));
  await open(page, state({ attachments: [a], always: ALWAYS }), lines);
  await has(page, ['Claude Code read m1, and was refused', "Claude Code read the world's details", 'Claude Desktop was allowed', 'Claude Code was allowed always']);
  await page.locator('[data-a="line"]', { hasText: 'and was refused' }).click();
  await has(page, ['14:20 · Old Moss could not be read: its file is not valid JSON']);
  await page.locator('[data-a="line"]', { hasText: "the world's details" }).click();
  await has(page, ['Address:', 'onlyworlds://world']);
  await page.locator('[data-a="line"]', { hasText: 'Claude Desktop disconnected' }).click();
  await has(page, ['By: you']);
  // a line of no other detail is not a press
  await expect(page.locator('.re', { hasText: 'Claude Desktop was allowed' }).locator('button')).toHaveCount(0);
});

test('s42: answered forms, older lines unread, a day', async ({ page }) => {
  const lines: unknown[] = [];
  for (let i = 0; i < 230; i++) lines.push(change('Old ' + i, 'pin', 'changed', at(9, 0, 14, i % 60)));
  const ev = ['Saltwick Fair', 'The Long Wet', 'The ferry strike', 'The first hedge', 'The salt riot', 'The drowned bell', 'Lantern night', 'The weir breaks', 'The goose census', 'The mill fire'];
  lines.push(conn('a1', CC, 'connected', at(9, 12, 14)));
  lines.push(read('a1', CC, 'list_elements', { type: 'event' }, at(14, 5), ans(at(14, 5), 1240, ev)));
  lines.push(read('a2', 'Codex', 'search_elements', { query: 'salt' }, at(14, 4), ans(at(14, 4), 27, ev)));
  lines.push(read('a3', 'Claude Desktop', 'get_me', {}, at(14, 6), ans(at(14, 6))));
  lines.push(read('a2', 'Codex', 'search_elements', { query: 'ferry' }, at(14, 8), ans(at(14, 8), 1, ['The ferry stair'])));
  lines.push(read('a1', CC, 'search_elements', { query: 'harbour' }, at(14, 10), ans(at(14, 10), null, [], { refused: true, text: null })));
  lines.push(read('a1', CC, 'get_element', { id: 'e1', type: 'event' }, at(14, 12), ans(at(14, 12), 1, ['Saltwick Fair'])));
  lines.push(read('a1', CC, 'count_elements', {}, at(14, 13), ans(at(14, 13))));
  const big = world({ name: 'Saltwick', elements: 20914 });
  await open(page, state({ worlds: [big] }), lines);
  await has(page, ['Saltwick 20,914 elements', 'Claude Code searched for “harbour”, and was cancelled', 'Claude Code counted the elements']);
  for (const t of ['listed events', 'searched for “salt”', 'asked about this world', '“ferry”', 'and was cancelled', 'read Saltwick Fair', 'counted the elements']) {
    await page.locator('[data-a="line"]', { hasText: t }).first().click();
  }
  await has(page, ['14:05 · 1,240 events', 'and 1,230 more', '14:04 · 27 elements', '14:06', '14:08 · 1 element', '14:10 · Cancelled', '14:12 · 1 event', 'Reads 7+']);
  await expect(page.locator('.day').last()).toHaveText(/^\d{1,2} [A-Z][a-z]{2}$/);
  // one element in the world
  await event(page, { kind: 'world', world: { ...big, elements: 1 } });
  await has(page, ['Saltwick 1 element']);
});

test('s43: long and strange names, +n', async ({ page }) => {
  const LONG = 'Claude Code, working in the Long Wet branch for the hedge wardens of the Lower Moppet, nightly';
  const a1 = att('a1', LONG, { name: LONG, version: '2.1.4' });
  const a2 = att('a2', 'Codex <s>beta</s>', { name: 'Codex <s>beta</s>', version: '0.48', allowed: 'once' });
  const a3 = att('a3', 'Little helper\u200F\u202Eexe.txt', { name: 'Little helper\u200F\u202Eexe.txt', version: '1.0', allowed: 'once' });
  await open(page, state({ attachments: [a1, a2, a3], always: [{ name: LONG, world: WID }] }), [], 900, 700);
  await has(page, ['Claude Code, working in the Long Wet branch for the hedge wardens of the Lower M…', 'Codex <s>beta</s>', 'Little helper\\u200F\\u202Eexe.txt']);
  await page.locator('[data-row="a2"] .arow').click();
  await has(page, ['Asked first', 'Allowed this time; asked again next time']);
  await expect(page.locator('.plusn')).toHaveText(/^\+\d+$/);
  const n = (await page.locator('.plusn').innerText()).slice(1);
  await expect(page.locator('.plusn')).toHaveAttribute('aria-label', `${n} more`);
});

test('the bar and the title follow the open world, the service name over Atlas`s', async ({ page }) => {
  await open(page, state({ worlds: [world({ name: 'Moppetopia (service)' })], open: { entry: 'e1', name: 'Moppetopia', kind: 'folder', folder: FOLDER, world: null, hold_error: null } }));
  await has(page, ['Moppetopia'], '#bar');
  expect(await page.title()).toBe('Moppetopia · OnlyWorlds');
  await setState(page, state({ worlds: [world({ name: 'Moppetopia (service)' })], open: { entry: 'e1', name: 'Moppetopia', kind: 'folder', folder: FOLDER, world: world({ name: 'Moppetopia (service)' }), hold_error: null } }));
  await has(page, ['Moppetopia (service)'], '#bar');
  expect(await page.title()).toBe('Moppetopia (service) · OnlyWorlds');
});

test('Connect: each outcome by what the service answered (§8.6)', async ({ page }) => {
  await open(page, state({ open: null }));
  const C = (client: string, o: Record<string, unknown>) => ({ client, found: true, connected: false, changed: false, by: 'file', where: null, restart: false, copy: null, started: RUN, ...o });
  await fixed(page, 'panel_connect_status', { started: RUN, clients: [C('claude-code', {}), C('codex', {}), C('claude-desktop', {})] });
  await page.click('[data-a="ccopen"]');
  const tries: Array<[string, unknown, string[]]> = [
    ['claude-code', C('claude-code', { connected: true, changed: true }), ['Connected. Start Claude Code again to see OnlyWorlds.']],
    ['codex', C('codex', { connected: true }), ['Already connected.']],
    ['claude-desktop', C('claude-desktop', { changed: true, where: ['C:\\a\\claude_desktop_config.json', 'C:\\b\\claude_desktop_config.json'] }), ["One of Claude Desktop's two settings files changed and the other did not. Check that both list onlyworlds-local before you start Claude Desktop.", 'C:\\a\\claude_desktop_config.json', 'C:\\b\\claude_desktop_config.json']],
    ['codex', C('codex', {}), ["Codex's settings did not change. Look at them before you start Codex."]],
    ['codex', C('codex', { found: false, copy: 'codex mcp add onlyworlds-local -- C:\\x\\onlyworlds-service.exe mcp' }), ['Codex was not found on this computer. To connect it yourself, run this:', 'codex mcp add onlyworlds-local', 'Copy']],
    ['claude-desktop', C('claude-desktop', { found: false, copy: 'x' }), ['Claude Desktop was not found on this computer. Copy the setup and add it yourself.']],
    ['codex', { __error: { code: 'settings_unreadable', where: 'C:\\h\\.codex\\config.toml' } }, ["Codex's settings file could not be changed safely, so nothing was changed.", 'C:\\h\\.codex\\config.toml']],
    ['codex', { __error: { code: 'settings_changed', where: null } }, ["Codex's settings file could not be changed safely, so nothing was changed."]],
    ['codex', { __error: { code: 'write_failed', where: 'C:\\h\\.codex\\config.toml' } }, ["OnlyWorlds could not confirm the change to Codex's settings file. Look at it before you start Codex."]],
    ['claude-code', { __error: { code: 'command_timed_out' } }, ['Claude Code did not answer in time, so OnlyWorlds cannot say whether it is connected. Try again.']],
    ['claude-code', { __error: { code: 'command_failed', where: 'claude mcp add' } }, ['Claude Code did not accept the change, so OnlyWorlds cannot say whether it is connected. Copy the setup and add it yourself.']],
    ['codex', { __error: { code: 'bad_request' } }, ["OnlyWorlds cannot write this path into Codex's settings. Copy the setup and add it yourself."]],
  ];
  for (const [client, answer, says] of tries) {
    await fixed(page, 'panel_connect', answer);
    await page.click(`[data-a="ccask"][data-v="${client}"]`);
    const app = client === 'claude-code' ? 'Claude Code' : client === 'codex' ? 'Codex' : 'Claude Desktop';
    await has(page, [`Connect ${app}? OnlyWorlds adds itself to ${app}'s own list of MCP servers, as onlyworlds-local. Nothing else there changes, and you can remove it here.`, 'Connect', 'Cancel']);
    await page.click('[data-a="ccyes"]');
    await has(page, says);
  }
  // Remove: Connected alone, and Remove named for a screen reader
  await fixed(page, 'panel_connect_status', { started: RUN, clients: [C('claude-code', { connected: true }), C('codex', {}), C('claude-desktop', {})] });
  await page.click('[data-a="ccopen"]');
  await page.click('[data-a="ccopen"]');
  await expect(page.locator('[data-a="ccremove"]')).toHaveAttribute('aria-label', 'Remove for Claude Code');
  await has(page, ['Connected', 'Remove']);
  await fixed(page, 'panel_unconnect', C('claude-code', { changed: true }));
  await page.click('[data-a="ccremove"]');
  await has(page, ['Removed. Start Claude Code again.']);
  await fixed(page, 'panel_connect_status', { started: RUN, clients: [C('claude-code', { connected: true }), C('codex', { connected: true }), C('claude-desktop', {})] });
  await page.click('[data-a="ccopen"]');
  await page.click('[data-a="ccopen"]');
  await fixed(page, 'panel_unconnect', C('codex', { found: true, changed: false }));
  await page.click('[data-a="ccremove"][data-v="codex"]');
  await has(page, ['Codex was not connected to OnlyWorlds on this computer.']);
  // Copy the setup: the snippet, then Copied
  await fixed(page, 'panel_setup', { started: RUN, name: 'onlyworlds-local', command: 'x', args: ['mcp'], json: '{"mcpServers":{}}' });
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.click('[data-a="copysetup"]');
  await has(page, ['Copied']);
});

test('refusals of presses say what the spec says, or nothing', async ({ page }) => {
  const { lines, a } = idle();
  lines.push(problem('not_json', 'character/Old Moss.json', at(14, 31)));
  await open(page, state({ attachments: [a], always: ALWAYS, questions: [q('q1', CC)] }), lines);
  await page.waitForTimeout(350);
  await fixed(page, 'panel_answer', { __error: { code: 'write_failed' } });
  await page.click('[data-a="allow"]');
  await has(page, ['OnlyWorlds could not save that answer. Try again.']);
  await fixed(page, 'panel_allow_reset', { __error: { code: 'write_failed' } });
  await page.locator('.pfoot [data-a="reset"]').click();
  await has(page, ['OnlyWorlds could not save the change, so nothing was reset. Try again.']);
  await fixed(page, 'panel_show_file', { __error: { code: 'not_held' } });
  await page.click('[data-a="showfile"]');
  await has(page, ['That file is not in a world OnlyWorlds holds, so it cannot be shown.']);
  expect((await calls(page, 'panel_show_file'))[0].args.path).toBe(FOLDER + '\\character\\Old Moss.json');
  await fixed(page, 'panel_stop', { __error: { code: 'write_failed' } });
  await page.click('[data-a="stop"]');
  await page.click('[data-a="stopyes"]');
  await has(page, ['The service did not stop, so it is still running. Try again.']);
  await setState(page, state({ look: 'stopped', worlds: [world({ state: 'stopped' })] }));
  await fixed(page, 'panel_start', { __error: { code: 'write_failed' } });
  await page.click('[data-a="start"]');
  await has(page, ['The service did not start, so it is still stopped. Try again.']);
  await setState(page, state({ look: 'missing', door: false, reason: { code: 'system', text: 'gone' } }));
  await page.click('[data-a="ccopen"]');
  await has(page, ["The service's program is missing, so OnlyWorlds cannot connect an AI here."]);
});
