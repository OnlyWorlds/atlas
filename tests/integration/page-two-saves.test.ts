/**
 * Two people change one page before a sync (DESIGN_SHARING.md #74): the real store on a fake disk and the real engine,
 * two folders, one OnlyWorlds. By hand first, each promise once; then dice.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mergeLocalIntoApi } from '../../src/sync/make-online';
import { isBaselineUnknown } from '../../src/core/baseline-unknown';
import { stampedBody } from '../../src/store/sync-stamp';
import { changeSeqOf, withChangeSeq } from '../../src/sync/change-seq';
import { PAGE_BASE } from '../../src/core/page-base';
import { buildWorldExport } from '../../src/import/export-world';
import { toV2WireShape } from '../../src/sync/ow-v2-client-adapter';
import type { Element } from '../../src/core/types';
import { aPage, dice, edited, wordsOf, type Dice } from '../fixtures/page-dice';
import { anew, everybody, ID, online, open, page, server, tick, type Policy, type Side } from '../fixtures/page-sides';

const HERO = '00000000-0000-4000-8000-0000000000f2';
const [A, B, C] = ['The inn stands.', 'The road is wet.', 'The door is shut.'];
const both = (story: string, policy: Policy = 'pause-and-review'): Promise<[Side, Side]> => everybody(story, policy, ['ada', 'bram']) as Promise<[Side, Side]>;

beforeEach(anew);
afterEach(anew);

for (const policy of ['pause-and-review', 'local-wins'] as const) describe(`both changed the page before a sync (${policy})`, () => {
  it('at a push: the two texts are one page on both sides, with no row and nothing asked', async () => {
    const [ada, bram] = await both(page(A, B), policy);
    await ada.write(page('First.', A, B, 'Ada.'));
    await ada.engine.pushOnce();
    await bram.write(page(A, `${B} Bram.`));
    const r = await bram.engine.pushOnce();
    const whole = page('First.', A, `${B} Bram.`, 'Ada.');
    expect(r).toMatchObject({ conflicts: [], failures: [], pushed: { updates: 1 } });
    expect(r.both_texts_ids).toBeUndefined();
    expect([online(), bram.story]).toEqual([whole, whole]);
    expect(await bram.rows()).toEqual([]);
    await ada.engine.pullNow();
    expect(ada.story).toBe(whole);
    // It settles: nothing goes and nothing is written.
    const files = open.map(s => s.root.get(s.path()));
    for (const side of open) { side.updates = 0; await side.engine.syncNow(); }
    expect(open.map(s => s.updates)).toEqual([0, 0]);
    expect(open.map(s => s.root.get(s.path()))).toEqual(files);
    expect(Object.keys(bram.base!).sort()).toEqual(['at', 'sum']);
  });

  it('at a pull: it is laid here and goes up by a push the pull asks for', async () => {
    const [ada, bram] = await both(page(A, B), policy);
    await ada.write(page(A, B, 'Ada.'));
    await ada.engine.pushOnce();
    await bram.write(page(`${A} Bram.`, B));
    const r = await bram.engine.pullNow();
    expect(r).toMatchObject({ conflicts: [], failures: [], pulled_ids: [ID] });
    expect(bram.story).toBe(page(`${A} Bram.`, B, 'Ada.'));
    expect(bram.engine.getPendingPush()).not.toBeNull();
    await bram.engine.flushPendingPush();
    expect(online()).toBe(bram.story);
  });

  it('one paragraph both changed is there twice, theirs first, and the round says which page', async () => {
    const [ada, bram] = await both(page(A, B), policy);
    await ada.write(page(`${A} Ada.`, B));
    await ada.engine.pushOnce();
    await bram.write(page(`${A} Bram.`, B));
    const r = await bram.engine.pushOnce();
    expect(online()).toBe(page(`${A} Ada.`, `${A} Bram.`, B));
    expect(r).toMatchObject({ conflicts: [], both_texts_ids: [ID] });
  });

  it('a page that was empty', async () => {
    const [ada, bram] = await both('', policy);
    await ada.write('Ada.');
    await ada.engine.pushOnce();
    await bram.write('Bram.');
    await bram.engine.pushOnce();
    expect(online()).toBe(page('Ada.', 'Bram.'));
  });

  it('somebody saves again as the page goes up: laid again, and nobody\'s words are gone', async () => {
    const [ada, bram] = await both(page(A, B), policy);
    await ada.write(page(A, B, 'Ada.'));
    await ada.engine.pushOnce();
    await bram.write(page(`${A} Bram.`, B));
    bram.between = async () => { await ada.write(page(A, `${B} Ada again.`, 'Ada.')); await ada.engine.pushOnce(); };
    const r = await bram.engine.pushOnce();
    expect(r).toMatchObject({ conflicts: [], failures: [] });
    expect(online()).toBe(page(`${A} Bram.`, `${B} Ada again.`, 'Ada.'));
  });

  it('typed on while it goes up: what was sent is what both begin from', async () => {
    const [ada, bram] = await both(page(A, B), policy);
    await bram.write(page(A, B, 'Bram.'));
    bram.between = async () => { await bram.write(page(A, B, 'Bram, and more.')); };
    await bram.engine.pushOnce();
    expect(bram.base).toMatchObject({ story: page(A, B, 'Bram.') });
    await ada.engine.pullNow();
    await ada.write(page(`${A} Ada.`, B, 'Bram.'));
    await ada.engine.pushOnce();
    await bram.engine.pushOnce();
    expect(online()).toBe(page(`${A} Ada.`, B, 'Bram, and more.'));
  });

  it('my push landed and its answer was lost, and nobody else saved: it is known by its text, and nothing stands twice, in a new window too', async () => {
    const [ada] = await both(page(A, B), policy);
    await ada.write(page(`${A} Ada.`, B));
    ada.lose = true;
    await ada.engine.pushOnce();
    expect([online(), ada.base!.sent]).toEqual([page(`${A} Ada.`, B), [page(`${A} Ada.`, B)]]);
    await ada.start();
    await ada.write(page(`${A} Ada, on a hill.`, B, C));
    const r = await ada.engine.pushOnce();
    expect([online(), r.conflicts, r.both_texts_ids]).toEqual([page(`${A} Ada, on a hill.`, B, C), [], undefined]);
    expect(Object.keys(ada.base!).sort()).toEqual(['at', 'sum']);
  });

  it('my push never arrived, and nobody else saved: it goes again, and nothing is asked', async () => {
    const [ada] = await both(page(A, B), policy);
    await ada.write(page(A, B, 'Ada.'));
    ada.between = () => { throw new TypeError('Failed to fetch'); };
    await ada.engine.pushOnce();
    expect([online(), ada.base!.sent]).toEqual([page(A, B), [page(A, B, 'Ada.')]]);
    const r = await ada.engine.syncNow();
    expect([online(), r.conflicts]).toEqual([page(A, B, 'Ada.'), []]);
  });

  for (const status of [400, 412, 422, 429, 408, 503, 0]) it(`a push that met ${status || 'a broken line'}, and somebody saved since: ${[408, 503, 0].includes(status) ? 'no answer that it was not taken, so it asks' : 'it was not taken, and the two are laid together'}`, async () => {
    const [ada, bram] = await both(page(A, B), policy);
    await ada.write(page(A, B, 'The cat sleeps by the fire.'));
    ada.between = () => { throw status ? Object.assign(new Error(`API Error ${status}: no`), { status }) : new TypeError('Failed to fetch'); };
    await ada.engine.pushOnce();
    const silent = [408, 503, 0].includes(status);
    expect(ada.base!.sent).toEqual(silent ? [page(A, B, 'The cat sleeps by the fire.')] : undefined);
    await bram.write(page('The moon is up.', A, B));
    await bram.engine.pushOnce();
    const r = await ada.engine.pushOnce();
    expect(r.conflicts).toHaveLength(silent ? 1 : 0);
    expect(online()).toBe(silent ? page('The moon is up.', A, B) : page('The moon is up.', A, B, 'The cat sleeps by the fire.'));
  });

  it('the same text sent again and refused leaves the first one unanswered', async () => {
    const [ada, bram] = await both(page(A, B), policy);
    await ada.write(page(A, B, 'Ada.'));
    ada.lose = true;
    const read = server.getElement.bind(server);
    await ada.engine.pushOnce();
    // The next round reads the page as it was before the first one landed.
    server.getElement = async (type, id) => { server.getElement = read; const now = await read(type, id); return now && withChangeSeq({ ...now, story: page(A, B), updated_at: ada.file().server_updated_at as string }, changeSeqOf(now)); };
    ada.between = () => { throw Object.assign(new Error('API Error 422: no'), { status: 422 }); };
    await ada.engine.pushOnce();
    expect(ada.base!.sent).toEqual([page(A, B, 'Ada.')]);
    await bram.engine.pullNow();
    await bram.write(page(A, B, 'Bram.'));
    await bram.engine.pushOnce();
    expect((await ada.engine.pushOnce()).conflicts).toHaveLength(1);
  });

  it('the line sends one push twice, and the second is refused over the first: it landed, whatever I typed since', async () => {
    const [ada] = await both(page(A, B), policy);
    const real = server.updateElement.bind(server);
    server.updateElement = async (...args) => {
      server.updateElement = real;
      await real(...args);
      await ada.write(page(`${A} Ada, on a hill.`, B));
      return real(...args);
    };
    await ada.write(page(`${A} Ada.`, B));
    const r = await ada.engine.pushOnce();
    expect([online(), ada.story, r.conflicts, r.both_texts_ids]).toEqual([page(`${A} Ada, on a hill.`, B), page(`${A} Ada, on a hill.`, B), [], undefined]);
  });

  it('a push taken as a proposal is answered: its note goes', async () => {
    const [ada] = await both(page(A, B), policy);
    await ada.write(page(A, B, 'Ada.'));
    server.__propose_writes(true);
    await ada.engine.pushOnce();
    expect(ada.base).toMatchObject({ story: page(A, B) });
    expect(ada.base!.sent).toBeUndefined();
  });

  it('a push that took a paragraph out landed with no answer, and I put it back: it stays back', async () => {
    for (const changed of [page(A, B), page(C, A, B)]) {
      anew();
      const [ada] = await both(page(A, B, C), policy);
      await ada.write(changed);
      ada.lose = true;
      await ada.engine.pushOnce();
      expect(online()).toBe(changed);
      await ada.write(page(A, B, C));
      const r = await ada.engine.pushOnce();
      expect([online(), ada.story, r.conflicts]).toEqual([page(A, B, C), page(A, B, C), []]);
    }
  });

  it('no answer, and somebody saved another text since, whatever it is: it asks, once, and nothing is written over', async () => {
    const [NEW, WELL, JA] = ['Quiet mice sing.', 'Deep wells.', '宿屋は丘の上に立つ'];
    for (const [was, mine, theirs, then] of [
      [page('Teh inn has 3 rooms.', B), page('The inn has 3 rooms.', B), page('The inn has 3 rooms. And a bar.', B), null],
      [page(A, B, C), page(A, B), page(A, B, 'Bram.'), page(A, B, C)],
      // What I took out, put back: the very text I began from, and yet a save of theirs.
      [page(A, B), A, page(A, B), null],
      [page(A, B), A, page(A, B, 'Bram.'), null],
      // What I put in, taken out, rewritten, or gone on in, in any script.
      [page(A, B), page(A, B, NEW), page(A, B), null],
      [page(A, B), page(A, B, NEW), page(A, B), page(A, B, `${NEW} More.`)],
      [page(A, B), page(A, B, NEW), page(A, B, 'Loud rats howl.'), null],
      [page(A, B), page(A, B, NEW, WELL), page(A, B, WELL), null],
      [page(A, B), page(A, B, JA), page(A, B, '宿屋は丘の上に静かに立つ'), null],
      [page(A, '- x'), page(A, '- x\n- ada'), page(A, '- x'), null],
      // Mine whole, and more beside it.
      [page(A, B), page(A, B, NEW), page(A, B, NEW, 'Bram.'), null],
    ]) {
      anew();
      const [ada, bram] = await both(was!, policy);
      await ada.write(mine!);
      ada.lose = true;
      await ada.engine.pushOnce();
      await bram.engine.pullNow();
      await bram.write(theirs!);
      await bram.engine.pushOnce();
      if (then) await ada.write(then);
      const r = await ada.engine.syncNow();
      expect(r.conflicts).toMatchObject([{ element_id: ID, sent_unanswered: true }]);
      expect([ada.story, online()]).toEqual([then ?? mine, theirs]);
      expect(await ada.rows()).toHaveLength(1);
      // It stays held, and is not said each round; the person's choice settles it.
      const again = await ada.engine.syncNow();
      if (policy === 'local-wins') expect(again.conflicts).toEqual([]);
      expect([await ada.rows(), online()]).toMatchObject([[{ element_id: ID }], theirs]);
      await ada.engine.resolveConflict(ID, 'overwrite-mine');
      expect([online(), await ada.rows()]).toEqual([then ?? mine, []]);
    }
  });

  it('no answer, and theirs is what this copy says by now: there is nothing to ask', async () => {
    const [ada, bram] = await both(page(A, B), policy);
    await ada.write(page(A, B, 'Ada.'));
    ada.lose = true;
    await ada.engine.pushOnce();
    await bram.engine.pullNow();
    await bram.write(page(A, B));
    await bram.engine.pushOnce();
    await ada.write(page(A, B));
    const r = await ada.engine.syncNow();
    expect([r.conflicts, online(), ada.story, await ada.store.listLocallyChangedSince(null)]).toEqual([[], page(A, B), page(A, B), []]);
  });

  it('more pushes with no answer than are kept, and the first arrives late: it asks', async () => {
    const [ada] = await both(page(A, B, C), policy);
    const real = server.updateElement.bind(server);
    let late: (() => Promise<unknown>) | null = null;
    let n = 0;
    server.updateElement = async (...args) => {
      if (++n === 1) late = () => real(...args);
      if (n <= 4) throw new TypeError('Failed to fetch');
      if (n === 5) await late!();
      return real(...args);
    };
    await ada.write(page(A, B));
    await ada.engine.pushOnce();
    for (const more of ['Two.', 'Three.', 'Four.', 'Last.']) { await ada.write(page(A, B, C, more)); if (more !== 'Last.') await ada.engine.pushOnce(); }
    const r = await ada.engine.pushOnce();
    expect([ada.story, online(), r.conflicts.length]).toEqual([page(A, B, C, 'Last.'), page(A, B), 1]);
  });

  for (const tries of [1, 2]) it(`a push that arrives late, ${tries === 1 ? 'after the next round read the page' : 'behind another that never arrived'}, is known again`, async () => {
    const [ada] = await both(page(A, B), policy);
    const real = server.updateElement.bind(server);
    let late: (() => Promise<unknown>) | null = null;
    let n = 0;
    server.updateElement = async (...args) => {
      if (++n === 1) { late = () => real(...args); throw new TypeError('Failed to fetch'); }
      if (n <= tries) throw new TypeError('Failed to fetch');
      if (n === tries + 1) await late!();
      return real(...args);
    };
    await ada.write(page(`${A} Ada.`, B));
    await ada.engine.pushOnce();
    if (tries === 2) { await ada.write(page(`${A} Ada, and`, B)); await ada.engine.pushOnce(); }
    await ada.write(page(`${A} Ada, and more.`, B));
    const r = await ada.engine.pushOnce();
    expect([online(), r.conflicts, r.both_texts_ids]).toEqual([page(`${A} Ada, and more.`, B), [], undefined]);
  });

  it('a sync stopped while it reads what waits lays nothing', async () => {
    const [ada, bram] = await both(page(A, B), policy);
    await ada.write(page(A, B, 'Ada.'));
    await ada.engine.pushOnce();
    await bram.write(page(`${A} Bram.`, B));
    const before = bram.root.get(bram.path());
    const [read, get] = [bram.store.readSyncState.bind(bram.store), bram.store.getElement.bind(bram.store)];
    let armed = false;
    bram.store.getElement = async id => { armed = true; return get(id); };
    bram.store.readSyncState = async () => { const state = await read(); if (armed) bram.engine.stop(); return state; };
    await bram.engine.pushOnce();
    expect(bram.root.get(bram.path())).toBe(before);
  });

  it('an unlink while the two are laid gets no stamp back', async () => {
    for (const at of ['readSyncState', 'layStory'] as const) {
      anew();
      const [ada, bram] = await both(page(A, B), policy);
      await ada.write(page(A, B, 'Ada.'));
      await ada.engine.pushOnce();
      await bram.write(page(`${A} Bram.`, B));
      const real = (bram.store[at] as (...args: unknown[]) => Promise<unknown>).bind(bram.store);
      const get = bram.store.getElement.bind(bram.store);
      let [armed, done] = [false, false];
      bram.store.getElement = async id => { armed = true; return get(id); };
      (bram.store as unknown as Record<string, unknown>)[at] = async (...args: unknown[]) => {
        const out = at === 'layStory' ? null : await real(...args);
        if (armed && !done) { done = true; bram.engine.stop(); await bram.store.resetSyncBaseline(); }
        return at === 'layStory' ? real(...args) : out;
      };
      await bram.engine.pushOnce();
      expect(done).toBe(true);
      expect([bram.file().server_updated_at, bram.base, bram.story]).toEqual([undefined, undefined, page(`${A} Bram.`, B)]);
    }
  });
});

describe('what is known of the text both began from', () => {
  it('a page nobody changed keeps a hash and no text; the first change keeps the text; the landed push lets it go', async () => {
    const [ada] = await both(page(A, B));
    expect(Object.keys(ada.base!).sort()).toEqual(['at', 'sum']);
    await ada.store.updateElement(ID, { atlas_page_theme: 'ink' } as Partial<Element>);
    expect(ada.base!.story).toBeUndefined();
    await ada.write(page(A, B, C));
    await ada.write(page(A, B, C, 'More.'));
    expect(ada.base).toMatchObject({ story: page(A, B), at: ada.file().server_updated_at });
    await ada.engine.pushOnce();
    expect(Object.keys(ada.base!).sort()).toEqual(['at', 'sum']);
  });

  it('an outside edit that left no stamp: it is not taken for OnlyWorlds\' text, and the page asks', async () => {
    const [ada, bram] = await both(page(A, B));
    await bram.outside(page(`${A} A tool's words.`, B), false);
    await bram.write(page(`${A} A tool's words.`, B, 'Bram.'));
    expect(bram.base!.story).toBeUndefined();
    await ada.write(page(A, `${B} Ada.`));
    await ada.engine.pushOnce();
    const r = await bram.engine.pushOnce();
    expect(r.conflicts).toHaveLength(1);
    expect(bram.story).toContain("A tool's words.");
    expect(online()).toContain('Ada.');
  });

  it('an outside edit with its stamp, on a page changed here before, is laid with the rest', async () => {
    const [ada, bram] = await both(page(A, B));
    await bram.write(page(A, B, 'Bram.'));
    await bram.outside(page(A, B, 'Bram.', 'A tool.'), true);
    await ada.write(page(`${A} Ada.`, B));
    await ada.engine.pushOnce();
    await bram.engine.pushOnce();
    expect(online()).toBe(page(`${A} Ada.`, B, 'Bram.', 'A tool.'));
  });

  it('an older Atlas on the same folder never sends it, and reads it as a baseline like any other', async () => {
    const [ada] = await both(page(A, B));
    await ada.write(page(A, B, C));
    // The one name 1.124.30 and every version since strips on the wire, on export and on import, and reads for `true` alone.
    expect(PAGE_BASE).toBe('atlas_baseline_unknown');
    expect(isBaselineUnknown(ada.file())).toBe(false);
    // What such a version leaves after its own push: the name is gone, and the page asks until its next stamp here.
    const { [PAGE_BASE]: _gone, ...left } = ada.file();
    expect(stampedBody(left as Element, tick(), left.local_updated_at as string)).not.toHaveProperty(PAGE_BASE);
  });

  it('a re-key of an element the page names leaves the text OnlyWorlds had as it is', async () => {
    const link = (id: string): string => `See [Ireena](ow://character/${id}).`;
    const [, bram] = await both(page(link(HERO), B));
    await bram.write(page(link(HERO), B, 'Bram.'));
    const { rekeyBody } = await import('../../src/store/rekey-body');
    const to = '00000000-0000-4000-8000-0000000000f9';
    await bram.store.updateElementWith(ID, el => rekeyBody(el, new Map([[HERO, to]])).body);
    expect(bram.story).toContain(to);
    expect(bram.base!.story).toBe(page(link(HERO), B));
  });

  it('typed in the very millisecond the last push stamped: still an edit', async () => {
    const [ada] = await both(page(A, B));
    const { local_updated_at } = await ada.write(page(A, B, 'Typed since.'));
    await ada.store.stampServerUpdatedAt(ID, 'narrative', tick(), local_updated_at, undefined, { story: page(A, B, 'Sent.') });
    expect((await ada.store.listLocallyChangedSince(null)).map(e => e.id)).toEqual([ID]);
    expect(ada.base!.story).toBe(page(A, B, 'Sent.'));
  });

  it('an unlink and a cleared baseline drop it; it is never sent and in no world file', async () => {
    const [ada] = await both(page(A, B));
    await ada.write(page(A, B, C));
    expect(toV2WireShape(ada.file(), 'narrative', 'update')).not.toHaveProperty(PAGE_BASE);
    expect(JSON.stringify(await buildWorldExport(ada.store))).not.toContain(PAGE_BASE);
    await ada.store.clearServerBaseline(ID);
    expect(ada.base).toBeUndefined();
  });
});

describe('every way a page goes up writes the note first', () => {
  /** What the page's file notes as sent, at the moment an update of it reaches OnlyWorlds. */
  function watched(side: Side): Array<string[] | undefined> {
    const seen: Array<string[] | undefined> = [];
    const real = server.updateElement.bind(server);
    server.updateElement = async (...args) => { seen.push(side.base?.sent); return real(...args); };
    return seen;
  }
  /** A row for a page whose name differs too. */
  async function asked(): Promise<Side> {
    const [ada, bram] = await both(page(A, B));
    await bram.write(page(A, B, 'Bram.'), { name: 'The old inn' });
    await bram.engine.pushOnce();
    await ada.write(page(`${A} Ada.`, B));
    await ada.engine.pushOnce();
    expect(await ada.rows()).toHaveLength(1);
    return ada;
  }

  it('a push, and its resend after a 412', async () => {
    const [ada, bram] = await both(page(A, B));
    await ada.write(page(`${A} Ada.`, B));
    ada.between = async () => { await bram.write(page(A, B, 'Bram.')); await bram.engine.pushOnce(); };
    const seen: Array<string[] | undefined> = [];
    const real = server.updateElement.bind(server);
    server.updateElement = async (type, id, body, opts) => { if (String(body.story).includes('Ada')) seen.push(ada.base?.sent); return real(type, id, body, opts); };
    await ada.engine.pushOnce();
    expect(seen).toEqual([[page(`${A} Ada.`, B)], [page(`${A} Ada.`, B, 'Bram.')]]);
  });

  it('Keep this copy', async () => {
    const ada = await asked();
    const seen = watched(ada);
    await ada.engine.resolveConflict(ID, 'overwrite-mine');
    expect(seen).toEqual([[page(`${A} Ada.`, B)]]);
  });

  it('Make online, over a matching page', async () => {
    const [ada] = await both(page(A, B));
    await ada.write(page(A, B, 'Ada.'));
    const seen = watched(ada);
    await mergeLocalIntoApi(ada.store, server, 'b', { worldId: 'w1' });
    expect(seen).toEqual([[page(A, B, 'Ada.')]]);
  });

  for (const anewWindow of [false, true]) it(`Keep this copy landed, its answer was lost, and I write on${anewWindow ? ' in a new window' : ''}: my paragraph stands once`, async () => {
    const ada = await asked();
    ada.lose = true;
    await ada.engine.resolveConflict(ID, 'overwrite-mine').catch(() => undefined);
    expect(online()).toBe(page(`${A} Ada.`, B));
    if (anewWindow) await ada.start();
    await ada.write(page(`${A} Ada, on a hill.`, B));
    const r = await ada.engine.pushOnce();
    expect([online(), r.conflicts, r.both_texts_ids, await ada.rows()]).toEqual([page(`${A} Ada, on a hill.`, B), [], undefined, []]);
  });

  it('a new page whose create had no answer meets its own id, and asks where somebody wrote in it', async () => {
    const [ada, bram] = await both(page(A, B));
    const { id } = await ada.store.createElement('narrative', { name: 'New', subtype: 'page', story: page(A, B) } as Partial<Element>);
    const real = server.createElement.bind(server);
    server.createElement = async (...args) => { server.createElement = real; await real(...args); throw new TypeError('Failed to fetch'); };
    await ada.engine.pushOnce();
    await ada.store.updateElement(id, { story: page(`${A} Ada.`, B) } as Partial<Element>);
    await bram.engine.pullNow();
    await bram.store.updateElement(id, { story: page(A, B, 'Bram.') } as Partial<Element>);
    await bram.engine.pushOnce();
    expect((await ada.engine.syncNow()).conflicts).toMatchObject([{ element_id: id, no_baseline: true }]);
  });
});

