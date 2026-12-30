/**
 * An open knowledge entry over a random walk (1.154.0), as an open scene has one
 * (`writing-open-scene-sequences.test.ts`): a person types, leaves, comes back and presses what is offered, while a
 * colleague's text comes by a sync round or another program writes the file, the disk is slow, and saves are refused.
 * Every typed word is a token, and nothing anybody wrote may be nowhere: it stands in the folder, in the editor, in
 * the choice, in the text to be copied or in the browser's storage, unless a press gave it up or its next writer took
 * it out. At the end what is offered is pressed, and the folder must hold the editor's text.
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
import { SyncEngine } from '../../src/sync/sync-engine';
import { toastManager } from '../../src/ui/toast-manager';
import { FakeOwApiClient } from '../fixtures/fake-ow-client';
import { MockFolderStore } from '../fixtures/mock-folder-store';
import { MonotonicClock } from '../fixtures/monotonic-clock';

const W = 'w-entry-walk';
const S = '0192a000-0000-7000-8000-000000000b01';
const C = '0192a000-0000-7000-8000-000000000b02';
const WAIT = 200;
const SEED = Number(process.env.ENTRY_SEED ?? 4000);
const WALKS = Number(process.env.ENTRY_WALKS ?? 60);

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

/** What each walk met, so that a walk that meets nothing is seen. */
const met = { choices: 0, theirs: 0, mine: 0, shownAnew: 0, refused: 0, waited: 0 };

