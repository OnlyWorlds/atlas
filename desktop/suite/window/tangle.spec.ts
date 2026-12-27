/**
 * Tangle, the battle game, in its tab: its own page as the app carries it, beside Atlas on the folder world that is
 * open. The folder's people stand in it, a battle waits while another tab is on and outlives the app, a press writes it
 * into the folder, and nothing of it leaves. What the shell gives any tool is tried in tools.spec.ts, on pages of the suite's own.
 *
 * The page is the one the game's site is built from, so it has no door for a test: it is pressed as a person presses
 * it, and where its battle stands is read by the game's own keeping of it (`stand`).
 */
import { test, expect, type Page } from 'playwright/test';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { closeWindowOf, PORT_MAX_MS, sleep, VISIBLE } from '../lib/app';
import { DESKTOP } from '../lib/launch-md';
import { logLines } from '../lib/log-lines';
import { waitWorld } from '../lib/world';
import { cleanupAll, H, leaveTools, openWindow, panelState, putOnTop, ready, setClientSize, shotOfWindow, viewRects, waitLook, windowHandle, type Win } from './lib';
import { id, listener, markOf, start, tabOf, tabsOf, takeAnyCertificate, TANGLE, writeWorld, type At, type El, type Tabs } from './tabs';

test.beforeAll(ready);
test.afterEach(cleanupAll);

const ADA = id(1);
const NAME = 'Saltmere Isles';
/** Three who may take the field and two who may not, a Collective to muster from, a Location to fight at. */
const ELEMENTS: Array<[string, El]> = [
  ['character', { id: ADA, name: 'Ada Vane', courage: 80, charisma: 70 }],
  ['character', { id: id(2), name: 'Bram Holt', courage: 61 }],
  ['character', { id: id(3), name: 'Cleo Marsh', courage: 44 }],
  ['character', { id: id(4), name: 'Nobody Says', hidden: true }],
  ['character', { id: id(5), name: 'Perhaps', x_review_proposed: { by: 'seat' } }],
  ['collective', { id: id(30), name: 'The Harbour Watch', characters: [ADA, id(3), id(4)] }],
  ['location', { id: id(10), name: 'Saltmere' }],
  ['title', { id: id(40), name: 'Warden', holders: [ADA] }],
];
const SALT = { salt: (f: string) => { writeWorld(f, id(900), NAME, ELEMENTS); } };

/** Where the game keeps its last battle, in its own browser's store. */
const KEPT = 'tangle_kept_battle';
const WAITED = 'It waited for you. Go on';

/**
 * Where the battle stands: its tick (sixty to one of its seconds) and its print, the dice and each block with its men
 * and its fallen. Asked for as a page that goes away asks, and caught on its way to the store, so nothing is written.
 * With it what the page shows: its record of the day, and whether it is paused.
 */
interface Stand { at: number; tick: number; print: string; told: string; paused: boolean }
const teach = (p: Page) => p.evaluate((key) => {
  (window as any).__stand = (): unknown => {
    const real = Storage.prototype.setItem;
    let caught: string | null = null;
    Storage.prototype.setItem = function (k: string, v: string) { if (k === key) caught = v; else real.call(this, k, v); };
    try { window.dispatchEvent(new Event('pagehide')); } finally { Storage.prototype.setItem = real; }
    if (caught === null) return null;
    const { tick, print } = JSON.parse(caught);
    return {
      at: Date.now(), tick, print,
      told: [...document.querySelectorAll('.event-entry')].map((e) => e.textContent!.trim()).join('\n'),
      paused: document.querySelector('#pause-btn .material-icons')?.textContent === 'play_arrow',
    };
  };
}, KEPT);
async function stand(p: Page): Promise<Stand> {
  const s = await p.evaluate(() => (window as any).__stand());
  expect(s, 'a battle is on the screen').not.toBeNull();
  return s;
}
/** Asked again and again from now on, twenty times a second: into `__seen`, or said in the console for who listens until the page is gone. */
const watch = (p: Page, aloud = false) => p.evaluate((say) => {
  const all: unknown[] = (window as any).__seen = [];
  (window as any).__watch = setInterval(() => {
    const s = (window as any).__stand();
    if (s && say) console.log('stands ' + JSON.stringify(s)); else if (s) all.push({ ...s, told: '' });
  }, 50);
}, aloud);
const seen = (p: Page) => p.evaluate(() => { clearInterval((window as any).__watch); return (window as any).__seen as Stand[]; });
/** What lies in its store. */
const kept = (p: Page) => p.evaluate((key) => { const k = JSON.parse(localStorage.getItem(key) ?? 'null'); return k as { tick: number; print: string } | null; }, KEPT);
/** The fallen of a print, all blocks together: `name:men:fallen:running`, one after another. */
const fallen = (print: string) => print.split(';').slice(3).join(';').split('|').reduce((n, b) => n + Number(b.split(':').at(-2)), 0);
const brief = (s: { tick: number; print: string }) => `tick ${s.tick} (${(s.tick / 60).toFixed(1)} s), ${fallen(s.print)} fallen`;

