/**
 * Two knowledge entries over a random walk (1.154.0), as an open scene has one
 * (`writing-open-scene-sequences.test.ts`): a person types, links and unlinks a subject, leaves one for the other or for
 * the list, comes back, and presses what is offered, a "Retry now" that has long stood included, while a colleague's text
 * comes by a sync round or another program writes the file, the disk is slow, and saves are refused.
 *
 *   - Every typed word is a token, and nothing anybody wrote may be nowhere, nor in the other entry: it stands in its
 *     folder, in its editor, in the choice, in the text to be copied or in the browser's storage, unless a press gave it
 *     up or its next writer took it out.
 *   - Both entries have a subject. One nobody unlinked keeps it; one whose text went in after the last unlinking has not.
 *
 * At the end what is offered is pressed, and each entry must hold its editor's text. Over the mock store, and over the
 * real folder store on a fake disk, where another program writes the file itself.
 *
 * A walk that goes wrong says its seed: `ENTRY_SEED=<seed> ENTRY_WALKS=1` walks it alone, `ENTRY_WALKS=300` many more.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Editor } from '@tiptap/core';
import { setActiveStore } from '../../src/core/active-store';
import { ATLAS_LOCAL_ONLY_FIELDS } from '../../src/core/constants';
import { knowledgeHash } from '../../src/core/router';
import { forgetRecordsForTests } from '../../src/core/scene-record';
import { patchSlice } from '../../src/core/state';
import { defaultRegistry, type WorldRegistryEntry } from '../../src/core/types';
import { mountKnowledgeRoom } from '../../src/middle/knowledge-room';
import { FsFolderStore } from '../../src/store/folder-store-fs';
import { SyncEngine } from '../../src/sync/sync-engine';
import { toastManager } from '../../src/ui/toast-manager';
import { FakeOwApiClient } from '../fixtures/fake-ow-client';
import { FakeDirHandle } from '../fixtures/fake-fs';
import { MockFolderStore } from '../fixtures/mock-folder-store';
import { MonotonicClock } from '../fixtures/monotonic-clock';

const W = 'w-entry-walk';
const S = '0192a000-0000-7000-8000-000000000b01';
const B = '0192a000-0000-7000-8000-000000000b03';
const L = '0192a000-0000-7000-8000-000000000b04';
const C = '0192a000-0000-7000-8000-000000000b02';
const WAIT = 200;
const SEED = Number(process.env.ENTRY_SEED ?? 4000);
const WALKS = Number(process.env.ENTRY_WALKS ?? 60);
/** The walks over the real folder store, on a fake disk: `ENTRY_DISK=300` for more. */
const DISK = Number(process.env.ENTRY_DISK ?? 20);

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const shown = () => document.querySelector('.ProseMirror') as unknown as { editor: Editor } | null;
const quote = (role: string): string => document.querySelector(`[data-role="${role}"] .atlas-writing-notice-text`)?.textContent ?? '';
const press = (act: string) => document.querySelector<HTMLButtonElement>(`[data-action="${act}"]`);
const tokens = (text: unknown): Set<string> => new Set(String(text ?? '').match(/\b[mt]\d+z/g) ?? []);

beforeEach(() => {
  vi.useFakeTimers();
  for (const m of ['error', 'warn', 'info', 'log'] as const) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  setActiveStore(null);
  document.body.innerHTML = '';
  window.location.hash = '';
  patchSlice('active', null);
  patchSlice('registry', defaultRegistry());
  patchSlice('data', { elements: [], loading: false } as never);
  vi.useRealTimers();
});

/** Awaited with the clock running: the real store yields on timers of its own. */
async function through<T>(p: Promise<T>): Promise<T> {
  let done = false;
  const seen = p.finally(() => { done = true; });
  seen.catch(() => {});
  while (!done) await pass(0);
  return seen;
}