describe('what still asks', () => {
  it('another field differs too', async () => {
    const [ada, bram] = await both(page(A, B));
    await ada.store.updateElement(ID, { name: 'The old inn', story: page(A, B, 'Ada.') } as Partial<Element>);
    await ada.engine.pushOnce();
    await bram.write(page(A, B, 'Bram.'));
    const r = await bram.engine.pushOnce();
    expect(r.conflicts).toHaveLength(1);
    expect([bram.story, online()]).toEqual([page(A, B, 'Bram.'), page(A, B, 'Ada.')]);
  });

  it('a scene, whatever its text', async () => {
    const [ada, bram] = await both(page(A, B));
    for (const side of [ada, bram]) { await side.store.updateElement(ID, { subtype: 'scene' } as Partial<Element>); await side.engine.syncNow(); }
    await ada.write(page(A, B, 'Ada.'));
    await ada.engine.pushOnce();
    await bram.write(page(`${A} Bram.`, B));
    expect((await bram.engine.pushOnce()).conflicts).toHaveLength(1);
  });

  it('an edit that waits as a proposal', async () => {
    const [ada, bram] = await both(page(A, B));
    await bram.write(page(A, B, 'Bram.'));
    server.__propose_writes(true);
    await bram.engine.pushOnce();
    server.__propose_writes(false);
    await ada.write(page(`${A} Ada.`, B));
    await ada.engine.pushOnce();
    await bram.engine.pullNow();
    expect(bram.story).toBe(page(A, B, 'Bram.'));
    await bram.write(page(A, B, 'Bram, and more.'));
    expect((await bram.engine.pushOnce()).conflicts).toHaveLength(1);
    expect([bram.story, online()]).toEqual([page(A, B, 'Bram, and more.'), page(`${A} Ada.`, B)]);
  });

  it('three saves of somebody else in a row: a row, and the next round lays them and takes it away', async () => {
    const [ada, bram] = await both(page(A, B));
    await ada.write(page(A, B, 'Ada.'));
    await ada.engine.pushOnce();
    await bram.write(page(`${A} Bram.`, B));
    let n = 0;
    const again = async (): Promise<void> => {
      await ada.write(page(A, B, 'Ada.', `And ${++n}.`));
      await ada.engine.pushOnce();
      if (n < 3) bram.between = again;
    };
    bram.between = again;
    const r = await bram.engine.pushOnce();
    expect(r).toMatchObject({ failures: [], pushed: { updates: 0 } });
    expect(await bram.rows()).toHaveLength(1);
    expect(bram.story).toContain('Bram.');
    expect((await bram.engine.pushOnce()).conflicts).toEqual([]);
    expect(await bram.rows()).toEqual([]);
    expect(online()).toContain('Bram.');
    expect(online()).toContain('And 3.');
  });
});