/** Its tab pressed, and its first screen there. */
async function tangleOn(at: Tabs): Promise<Page> {
  await at.press('tangle');
  const page = await at.tangle();
  await expect(page.locator('[data-action="start-solo"]')).toBeVisible({ timeout: PORT_MAX_MS });
  await teach(page);
  return page;
}
/** From the draw-up to the muster, Ada given the command, and back. */
async function adaLeads(page: Page): Promise<void> {
  await page.locator('[data-army="change"]').click();
  await page.locator('[data-action="open-picker"][data-slot="commander"]').click();
  await page.locator(`[data-char-id="${ADA}"]`).click();
  await expect(page.locator('#muster-name')).toHaveValue('Ada Vane');
  await page.locator('[data-action="take-the-field"]').click();
}
/** A free battle under Ada, fast, until the first have fallen. */
async function begun(page: Page): Promise<void> {
  await page.locator('[data-action="start-solo"]').click();
  await expect(page.locator('[data-army="world"]')).toHaveText(`People from ${NAME}`);
  await adaLeads(page);
  await advanced(page);
}
/** From the draw-up into the battle, until the first have fallen. */
async function advanced(page: Page): Promise<void> {
  await page.locator('[data-action="advance"]').click();
  await page.locator('.battle-reveal').click();
  await page.locator('#speed-5x').click();
  await expect.poll(async () => fallen((await stand(page)).print), { timeout: 120_000, message: 'the first have fallen' }).toBeGreaterThan(0);
}

/**
 * What the page's console and its browser's log have complained of, and what its policy refused: from its opening on,
 * since over the port each is told again to whoever asks late.
 */
async function complaints(p: Page): Promise<string[]> {
  const cdp = await p.context().newCDPSession(p);
  const said: string[] = [];
  cdp.on('Runtime.consoleAPICalled', (m) => { if (['error', 'warning', 'assert'].includes(m.type)) said.push(`console, ${m.type}: ${m.args.map((a) => a.value ?? a.description).join(' ')}`); });
  cdp.on('Runtime.exceptionThrown', (m) => said.push(`thrown: ${m.exceptionDetails.exception?.description ?? m.exceptionDetails.text}`));
  cdp.on('Log.entryAdded', (m) => { if (['error', 'warning'].includes(m.entry.level)) said.push(`log, ${m.entry.source}: ${m.entry.text}`); });
  cdp.on('Audits.issueAdded', (m) => { if (m.issue.code === 'ContentSecurityPolicyIssue') said.push(`policy: ${JSON.stringify(m.issue.details.contentSecurityPolicyIssueDetails)}`); });
  for (const part of ['Runtime.enable', 'Log.enable', 'Audits.enable'] as const) await cdp.send(part);
  return said;
}