/** What the walks met, so that one that meets nothing is seen. */
const met = { choices: 0, theirs: 0, mine: 0, shownAnew: 0, refused: 0, waited: 0, unlinked: 0, gone: 0, retried: 0 };

async function walk(from: number, disk: boolean): Promise<string | null> {
  let seed = from;
  const r = (n: number): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
  localStorage.clear();
  forgetRecordsForTests();
  document.body.innerHTML = '';
  const clock = new MonotonicClock('2026-01-01T00:00:00.000Z');
  const root = new FakeDirHandle('w');
  root.put('world.json', JSON.stringify({ id: W, name: 'W' }));
  let folder: MockFolderStore;
  if (disk) {
    const store = new FsFolderStore({ clock: clock.next, tabId: 'walk', disableHeartbeat: true, forceTakeLock: true });
    await through(store.open(root as unknown as FileSystemDirectoryHandle));
    folder = store as unknown as MockFolderStore;
  } else {
    folder = new MockFolderStore();
    folder.setClock(clock.next);
    await folder.open(null);
  }
  const client = new FakeOwApiClient();
  client.setClock(clock.next);
  const update = client.updateElement.bind(client);
  client.updateElement = (type, id, body, opts) => update(type, id, Object.fromEntries(Object.entries(body).filter(([k]) => !ATLAS_LOCAL_ONLY_FIELDS.includes(k as never))), opts);
  const engine = new SyncEngine({ folder: folder as never, client });
  await client.createElement('character', { id: C, type: 'character', name: 'Marit' } as never);
  // A name too short to be read as a mention without its link.
  await client.createElement('location', { id: L, type: 'location', name: 'Ox' } as never);
  const link = `[Ox](ow://location/${L})`;
  for (const [id, name] of [[S, 'The debt'], [B, 'The other']]) {
    const story = ['* one\n* two\n\nMarit owes.', 'He owes her.\r\n\r\nMarit.\r\n', '', `At ${link} he owes.`][r(4)];
    await client.createElement('narrative', { id, type: 'narrative', subtype: 'knowledge', name, story, locations: [L] } as never);
  }
  await through(engine.syncNow());
  /** What another program wrote is read as a live folder's pass does. */
  const reread = async () => { if (disk) await through((folder as unknown as FsFolderStore).rescanDisk()); };
  const list = async () => { await reread(); patchSlice('data', { elements: await through(folder.listElements()), loading: false } as never); };
  /**
   * Another program's write: the file itself on a disk, behind the store's back, with its time of change as the folder
   * asks for. One that leaves that time alone is for the live folder and the engine to tell a pull of, not for this room.
   */
  const outside = async (id: string, story: string): Promise<void> => {
    const path = disk ? root.list().find(p => p.endsWith('.json') && root.get(p)!.includes(`"id": "${id}"`)) : undefined;
    if (path) root.put(path, `${JSON.stringify({ ...JSON.parse(root.get(path)!), story, local_updated_at: clock.next() }, null, 2)}\n`);
    else await through(folder.updateElement(id, { story } as never));
  };
  // One disk, slow at times: a write waits for the one before it.
  const real = folder.updateElementWith.bind(folder);
  let slow = 0;
  let refuse: 'no' | 'once' | 'late' | 'all' = 'no';
  let queue: Promise<unknown> = Promise.resolve();
  folder.updateElementWith = (id, m) => {
    const wait = slow;
    const run = queue.then(() => (wait ? new Promise(z => { setTimeout(z, wait); }) : null)).then(async () => {
      let late = false;
      const out = await real(id, now => {
        const patch = m(now);
        if (!patch || !('story' in patch) || refuse === 'no') return patch;
        met.refused++;
        if (refuse !== 'all') { late = refuse === 'late'; refuse = 'no'; if (late) return patch; }
        throw new Error('disk full');
      });
      if (late) throw new Error('the disk went away');
      return out;
    });
    queue = run.catch(() => {});
    return run;
  };
  const offered: Array<{ label: string; run: () => unknown }> = [];
  vi.spyOn(toastManager, 'info').mockImplementation(() => {});
  vi.spyOn(toastManager, 'show').mockImplementation((_m, _k, _ms, o) => { offered.push(...(o?.actions ?? []) as typeof offered); });
  setActiveStore(folder as never);
  patchSlice('registry', { ...defaultRegistry(), sync_debounce_ms: WAIT, worlds: [{ id: W, name: 'W', state: 'api-linked', api: { world_id: 's', api_key: 'k' } } as unknown as WorldRegistryEntry] });
  patchSlice('active', { worldId: W, meta: { id: W, name: 'W' } } as never);
  await list();
  let at: string | null = S;
  const go = (to: string | null): void => { at = to; window.location.hash = knowledgeHash(W, to ?? undefined); };
  go(S);
  const mount = async (): Promise<() => void> => {
    document.body.innerHTML = '';
    const un = mountKnowledgeRoom(document.body.appendChild(document.createElement('div')), toastManager);
    await list();
    await vi.dynamicImportSettled();
    await pass(10);
    return un;
  };
  let unmount = await mount();

  const element = async (id: string) => { await reread(); return (await through(folder.getElement(id)))!; };
  const held = async (id: string): Promise<string> => String((await element(id)).story ?? '');
  const kept = (id: string) => localStorage.getItem(`atlas_scene_waits_${W}:${id}`);
  const inEditor = () => shown()?.editor.getText() ?? '';
  /** The words of each entry that must be somewhere; whether anybody unlinked its subject, and the word written with the last unlinking. */
  const live: Record<string, Set<string>> = { [S]: new Set(), [B]: new Set() };
  const touched = new Set<string>();
  const unlinkedWith: Record<string, string | null> = { [S]: null, [B]: null };
  const trail: string[] = [];
  let n = 0;
  let wrong: string | null = null;

  const chip = (): { from: number; to: number } | null => {
    let found: { from: number; to: number } | null = null;
    shown()?.editor.state.doc.descendants((node, pos) => { if (node.type.name === 'elementChip') found = { from: pos, to: pos + node.nodeSize }; });
    return found;
  };
  const write = (word: string): void => { const ed = shown()!.editor; ed.commands.insertContentAt(ed.state.doc.content.size - 1, ` Marit ${word}`); };
  /** Somebody else's words, by their own hand over what stood where they wrote. */
  const theirs = (was: string): { story: string; word: string; whole: boolean } => {
    const word = `t${++n}z`;
    const whole = r(3) === 0;
    return { story: whole ? `Marit ${word}` : `${was} ${word}`, word, whole };
  };
  /** What stands in the folder now is theirs, so what they took out of it is gone by their hand. */
  const arrived = async (id: string, was: string, t: { story: string; word: string; whole: boolean }): Promise<boolean> => {
    if (await held(id) !== t.story) return false;
    if (t.whole) for (const x of tokens(was)) live[id].delete(x);
    live[id].add(t.word);
    return true;
  };
  const surfaces = async (id: string): Promise<Set<string>> =>
    tokens([await held(id), kept(id), ...(at === id ? [inEditor(), quote('writing-theirs'), quote('writing-mine')] : [])].join('\n'));
  const judge = async (): Promise<string | null> => {
    for (const id of [S, B]) {
      const [have, now, open] = [await surfaces(id), await element(id), at === id && shown()];
      const [story, holds] = [String(now.story ?? ''), ((now.locations as string[] | undefined) ?? []).includes(L)];
      const what = `${id === S ? 'the debt' : 'the other'}: folder "${story}", ${holds ? 'with' : 'without'} its subject${open ? `, editor "${inEditor()}"` : ''}, kept ${kept(id)}`;
      const lost = [...live[id]].filter(x => !have.has(x));
      if (lost.length > 0) return `lost ${lost.join(', ')}: ${what}`;
      const strays = [...have].filter(x => live[id === S ? B : S].has(x) && !live[id].has(x));
      if (strays.length > 0) return `${strays.join(', ')} of the other entry: ${what}`;
      if (!touched.has(id) && !holds) return `a subject nobody unlinked is gone: ${what}`;
      const word = unlinkedWith[id];
      if (word && tokens(story).has(word) && !story.includes(L)) {
        met.gone++;
        if (holds && !kept(id) && refuse === 'no') return `unlinked, saved, and a subject still: ${what}`;
      }
      const apart = (a: string, b: string): boolean => [...tokens(a)].sort().join() !== [...tokens(b)].sort().join();
      if (open && !press('theirs-mine') && refuse === 'no' && !kept(id) && apart(story, inEditor())) return `the folder and the editor part, and nothing is offered: ${what}`;
    }
    return null;
  };

  /** One of the last few "Retry now" that stand. */
  const retry = (): boolean => {
    const all = offered.filter(a => /again|retry/i.test(a.label)).slice(-4);
    if (all.length === 0) return false;
    met.retried++;
    void all[r(all.length)].run();
    return true;
  };

  for (let i = 0; i < 28 && !wrong; i++) {
    const k = r(20);
    slow = r(5) === 0 ? 100 + r(500) : 0;
    let did = '-';
    if (k <= 3) {
      if (shown() && at) { did = `m${++n}z`; live[at].add(did); write(did); }
    } else if (k <= 6) {
      const was = at;
      const to = [S, B, null][r(3)];
      did = to === was ? 'stay' : to === null ? 'leave' : to === S ? 'to the debt' : 'to the other';
      // What stands there to be copied goes as the entry is left, which is said over it: letters typed on a slow disk
      // between the press and the new text are in it too.
      const goes = tokens(quote('writing-mine'));
      go(to);
      await pass(r(2) ? 10 : 400);
      if (was && was !== to) {
        await pass(1500);
        if (kept(was)) met.waited++;
        const stays = new Set([...tokens(await held(was)), ...tokens(kept(was))]);
        for (const x of goes) if (!stays.has(x)) live[was].delete(x);
      }
    } else if (k === 7) { did = 'drawn again'; unmount(); unmount = await mount(); }
    else if (k === 8 || k === 9) {
      // A round of the engine, with a colleague's text online: where the folder has unsent words of its own, the engine decides.
      const id = r(4) ? at ?? S : B;
      const was = await held(id);
      const t = theirs(String(client.__server_get('narrative', id)!.story ?? ''));
      client.__server_mutate('narrative', id, { story: t.story });
      await through(engine.pullNow());
      did = `pull ${t.word}${await arrived(id, was, t) ? '' : ', the folder keeps its own'}`;
      if (r(2)) await list();
    } else if (k === 10) {
      const id = r(4) ? at ?? S : B;
      const was = await held(id);
      const t = theirs(was);
      await outside(id, t.story);
      await arrived(id, was, t);
      did = `disk ${t.word}`;
      if (r(2)) await list();
    } else if (k === 11) { did = 'sync'; void engine.syncNow().then(list); }
    else if (k === 12) {
      did = 'who knows it, and two renames';
      await through(folder.updateElement(C, { name: r(2) ? 'Marit' : 'Marta' } as never));
      await through(folder.updateElement(L, { name: r(2) ? 'Ox' : 'Ax' } as never));
      await through(folder.updateElement(at ?? S, { narrator: r(2) ? C : null } as never));
      await list();
    } else if (k === 13) { refuse = refuse === 'all' ? 'no' : (['once', 'late', 'all'] as const)[r(3)]; did = `refuse ${refuse}`; }
    else if (k === 14 || k === 15) {
      const ed = shown()?.editor;
      const c = chip();
      if (ed && at && c) {
        did = `unlink m${++n}z`;
        met.unlinked++;
        vi.spyOn(ed.view, 'posAtCoords').mockReturnValue({ pos: c.from, inside: -1, affinity: 1 });
        document.querySelector('.atlas-element-chip')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
        document.querySelector<HTMLElement>('[data-role="unlink-chip"]')!.click();
        live[at].add(`m${n}z`);
        write(`m${n}z`);
        touched.add(at);
        unlinkedWith[at] = chip() ? null : `m${n}z`;
        // What stands on the screen of an earlier save is pressed before this one is saved.
        if (r(2) && retry()) { refuse = 'no'; did += ', and retry'; }
      } else if (ed && at) {
        did = 'link';
        unlinkedWith[at] = null;
        ed.commands.insertContentAt(ed.state.doc.content.size - 1, [{ type: 'elementChip', attrs: { id: L, type: 'location', label: 'Ox' } }]);
      }
    } else if (k <= 17 && press('theirs-mine') && at) {
      if (r(2)) {
        did = 'Save mine';
        met.mine++;
        const mine = tokens(inEditor());
        for (const x of tokens(quote('writing-theirs'))) if (!mine.has(x)) live[at].delete(x);
        press('theirs-mine')!.click();
      } else {
        did = 'Keep theirs';
        met.theirs++;
        // What was unlinked in the text given up is given up with it.
        unlinkedWith[at] = null;
        press('theirs-keep')!.click();
      }
    } else {
      if (retry()) did = 'retry';
    }
    const gap = [5, 60, 260, 700][r(4)];
    await pass(gap);
    if (press('theirs-mine')) met.choices++;
    if (document.querySelector('[data-role="writing-notice"]')) met.shownAnew++;
    trail.push(`${did}${slow ? ` slow ${slow}` : ''} +${gap}`);
    if (i % 3 === 2 || i === 27) {
      slow = 0;
      await pass(3000);
      await list();
      await pass(700);
      wrong = await judge();
    }
  }
  [refuse, slow] = ['no', 0];
  for (const id of [S, B]) {
    if (wrong) break;
    go(id);
    await pass(2000);
    for (let i = 0; i < 4; i++) {
      const again = offered.filter(a => /again|retry/i.test(a.label)).pop();
      if (press('theirs-mine')) press('theirs-mine')!.click(); else void again?.run();
      await pass(WAIT * 3);
    }
    await list();
    await pass(700);
    const [a, b] = [[...tokens(await held(id))].sort().join(), [...tokens(inEditor())].sort().join()];
    if (a !== b || press('theirs-mine') || kept(id)?.includes('"markdown"')) wrong = `pressed, and the folder still has another text: "${await held(id)}", "${inEditor()}", kept ${kept(id)}`;
  }
  unmount();
  await pass(1500);
  return wrong && `seed ${from}${disk ? ', on a disk' : ''}: ${wrong}\n  ${trail.slice(process.env.ENTRY_SEED ? 0 : -9).join(' > ')}`;
}

describe('two entries at work', () => {
  for (const [store, walks] of [['the mock store', WALKS], ['the real store on a fake disk', DISK]] as const) {
    it(`loses nothing anybody wrote, over ${store} (seeds ${SEED} to ${SEED + walks - 1})`, async () => {
      const wrong: string[] = [];
      // The two that once took a subject out of the other entry, and left one unlinked, are walked whatever the number.
      for (const from of new Set([...Array.from({ length: walks }, (_, w) => SEED + w), ...(walks && SEED === 4000 ? [4367, 4118] : [])])) {
        const what = await walk(from, store !== 'the mock store');
        if (what) wrong.push(what);
      }
      expect(wrong).toEqual([]);
    }, 230_000);
  }

  it('and went where it was sent', () => {
    if (WALKS >= 60) for (const [what, times] of Object.entries(met)) expect(times, what).toBeGreaterThan(5);
  });
});