describe('an edit made as the two are laid', () => {
  it('is met, not written over', async () => {
    const [ada, bram] = await both(page(A, B));
    await ada.write(page(A, B, 'Ada.'));
    await ada.engine.pushOnce();
    await bram.write(page(`${A} Bram.`, B));
    const lay = bram.store.layStory.bind(bram.store);
    let once = true;
    bram.store.layStory = async (...args) => {
      if (once) { once = false; await bram.outside(page(`${A} Bram.`, `${B} A tool.`), false); }
      return lay(...args);
    };
    await bram.engine.pushOnce();
    expect(online()).toBe(page(`${A} Bram.`, `${B} A tool.`, 'Ada.'));
  });
});

/** Steps that write a page, each of which can be refused by a file another program holds. */
const WRITES = ['layStory', 'noteSent', 'forgetSent', 'stampServerUpdatedAt', 'applyServerRecordIfUnchanged', 'updateSyncState'] as const;

async function thrown(seed: number, policy: Policy): Promise<{ rows: number; both: number }> {
  const d: Dice = dice(seed);
  const sides = await both(aPage('b', d, 5), policy);
  const typed = wordsOf(sides[0].story);
  const gone = new Set<string>();
  let [rows, said] = [0, 0];
  const note = async (side: Side, act: () => Promise<unknown>): Promise<void> => {
    const was = side.story;
    await act();
    const is = side.story;
    for (const w of wordsOf(is)) typed.add(w);
    // Taken out, once at least: a paragraph that stands twice may lose one here and one there.
    for (const w of wordsOf(was)) if (is.split(w).length < was.split(w).length) gone.add(w);
  };
  const round = async (side: Side, kind: 'push' | 'pull' | 'sync'): Promise<void> => {
    const r = await (kind === 'push' ? side.engine.pushOnce() : kind === 'pull' ? side.engine.pullNow() : side.engine.syncNow());
    said += r.both_texts_ids?.length ?? 0;
  };
  for (let step = 0; step < 14; step++) {
    const i = d.int(2);
    const [side, other] = [sides[i], sides[1 - i]];
    const what = d.int(12);
    if (what < 4) await note(side, () => side.write(edited(side.story, side.who[0], d)));
    // Another tool adds a paragraph; with no stamp it counts from the next change made here.
    else if (what === 4 && policy === 'local-wins') continue;
    else if (what === 4) { const s = page(...[side.story, aPage('x', d, 1)].filter(Boolean)); if (d.chance(0.5)) await note(side, () => side.outside(s, true)); else await side.outside(s, false); }
    else if (what === 5) await side.start();
    else {
      if (d.chance(0.2)) side.lose = true;
      if (d.chance(0.3)) side.between = async () => {
        if (d.chance(0.5)) await note(other, () => other.write(edited(other.story, other.who[0], d)));
        if (d.chance(0.5)) await other.engine.pushOnce(); else await note(side, () => side.write(edited(side.story, side.who[0], d)));
      };
      if (d.chance(0.2)) {
        const name = WRITES[d.int(WRITES.length)];
        const real = side.store[name].bind(side.store) as (...a: unknown[]) => Promise<unknown>;
        (side.store as unknown as Record<string, unknown>)[name] = async (...args: unknown[]) => {
          (side.store as unknown as Record<string, unknown>)[name] = real;
          throw Object.assign(new Error('held'), { name: 'InvalidStateError' });
        };
      }
      await round(side, what < 8 ? 'push' : what < 10 ? 'pull' : 'sync').catch(err => { if ((err as Error).name !== 'InvalidStateError') throw err; });
      side.between = null;
      side.lose = false;
    }
  }
  for (const side of sides) { await side.start(); if (side.loose) await note(side, () => side.write(page(...[side.story, 'The end.'].filter(Boolean)))); }
  for (let n = 0; n < 4; n++) for (const side of sides) await round(side, 'sync');
  for (const side of sides) rows += (await side.rows()).length;
  const all = [online(), ...sides.map(s => s.story)];
  const there = new Set(all.flatMap(text => [...wordsOf(text)]));
  expect([...typed].filter(w => !gone.has(w) && !there.has(w)), `seed ${seed}: lost`).toEqual([]);
  if (rows === 0) {
    expect(all[1], `seed ${seed}: one page`).toBe(all[2]);
    expect(all[1], `seed ${seed}: the page online`).toBe(all[0]);
    const units = online().split('\n\n').filter(Boolean);
    expect(units.length - new Set(units).size, `seed ${seed}: a paragraph twice`).toBe(0);
    const files = sides.map(s => s.root.get(s.path()));
    for (const side of sides) { side.updates = 0; await side.engine.syncNow(); }
    expect(sides.map(s => s.updates), `seed ${seed}: settled`).toEqual([0, 0]);
    expect(sides.map(s => s.root.get(s.path())), `seed ${seed}: settled`).toEqual(files);
  }
  return { rows, both: said };
}

describe('dice: two folders, one OnlyWorlds, edits, other tools, lost answers, refused writes, new windows', () => {
  const RUNS = Number(process.env.PAGE_DICE ?? 80);
  // Under local wins a page whose base isn't known goes over the other, as anything does: no other tool there.
  for (const policy of ['pause-and-review', 'local-wins'] as const) it(`no word is lost, no paragraph stands twice, and it settles (${policy})`, async () => {
    let [rows, said] = [0, 0];
    for (let seed = 1; seed <= RUNS; seed++) {
      anew();
      const r = await thrown(seed, policy);
      if (r.rows) rows++;
      said += r.both;
    }
    if (process.env.PAGE_DICE) process.stderr.write(`page dice, ${policy}: ${RUNS} runs, ${rows} ended asking, ${said} pages said\n`);
    expect(said).toBeGreaterThan(0);
    expect(rows).toBeLessThan(RUNS / 3);
  }, 240_000);
});