test('G1: the folder\'s people are at hand at the draw-up of a first free battle and at the muster; the console and the policy have nothing to say', async () => {
  const at = await start('tangle-people', SALT);
  await at.open('salt');
  const page = await tangleOn(at);
  // the press gave it the keyboard, and its first screen is seen from its top all the same
  await expect.poll(() => page.evaluate(() => document.activeElement?.className)).toBe('first-door');
  await expect(page.locator('.first-world')).toBeVisible();
  expect(await page.evaluate(() => scrollY), 'at its top').toBe(0);
  // how long this page is hangs on the day it tells of, and it may fit: so once more with its first button far below the window
  await at.press('atlas');
  await expect.poll(() => tabOf(at)).toBe('atlas');
  await page.evaluate(() => { const d = document.createElement('div'); d.id = 'far'; d.style.height = '3000px'; document.body.prepend(d); scrollTo(0, 0); (document.activeElement as HTMLElement | null)?.blur(); });
  await at.press('tangle');
  await expect.poll(() => page.evaluate(() => document.activeElement?.className)).toBe('first-door');
  expect(await page.evaluate(() => [scrollY, document.activeElement!.getBoundingClientRect().top > innerHeight]), 'at its top, the button that has the keyboard far below').toEqual([0, true]);
  await page.evaluate(() => document.getElementById('far')!.remove());
  const said = await complaints(page);
  await page.locator('[data-action="start-solo"]').click();
  await expect(page.locator('[data-army="world"]'), 'the draw-up').toHaveText(`People from ${NAME}`);
  await page.locator('[data-army="world"]').click();
  await expect(page.locator('.muster-world-name'), 'the muster').toContainText(NAME);
  await expect(page.locator('.muster-rail-state')).toHaveText('Your folder');
  await expect(page.locator('.muster-world-rail')).toContainText('3 Characters stand ready');
  await expect(page.locator('.muster-world-rail')).toContainText('Your world stays as it is, unless you record the battle.');
  expect((await page.locator('[data-action="pick-roll"] option').allInnerTexts()).map((t) => t.trim())).toEqual(['The whole world', expect.stringMatching(/^The Harbour Watch \(/)]);
  expect((await page.locator('[data-action="pick-field"] option').allInnerTexts()).map((t) => t.trim())).toEqual(['An unnamed plain', 'Saltmere']);
  await page.locator('[data-action="open-picker"][data-slot="commander"]').click();
  await expect(page.locator('.muster-picker-name').first()).toBeVisible();
  expect((await page.locator('.muster-picker-name').allInnerTexts()).sort(), 'neither the hidden one nor the proposed one').toEqual(['Ada Vane', 'Bram Holt', 'Cleo Marsh']);
  await page.locator(`[data-char-id="${ADA}"]`).click();
  await expect(page.locator('#muster-name')).toHaveValue('Ada Vane');
  await page.locator('[data-action="take-the-field"]').click();
  await expect(page.locator('.deploy-general-line').first(), 'and leads at the draw-up').toContainText('Ada Vane');
  await sleep(500);
  expect(said).toEqual([]);
  // the control: a complaint is heard, by the log and by the policy's own word
  await page.evaluate(() => fetch('https://example.invalid/').catch(() => {}));
  await expect.poll(() => [said.some((s) => s.startsWith('log, ')), said.some((s) => s.startsWith('policy: ') && s.includes('connect-src'))]).toEqual([true, true]);
});

test('G3: a battle stands at the second its tab was left, says that it waited, and goes on at a tap; Atlas pressed, and Little Lens for the first time', async () => {
  test.setTimeout(480_000);
  const at = await start('tangle-waits', SALT);
  await at.open('salt');
  const page = await tangleOn(at);
  await begun(page);
  const line = page.locator('.battle-waited');
  for (const away of ['atlas', 'little-lens'] as const) {
    await watch(page);
    await sleep(500);
    const mark = markOf(at, away);
    await at.press(away);
    const { from: pressed } = await mark;
    if (away === 'little-lens') await expect((await at.lens()).locator('.wname')).toHaveText(NAME, { timeout: PORT_MAX_MS });
    await expect.poll(() => tabOf(at)).toBe(away);
    const left = await kept(page);
    await sleep(VISIBLE ? 60_000 : 20_000);
    const early = await line.count();
    await at.press('tangle');
    await expect.poll(() => tabOf(at)).toBe('tangle');
    await sleep(1000);
    const all = await seen(page);
    const [before, stood] = [all.filter((s) => s.at <= pressed).at(-1)!, all.at(-1)!];
    const from = all.find((s) => s.tick === stood.tick)!.at;
    console.log(`${away} pressed at ${brief(before)}; it stands at ${brief(stood)}, from ${from - pressed} ms after the press until ${stood.at - pressed} ms after it, ${all.length} looks; its store has ${left && brief(left)}`);
    expect(before.tick, 'the control: it was running').toBeGreaterThan(all[0].tick);
    expect(from - pressed, 'it stands from the press on').toBeLessThan(500);
    expect(stood.at - pressed, 'and was looked at all the while').toBeGreaterThan(VISIBLE ? 60_000 : 20_000);
    expect({ tick: left?.tick, print: left?.print }, 'kept at the press').toEqual({ tick: stood.tick, print: stood.print });
    expect(early, 'said to whoever is back, and to nobody before').toBe(0);
    await expect(line).toHaveText(WAITED);
    expect((await stand(page)).paused).toBe(true);
    await line.click();
    await expect(line).toHaveCount(0);
    await expect.poll(async () => (await stand(page)).tick, { message: 'it goes on' }).toBeGreaterThan(stood.tick);
  }
});

test('G7: the app closed in the middle of a battle and started again: the same second, the same fallen, paused, and the same line', async () => {
  test.setTimeout(480_000);
  const at = await start('tangle-closed', SALT);
  const world = await at.open('salt');
  const page = await tangleOn(at);
  await begun(page);
  // at its own pace, until the game has kept it by itself once more, as it does every ten seconds, and some seconds on:
  // what the last word of the app brings is then more than what lay there
  await page.locator('#speed-1x').click();
  const from = (await stand(page)).tick;
  await expect.poll(async () => (await kept(page))!.tick, { timeout: 30_000, intervals: [250] }).toBeGreaterThan(from);
  const byItself = (await kept(page))!;
  await sleep(4000);
  // Atlas's save takes a second, so that the page can be heard after the word too
  await at.w.atlas.evaluate(() => (window as any).__owShell.setLeaveFlush(async () => { await new Promise((r) => setTimeout(r, 1000)); return true; }));
  const heard: Stand[] = [];
  page.on('console', (m) => { if (m.text().startsWith('stands ')) heard.push(JSON.parse(m.text().slice(7))); });
  await watch(page, true);
  await expect.poll(() => heard.length).toBeGreaterThan(5);
  const { proc, dataDir, grant, exited } = at.w.app;
  await at.w.app.detach();
  const asked = Date.now();
  closeWindowOf(proc.pid!);
  expect(await Promise.race([exited, sleep(20_000).then(() => 'still running')])).toBe(0);
  await leaveTools();
  const last = heard.at(-1)!;
  console.log(`kept by itself at ${brief(byItself)}; the close asked for at ${brief(heard.filter((s) => s.at <= asked).at(-1)!)}; last seen at ${brief(last)}, ${last.paused ? 'paused' : 'running'}, ${last.at - asked} ms after`);
  expect(last.tick, 'the control: there is something to lose').toBeGreaterThan(byItself.tick);

  const w = await openWindow(at.w.sb, { grant, dataDir, waitService: false });
  await waitWorld(w.atlas, world, 60_000);
  await expect.poll(async () => (await panelState(w.chrome)).open?.kind, { timeout: 30_000 }).toBe('folder');
  const again = tabsOf(w);
  await again.press('tangle');
  const back = await again.tangle();
  const line = back.locator('.battle-waited[data-action="go-on"]');
  await expect(line).toBeVisible({ timeout: 90_000 });
  await teach(back);
  const stood = await stand(back);
  console.log(`after the new start it stands at ${brief(stood)}, ${stood.paused ? 'paused' : 'running'}, and says "${await line.innerText()}"`);
  expect(stood.tick, 'the same second').toBe(last.tick);
  expect(stood.print, 'the same fallen').toBe(last.print);
  expect(stood.told, 'the same record of the day').toBe(last.told);
  expect([last.paused, stood.paused], 'paused at the close, and paused now').toEqual([true, true]);
  await expect(line).toHaveText(WAITED);
  await expect(back.locator('.battle-title-names')).toContainText('Ada Vane');
  await sleep(1000);
  expect((await stand(back)).tick, 'and it waits').toBe(last.tick);
  await line.click();
  await expect(line).toHaveCount(0);
  await expect.poll(async () => (await stand(back)).tick, { message: 'it goes on' }).toBeGreaterThan(last.tick);
});

/** Its battle fought to its end, as fast as it goes. */
async function fought(page: Page): Promise<void> {
  await page.locator('#speed-20x').click();
  await expect(page.locator('.aftermath-screen')).toBeVisible({ timeout: 180_000 });
}

test('G6: after a battle Share gives a link to the game\'s site: no download, no chooser, no box of the browser\'s, no request', async () => {
  test.setTimeout(480_000);
  const at = await start('tangle-end', SALT);
  await at.open('salt');
  const page = await tangleOn(at);
  const reached: string[] = [];
  page.on('request', (r) => { if (!/^(data|blob):/.test(r.url()) && !r.url().startsWith(TANGLE + '/') && !r.url().startsWith('http://ipc.localhost/')) reached.push(`request ${r.url()}`); });
  page.on('download', (d) => reached.push(`download ${d.suggestedFilename()}`));
  page.on('filechooser', () => reached.push('a file chooser'));
  page.on('popup', (p) => reached.push(`window ${p.url()}`));
  page.on('dialog', (d) => { reached.push(`${d.type()} ${d.message()}`); void d.dismiss(); });
  await begun(page);
  await fought(page);
  const ways = page.locator('a[href^="http"], a[target], a[download], input[type="file"], input[type="password"], [data-action="signin-onlyworlds"]');
  expect(await ways.count(), 'no way off the page').toBe(0);
  await page.locator('[data-action="share-battle"]').click();
  const url = page.locator('.share-modal-url');
  await expect(url).toHaveValue(/^https:\/\/tangle\.onlyworlds\.com\/\?b=/);
  await page.locator('.share-modal-copy').click();
  // which of the two it is hangs on the view's right to the clipboard, and on whether the window is shown
  const copied = page.locator('.share-modal-copy', { hasText: 'Copied' }), selected = page.locator('.ow-toast-message', { hasText: 'Copy blocked: the link is selected, press Ctrl+C' });
  await expect(copied.or(selected).first()).toBeVisible();
  console.log(`the link: ${(await url.inputValue()).length} characters; at Copy the page says "${await copied.or(selected).first().innerText()}"`);
  await page.locator('.share-modal-close').click();
  await sleep(1000);
  expect(reached).toEqual([]);
  expect(logLines(join(at.w.app.dataDir, 'opened.log')), 'nothing opened').toEqual([]);
});

// ---- a battle recorded into the folder: the game's own press, and Atlas's own door ----

const RECORD_IT = '[data-action="record-battle"]';
/** The element files of a world's folder by their paths, with what each holds: one that is no JSON throws. */
function elementsIn(folder: string): Record<string, any> {
  const dir = join(folder, 'elements');
  return Object.fromEntries((readdirSync(dir, { recursive: true, withFileTypes: true })).filter((f) => f.isFile() && f.name.endsWith('.json')).map((f) => join(f.parentPath, f.name)).sort().map((f) => [f.slice(dir.length + 1).replace(/\\/g, '/'), JSON.parse(readFileSync(f, 'utf8'))]));
}
/** The same as bytes, `world.json` with them. */
const bytesIn = (folder: string) => Object.fromEntries(['world.json', ...Object.keys(elementsIn(folder)).map((f) => 'elements/' + f)].map((f) => [f, readFileSync(join(folder, f), 'utf8')]));
const under = (all: Record<string, any>, type: string) => Object.entries(all).filter(([f]) => f.startsWith(type + '/')).map(([, e]) => e);
/** Atlas's page of a Character, by its address, with Atlas shown or not. */
const pageOf = (atlas: Page, world: string, who: string) => atlas.evaluate(([w, e]) => { location.hash = `#/w/${encodeURIComponent(w)}/element/${encodeURIComponent(e)}`; }, [world, who]);

test('a battle led by a Character of the folder is recorded into the folder at one press: Atlas has it on that Character\'s page at once, it is recorded still after the app was closed, and the press is there again once its Event is deleted', async () => {
  test.setTimeout(480_000);
  const at = await start('tangle-record', SALT);
  const world = await at.open('salt');
  const folder = join(at.home, 'salt');
  // Atlas stands on her page from before the battle, so nothing but the record itself can bring it there
  await pageOf(at.w.atlas, world, ADA);
  const records = (atlas: Page) => atlas.locator('[data-role="records"] [data-role="record"] .atlas-record-row');
  await expect(at.w.atlas.getByRole('heading', { name: 'Ada Vane' }).first()).toBeVisible();
  await expect(records(at.w.atlas)).toHaveCount(0);
  const page = await tangleOn(at);
  await expect(page.locator('.first-world')).toHaveText(`${NAME} is open: 3 Characters can take the field.`);
  await begun(page);
  await fought(page);
  const was = elementsIn(folder);
  expect(Object.keys(was).length, 'a battle alone writes nothing').toBe(ELEMENTS.length);
  await page.locator(RECORD_IT).click();
  const done = page.locator('.am-record-done');
  await expect(done).toHaveText(`Recorded in ${NAME}. You'll find it under Records on Ada Vane's page.`, { timeout: 40_000 });

  // the folder: each new file whole, and nothing else touched
  const now = elementsIn(folder);
  const fresh = Object.keys(now).filter((f) => !(f in was));
  const [event] = under(now, 'event'), [chronicle] = under(now, 'narrative'), [trophy] = under(now, 'object');
  console.log(`recorded: ${fresh.join(', ')}; ${event.name}, ${JSON.stringify(event.x_record)}`);
  expect(fresh.length, 'an Event and its chronicle, and a trophy where the day turned').toBe(event.objects ? 3 : 2);
  expect(Object.fromEntries(Object.entries(now).filter(([f]) => f in was))).toEqual(was);
  expect([event.supertype, event.subtype, event.characters.includes(ADA), event.x_record.tool, typeof event.x_record.seats[ADA]]).toEqual(['Record', 'Battle', true, 'tangle', 'string']);
  expect([chronicle.events, chronicle.story.length > 100]).toEqual([[event.id], true]);
  expect(event.objects, 'and it names its trophy').toEqual(trophy && [trophy.id]);
  for (const e of [event, chronicle, trophy].filter(Boolean)) expect(Date.parse(e.created_at), e.name).toBeGreaterThan(0);

  // Atlas, on the page it stood on
  await at.press('atlas');
  await expect.poll(() => tabOf(at)).toBe('atlas');
  await expect(records(at.w.atlas).locator('.atlas-record-name')).toHaveText(event.name);
  await expect(records(at.w.atlas).locator('.atlas-record-line')).toContainText('Tactical Tangle');

  // the app closed and started again
  const { proc, dataDir, grant, exited } = at.w.app;
  await leaveTools();
  await at.w.app.detach();
  closeWindowOf(proc.pid!);
  expect(await Promise.race([exited, sleep(20_000).then(() => 'still running')])).toBe(0);
  const w: Win = await openWindow(at.w.sb, { grant, dataDir, waitService: false });
  await waitWorld(w.atlas, world, 60_000);
  await expect.poll(async () => (await panelState(w.chrome)).open?.kind, { timeout: 30_000 }).toBe('folder');
  const again = tabsOf(w);
  await again.press('tangle');
  const back = await again.tangle();
  await expect(back.locator('.am-record-done'), 'fought again unseen to its end, and recorded still').toHaveText(`Recorded in ${NAME}. You'll find it under Records on Ada Vane's page.`, { timeout: 120_000 });
  expect(await back.locator(RECORD_IT).count(), 'no second press').toBe(0);
  expect(elementsIn(folder), 'and no further file').toEqual(now);

  // its Event deleted in Atlas
  await again.press('atlas');
  await expect.poll(async () => (await panelState(w.chrome)).tab).toBe('atlas');
  await w.atlas.evaluate(async (e) => { const api = (window as any).__atlasTestApi, store = api.getActiveStore(); await store.deleteElement(e); api.patchData(await store.listElements()); }, event.id);
  expect(under(elementsIn(folder), 'event')).toEqual([]);
  await again.press('tangle');
  await expect(back.locator(RECORD_IT)).toHaveText('Record this battle', { timeout: 30_000 });
  await expect(back.locator('.am-record-done')).toHaveCount(0);
  await back.locator(RECORD_IT).click();
  await expect(back.locator('.am-record-done')).toContainText('Recorded in', { timeout: 40_000 });
  const [anew] = under(elementsIn(folder), 'event');
  expect(anew.id, 'another record, and none written over').not.toBe(event.id);
});

test('a battle fought in a view-only world is not recorded: the page says why, and nothing in the folder is changed', async () => {
  test.setTimeout(480_000);
  const at = await start('tangle-view-only', { salt: (f: string) => { writeWorld(f, id(901), NAME, ELEMENTS, { writable: false, snapshot_of: id(900) }); } });
  const folder = join(at.home, 'salt');
  await at.open('salt');
  const page = await tangleOn(at);
  await begun(page);
  await fought(page);
  const was = bytesIn(folder);
  await page.locator(RECORD_IT).click();
  await expect(page.locator('.am-record-said')).toHaveText(`${NAME} is view-only, so nothing can be written into it.`, { timeout: 40_000 });
  await expect(page.locator(RECORD_IT)).toHaveText('Record this battle');
  expect(bytesIn(folder)).toEqual(was);
});

test('G2: from Tangle\'s page a fetch and a picture at a web address reach nothing, and its own sounds load to their end', async () => {
  const at = await start('tangle-shut', SALT);
  await at.open('salt');
  const page = await tangleOn(at);
  await takeAnyCertificate(page);
  const plain = await listener(false), secure = await listener(true);
  const sites = [plain.site, secure.site];
  const said = await page.evaluate(async (sites) => {
    const out: Record<string, string> = {};
    const refused = new Set<string>();
    document.addEventListener('securitypolicyviolation', (e) => refused.add(`${e.effectiveDirective} ${new URL(e.blockedURI).origin}`));
    const soon = (p: Promise<unknown>) => Promise.race([p.then(() => 'sent', () => 'refused'), new Promise<string>((r) => setTimeout(() => r('nothing came'), 3000))]);
    for (const site of sites) {
      out[`fetch ${site}`] = await soon(fetch(site + '/?FETCH', { mode: 'no-cors' }));
      out[`picture ${site}`] = await soon(new Promise((ok, no) => { const i = new Image(); i.onload = ok; i.onerror = no; i.src = site + '/PICTURE.png'; }));
    }
    await new Promise((r) => setTimeout(r, 1000));
    return { out, refused: [...refused].sort() };
  }, sites);
  const heard = [plain, secure].map((l) => ({ asked: l.heard.map((h) => h.url), connected: l.connected }));
  // the control: both addresses hear Atlas's page, which may show a picture from the web
  await takeAnyCertificate(at.w.atlas);
  await at.w.atlas.evaluate((sites) => { for (const s of sites) new Image().src = s + '/CONTROL.png'; }, sites);
  await expect.poll(() => [plain, secure].map((l) => l.heard.some((h) => h.url === '/CONTROL.png')), { message: 'both addresses hear Atlas' }).toEqual([true, true]);
  plain.close();
  secure.close();
  expect(heard, 'no request, and no connection').toEqual([{ asked: [], connected: 0 }, { asked: [], connected: 0 }]);
  expect(said.out).toEqual(Object.fromEntries(sites.flatMap((s) => [[`fetch ${s}`, 'refused'], [`picture ${s}`, 'refused']])));
  expect(said.refused, 'by the policy itself').toEqual(sites.flatMap((s) => [`connect-src ${s}`, `img-src ${s}`]).sort());

  // each sound of the archive, held to the length its own file names: the bytes after its head, at its rate
  const dir = join(DESKTOP, 'out', 'tools', 'tangle', 'sounds');
  const long = readdirSync(dir).filter((f) => f.endsWith('.wav')).map((f): [string, number] => { const b = readFileSync(join(dir, f)); return [f, (b.length - 44) / b.readUInt32LE(28)]; });
  expect(long.length).toBeGreaterThan(5);
  const came = await page.evaluate((names) => Promise.all(names.map(async (name) => {
    const a = new Audio('/sounds/' + name);
    a.preload = 'auto';
    const failed = await new Promise<string | null>((r) => { a.oncanplaythrough = () => r(null); a.onerror = () => r(a.error?.message || 'refused'); setTimeout(() => r('nothing came'), 10_000); a.load(); });
    const end = () => (a.buffered.length ? a.buffered.end(a.buffered.length - 1) : 0);
    for (let n = 0; !failed && n < 100 && end() < a.duration; n++) await new Promise((r) => setTimeout(r, 50));
    return { name, failed, duration: a.duration, loaded: end() };
  })), long.map(([f]) => f));
  console.log(`its sounds, in seconds: ${came.map((s) => `${s.name} ${s.failed ?? `${s.loaded.toFixed(2)} of ${s.duration.toFixed(2)}`}`).join(', ')}`);
  came.forEach((s, i) => {
    expect(s.failed, s.name).toBeNull();
    expect(s.duration, s.name).toBeCloseTo(long[i][1], 1);
    expect(s.loaded, `${s.name}, to its end`).toBeCloseTo(s.duration, 1);
  });
});

test('pictures of Tangle in its tab as a person sees it, at the window\'s usual size and at its narrowest (OW_SUITE_PICTURES names the folder they go to)', async () => {
  const to = process.env.OW_SUITE_PICTURES;
  test.skip(!to || !VISIBLE, 'OW_SUITE_PICTURES names no folder, or the window is not shown');
  test.setTimeout(480_000);
  mkdirSync(to!, { recursive: true });
  const at = await start('tangle-pictures', SALT, { OW_DESKTOP_SERVICE_EXE: H.EXE });
  // the side panel as it is with the service on. An app run by an administrator, as on GitHub's machine, starts none
  // itself; it takes one that is there, so there this case starts it
  const look = async () => (await panelState(at.w.chrome)).service.look as string;
  await expect.poll(look, { timeout: 30_000 }).toMatch(/^(on|failed)$/);
  if (await look() === 'failed') await H.startService(at.w.sb, { wait: false });
  await waitLook(at.w, 'on', 30_000);
  const hwnd = windowHandle(at.w.app.pid);
  putOnTop(hwnd);
  const { client } = viewRects(hwnd);
  const scale = client.dpi / 96;
  let n = 0;
  const both = async (name: string, before?: () => Promise<unknown>) => {
    n++;
    for (const [w, h, size] of [[client.w, client.h, 'usual'], [Math.round(680 * scale), Math.round(480 * scale), '680']] as const) {
      setClientSize(hwnd, w, h);
      await expect.poll(() => at.w.chrome.evaluate(() => innerWidth)).toBe(Math.round(w / scale));
      await sleep(700);
      await before?.();
      await sleep(800);
      const file = join(to!, `tangle-${n}-${name}-${size}.png`);
      console.log(`${file}: ${shotOfWindow(hwnd, file)}`);
    }
    setClientSize(hwnd, client.w, client.h);
    await expect.poll(() => at.w.chrome.evaluate(() => innerWidth)).toBe(Math.round(client.w / scale));
    await sleep(500);
  };
  const world = await at.open('salt');
  await expect.poll(async () => (await panelState(at.w.chrome)).open?.world?.state, { timeout: 90_000 }).toBe('ready');
  const page = await tangleOn(at);
  const stands = () => page.evaluate(() => ({ scrolled: Math.round(scrollY), of: document.documentElement.scrollHeight - innerHeight, focus: document.activeElement?.className || document.activeElement?.tagName }));
  const opened = await stands();
  await expect(page.locator('.first-world')).toContainText(NAME);
  const named = await stands();
  await sleep(2500);
  console.log(`the first screen as it opens: ${JSON.stringify([opened, named, await stands()])}`);
  await both('the-first-screen');
  await page.locator('[data-action="start-solo"]').click();
  await page.locator('[data-army="world"]').click();
  await expect(page.locator('.muster-world-name')).toContainText(NAME);
  await page.locator('[data-action="auto-fill-captains"]').click();
  await expect(page.locator('#muster-name'), 'who holds a Title comes first').toHaveValue('Ada Vane');
  await both('the-muster', () => page.evaluate(() => scrollTo(0, 0)));
  await both('the-muster-roster', () => page.locator('.muster-roster').evaluate((e) => e.scrollIntoView({ block: 'start' })));
  await both('the-muster-world', () => page.locator('.muster-world-rail').evaluate((e) => e.scrollIntoView({ block: 'start' })));
  await page.locator('[data-action="take-the-field"]').click();
  await advanced(page);
  await page.locator('#speed-1x').click();
  await both('a-battle');
  await at.press('atlas');
  await expect.poll(() => tabOf(at)).toBe('atlas');
  await sleep(2000);
  await at.press('tangle');
  await expect(page.locator('.battle-waited')).toHaveText(WAITED);
  await both('it-waited');
  await page.locator('.battle-waited').click();
  await fought(page);
  await sleep(3000);
  await both('the-end');
  await page.locator(RECORD_IT).click();
  await expect(page.locator('.am-record-done')).toContainText('Recorded in', { timeout: 40_000 });
  await page.locator('.am-record-done').scrollIntoViewIfNeeded();
  await both('recorded', () => page.locator('.am-record-done').scrollIntoViewIfNeeded());
  // three new files, each listed once: the service reads a new file twice, and the panel says so in one line
  const lines = at.w.chrome.locator('.re .s');
  const said = (await lines.allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
  console.log(`the panel's lines after the battle was recorded: ${JSON.stringify(said)}`);
  expect(said.filter((t) => / added$/.test(t)).length, 'an Event, its chronicle, and a trophy where the day had a turning point').toBeGreaterThanOrEqual(2);
  expect(said.filter((t) => / changed$/.test(t))).toEqual([]);
  await pageOf(at.w.atlas, world, ADA);
  await at.press('atlas');
  await expect.poll(() => tabOf(at)).toBe('atlas');
  const records = at.w.atlas.locator('[data-role="records"]');
  await expect(records).toBeVisible();
  await both('her-page-in-atlas');
  await both('her-records-in-atlas', () => records.scrollIntoViewIfNeeded());
});
