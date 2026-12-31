/**
 * Two people change one page before a sync (DESIGN_SHARING.md #74): the real store on a fake disk and the real engine,
 * two folders, one OnlyWorlds. By hand first, each promise once; then dice.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { FakeDirHandle } from '../fixtures/fake-fs';
import { FakeOwApiClient } from '../fixtures/fake-ow-client';
import { FsFolderStore } from '../../src/store/folder-store-fs';
import { SyncEngine } from '../../src/sync/sync-engine';
import { PAGE_BASE, type PageBase } from '../../src/core/page-base';
import { buildWorldExport } from '../../src/import/export-world';
import { toV2WireShape } from '../../src/sync/ow-v2-client-adapter';
import type { Element, ElementType } from '../../src/core/types';
import { aPage, dice, edited, wordsOf, type Dice } from '../fixtures/page-dice';

const ID = '00000000-0000-4000-8000-0000000000f1';
const HERO = '00000000-0000-4000-8000-0000000000f2';
const page = (...paragraphs: string[]): string => paragraphs.join('\n\n');
const [A, B, C] = ['The inn stands.', 'The road is wet.', 'The door is shut.'];
type Policy = 'local-wins' | 'pause-and-review';

let now = 0;
const tick = (): string => new Date(++now).toISOString();
let server: FakeOwApiClient;
let open: Side[];

/** One person's folder, engine and way to OnlyWorlds, which can lose an answer. */
class Side {
  root = new FakeDirHandle('w');
  store!: FsFolderStore;
  engine!: SyncEngine;
  /** Before the next update reaches OnlyWorlds; its answer is lost where this says so. */
  between: (() => Promise<void> | void) | null = null;
  lose = false;
  updates = 0;
  /** Holds words another tool left with no stamp: they count, and go up, from the next change made here. */
  loose = false;
  constructor(readonly who: string, readonly policy: Policy) {
    this.root.put('world.json', JSON.stringify({ id: who, name: 'W' }));
    this.root.put('elements/narrative/.keep', '');
  }
  async start(): Promise<this> {
    this.engine?.stop();
    this.store = new FsFolderStore({ clock: tick, tabId: `${this.who}${now}`, disableHeartbeat: true, forceTakeLock: true });
    await this.store.open(this.root as unknown as FileSystemDirectoryHandle);
    await this.store.listElements();
    await this.store.awaitTidies();
    const client = new Proxy(server, {
      get: (of, key) => {
        const value = Reflect.get(of, key, of) as unknown;
        if (typeof value !== 'function') return value;
        if (key !== 'updateElement') return (value as (...a: unknown[]) => unknown).bind(of);
        return async (type: ElementType, id: string, body: Record<string, unknown>, opts?: { ifMatch?: number }) => {
          const act = this.between;
          this.between = null;
          await act?.();
          this.updates++;
          const answer = await of.updateElement(type, id, toV2WireShape(body, type, 'update'), opts);
          if (this.lose) { this.lose = false; throw new TypeError('Failed to fetch'); }
          return answer;
        };
      },
    });
    this.engine = new SyncEngine({ folder: this.store, client, policy: this.policy });
    return this;
  }
  path(): string { return this.root.list().find(p => p.startsWith('elements/narrative/') && p.endsWith(`${ID.slice(-8)}.json`))!; }
  file(): Record<string, unknown> { return JSON.parse(this.root.get(this.path())!) as Record<string, unknown>; }
  get story(): string { return this.file().story as string; }
  get base(): PageBase | undefined { return this.file()[PAGE_BASE] as PageBase | undefined; }
  write(story: string, more: Record<string, unknown> = {}): Promise<Element> { this.loose = false; return this.store.updateElement(ID, { story, ...more } as Partial<Element>); }
  /** Another tool writes the file: with the stamp the folder's rule asks for, or without. */
  async outside(story: string, stamped: boolean): Promise<void> {
    this.root.put(this.path(), JSON.stringify({ ...this.file(), story, ...(stamped ? { local_updated_at: tick() } : {}) }));
    this.loose = !stamped;
    await this.store.rescanDisk();
  }
  rows = async () => (await this.store.readSyncState()).conflicts;
}

const online = (): string => (server.__server_get('narrative', ID) as Record<string, unknown>).story as string;

async function both(story: string, policy: Policy = 'pause-and-review'): Promise<[Side, Side]> {
  await server.createElement('narrative', { id: ID, name: 'The inn', subtype: 'page', story });
  open = [new Side('ada', policy), new Side('bram', policy)];
  for (const side of open) { await side.start(); await side.engine.syncNow(); }
  return open as [Side, Side];
}

beforeEach(() => {
  now = Date.parse('2026-12-31T10:00:00.000Z');
  server = new FakeOwApiClient();
  server.setClock(tick);
  open = [];
});
afterEach(() => { for (const side of open) side.engine.stop(); });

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

  it('my push landed and its answer was lost: nothing of mine stands twice, a new window included', async () => {
    const [ada, bram] = await both(page(A, B), policy);
    await bram.write(page(`${A} Bram.`, B));
    bram.lose = true;
    await bram.engine.pushOnce();
    expect(online()).toBe(page(`${A} Bram.`, B));
    await ada.engine.pullNow();
    await ada.write(page(`${A} Bram.`, B, 'Ada.'));
    await ada.engine.pushOnce();
    await bram.start();
    await bram.write(page(`${A} Bram, on a hill.`, B));
    const r = await bram.engine.pushOnce();
    expect(r.both_texts_ids).toBeUndefined();
    expect(online()).toBe(page(`${A} Bram, on a hill.`, B, 'Ada.'));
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
const WRITES = ['layStory', 'noteSent', 'stampServerUpdatedAt', 'applyServerRecordIfUnchanged', 'updateSyncState'] as const;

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
      now = Date.parse('2026-12-31T10:00:00.000Z');
      server = new FakeOwApiClient();
      server.setClock(tick);
      const r = await thrown(seed, policy);
      for (const side of open) side.engine.stop();
      if (r.rows) rows++;
      said += r.both;
    }
    if (process.env.PAGE_DICE) process.stderr.write(`page dice, ${policy}: ${RUNS} runs, ${rows} ended asking, ${said} pages said\n`);
    expect(said).toBeGreaterThan(0);
    expect(rows).toBeLessThan(RUNS / 3);
  }, 240_000);
});