async function walk(from: number): Promise<string | null> {
  let seed = from;
  const r = (n: number): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
  localStorage.clear();
  forgetRecordsForTests();
  document.body.innerHTML = '';
  const clock = new MonotonicClock('2026-01-01T00:00:00.000Z');
  const folder = new MockFolderStore();
  folder.setClock(clock.next);
  await folder.open(null);
  const client = new FakeOwApiClient();
  client.setClock(clock.next);
  const update = client.updateElement.bind(client);
  client.updateElement = (type, id, body, opts) => update(type, id, Object.fromEntries(Object.entries(body).filter(([k]) => !ATLAS_LOCAL_ONLY_FIELDS.includes(k as never))), opts);
  const engine = new SyncEngine({ folder, client });
  await client.createElement('character', { id: C, type: 'character', name: 'Marit' } as never);
  await client.createElement('narrative', { id: S, type: 'narrative', subtype: 'knowledge', name: 'The debt', story: ['* one\n* two\n\nMarit owes.', 'He owes her.\r\n\r\nMarit.\r\n', ''][r(3)] } as never);
  await engine.syncNow();
  const list = async () => patchSlice('data', { elements: await folder.listElements(), loading: false } as never);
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
  window.location.hash = knowledgeHash(W, S);
  const mount = async (): Promise<() => void> => {
    document.body.innerHTML = '';
    const un = mountKnowledgeRoom(document.body.appendChild(document.createElement('div')), toastManager);
    await list();
    await vi.dynamicImportSettled();
    await pass(10);
    return un;
  };
  let unmount = await mount();

  const held = async (): Promise<string> => String((await folder.getElement(S))!.story ?? '');
  const kept = () => localStorage.getItem(`atlas_scene_waits_${W}:${S}`);
  const inEditor = () => shown()?.editor.getText() ?? '';
  const live = new Set<string>();
  const trail: string[] = [];
  let n = 0;
  let wrong: string | null = null;

  /** Somebody else's words, by their own hand over what stood where they wrote. */
  const theirs = (was: string): { story: string; word: string; whole: boolean } => {
    const word = `t${++n}z`;
    const whole = r(3) === 0;
    return { story: whole ? `Marit ${word}` : `${was} ${word}`, word, whole };
  };
  /** What stands in the folder now is theirs, so what they took out of it is gone by their hand. */
  const arrived = async (was: string, t: { story: string; word: string; whole: boolean }): Promise<boolean> => {
    if (await held() !== t.story) return false;
    if (t.whole) for (const x of tokens(was)) live.delete(x);
    live.add(t.word);
    return true;
  };

  for (let i = 0; i < 28 && !wrong; i++) {
    const k = r(16);
    slow = r(5) === 0 ? 100 + r(500) : 0;
    let did = '-';
    if (k <= 4) {
      const ed = shown()?.editor;
      if (ed) {
        did = `m${++n}z`;
        live.add(did);
        ed.commands.insertContentAt(ed.state.doc.content.size - 1, ` Marit ${did}`);
      }
    } else if (k === 5 || k === 6) {
      const away = !window.location.hash.includes(S);
      did = away ? 'back' : 'leave';
      // What stands there to be copied goes as the entry is left, which is said over it: letters typed on a slow disk
      // between the press and the new text are in it too.
      const goes = tokens(quote('writing-mine'));
      window.location.hash = knowledgeHash(W, away ? S : undefined);
      await pass(r(2) ? 10 : 400);
      if (!away) {
        await pass(1500);
        if (kept()) met.waited++;
        const stays = new Set([...tokens(await held()), ...tokens(kept())]);
        for (const x of goes) if (!stays.has(x)) live.delete(x);
      }
    } else if (k === 7) { did = 'drawn again'; unmount(); unmount = await mount(); }
    else if (k === 8 || k === 9) {
      // A round of the engine, with a colleague's text online: where the folder has unsent words of its own, the engine decides.
      const was = await held();
      const t = theirs(String(client.__server_get('narrative', S)!.story ?? ''));
      client.__server_mutate('narrative', S, { story: t.story });
      await engine.pullNow();
      did = `pull ${t.word}${await arrived(was, t) ? '' : ', the folder keeps its own'}`;
      if (r(2)) await list();
    } else if (k === 10) {
      const was = await held();
      const t = theirs(was);
      await folder.updateElement(S, { story: t.story } as never);
      await arrived(was, t);
      did = `disk ${t.word}`;
      if (r(2)) await list();
    } else if (k === 11) { did = 'sync'; void engine.syncNow().then(list); }
    else if (k === 12) { did = 'who knows it, and a rename'; await folder.updateElement(C, { name: r(2) ? 'Marit' : 'Marta' } as never); await folder.updateElement(S, { narrator: r(2) ? C : null } as never); await list(); }
    else if (k === 13) { refuse = refuse === 'all' ? 'no' : (['once', 'late', 'all'] as const)[r(3)]; did = `refuse ${refuse}`; }
    else if (press('theirs-mine')) {
      if (r(2)) {
        did = 'Save mine';
        met.mine++;
        const mine = tokens(inEditor());
        for (const x of tokens(quote('writing-theirs'))) if (!mine.has(x)) live.delete(x);
        press('theirs-mine')!.click();
      } else { did = 'Keep theirs'; met.theirs++; press('theirs-keep')!.click(); }
    } else { const again = offered.filter(a => /again|retry/i.test(a.label)).pop(); if (again) { did = 'retry'; void again.run(); } }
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
      const have = tokens([await held(), inEditor(), quote('writing-theirs'), quote('writing-mine'), kept()].join('\n'));
      const lost = [...live].filter(x => !have.has(x));
      const apart = (a: string, b: string): boolean => [...tokens(a)].sort().join() !== [...tokens(b)].sort().join();
      if (lost.length > 0) wrong = `lost ${lost.join(', ')}: folder "${await held()}", editor "${inEditor()}", kept ${kept()}`;
      else if (shown() && !press('theirs-mine') && refuse === 'no' && !kept() && apart(await held(), inEditor())) wrong = `the folder and the editor part, and nothing is offered: "${await held()}", "${inEditor()}"`;
    }
  }
  if (!wrong) {
    [refuse, slow] = ['no', 0];
    if (!shown()) { window.location.hash = knowledgeHash(W, S); await pass(700); }
    for (let i = 0; i < 4; i++) {
      const again = offered.filter(a => /again|retry/i.test(a.label)).pop();
      if (press('theirs-mine')) press('theirs-mine')!.click(); else void again?.run();
      await pass(WAIT * 3);
    }
    const [a, b] = [[...tokens(await held())].sort().join(), [...tokens(inEditor())].sort().join()];
    if (a !== b || press('theirs-mine')) wrong = `pressed, and the folder still has another text: "${await held()}", "${inEditor()}"`;
  }
  unmount();
  await pass(1500);
  return wrong && `seed ${from}: ${wrong}\n  ${trail.slice(process.env.ENTRY_SEED ? 0 : -9).join(' > ')}`;
}

describe('an open entry at work', () => {
  it(`loses nothing anybody wrote (seeds ${SEED} to ${SEED + WALKS - 1})`, async () => {
    const wrong: string[] = [];
    for (let w = 0; w < WALKS; w++) {
      const what = await walk(SEED + w);
      if (what) wrong.push(what);
    }
    expect(wrong).toEqual([]);
    // The walk went where it was sent.
    if (WALKS >= 60) for (const [what, times] of Object.entries(met)) expect(times, what).toBeGreaterThan(5);
  }, 200_000);
});
