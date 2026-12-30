/**
 * The open scene over every sequence of three of what can happen to it (1.152.1): a colleague's text arrives, a save
 * is refused, a letter, a letter taken back, Save mine, Keep theirs, the scene left and opened again. After each,
 *
 *   - the folder holds what stands in the editor, or a choice stands, or a save was refused and can be tried again;
 *     "Saved" is said only in the first case;
 *   - every text typed or received is on a surface or in the browser's storage, unless a press gave it up, its own
 *     writer wrote over it, or the scene was left after the press that said it would go.
 *
 * Each sequence runs three times: with a pause after every step; as fast as hands go; and with the world's list read
 * back only at the end, so that a colleague's text is met in the file first. The last two are judged once it is quiet.
 * And, since a choice takes two steps to come, twice more from a scene where one stands.
 * Longer ones, seven steps from a fixed seed, reach what three can't: a "Retry now" that has stood since long before.
 * They have two steps more: a save that reaches the file and is answered with an error all the same, and the story
 * changed by another road of Atlas (links over many narratives) while the scene is left.
 * Then people at work over the sync engine, from fixed seeds: alone, with a colleague, and with saves refused, every
 * typed word a token that must be somewhere. Alone, nobody is ever asked, nor told of a change from elsewhere.
 * At a sequence's end what is offered is pressed, and the folder must hold the editor's text: no state is a dead end.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Editor } from '@tiptap/core';
import { setActiveStore } from '../../src/core/active-store';
import { writingHash } from '../../src/core/router';
import { forgetRecordsForTests, writeStoryOver } from '../../src/core/scene-record';
import { getState, patchSlice } from '../../src/core/state';
import { defaultRegistry, type WorldRegistryEntry } from '../../src/core/types';
import { ATLAS_LOCAL_ONLY_FIELDS } from '../../src/core/constants';
import { persistFieldPatch } from '../../src/middle/element-detail-fields';
import { bulkLinkNarratives } from '../../src/middle/writing-bulk-link';
import { mountWritingWorkspace, resetWritingWorkspaceMemory } from '../../src/middle/writing-workspace';
import { SyncEngine } from '../../src/sync/sync-engine';
import { toastManager } from '../../src/ui/toast-manager';
import { FakeOwApiClient } from '../fixtures/fake-ow-client';
import { MonotonicClock } from '../fixtures/monotonic-clock';
import { MockFolderStore } from '../fixtures/mock-folder-store';

const W = 'w-sequences';
const S = '0192a000-0000-7000-8000-000000000e01';
const WAIT = 200;
const LONG = Number(process.env.SCENE_WALKS ?? 50);
const STEPS = ['theirs arrives', 'a save is refused', 'a letter', 'a letter taken back', 'Save mine', 'Keep theirs', 'left and returned'] as const;
const MORE = [...STEPS, 'a save lands and says it failed', 'left, linked from beside and returned'] as const;
type Step = typeof MORE[number];
const WAYS = { paused: '', fast: ', as fast as hands go', unlisted: ', the list read back late', 'choice, paused': ', from a choice', 'choice, fast': ', from a choice, as fast as hands go' };
type Way = keyof typeof WAYS;

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const editor = (): Editor => (document.querySelector('.ProseMirror') as unknown as { editor: Editor }).editor;
const quote = (role: string): string | null => document.querySelector(`[data-role="${role}"] .atlas-writing-notice-text`)?.textContent ?? null;
const press = (act: string) => document.querySelector<HTMLButtonElement>(`[data-action="${act}"]`);

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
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

/** One sequence; what went wrong in it, or null. */
async function walk(steps: readonly Step[], way: Way): Promise<string | null> {
  const [fast, paused] = [way.endsWith('fast'), way.endsWith('paused')];
  localStorage.clear();
  forgetRecordsForTests();
  resetWritingWorkspaceMemory();
  document.body.innerHTML = '';
  const folder = new MockFolderStore();
  await folder.open(null);
  await folder.createElementVerbatim('narrative' as never, { id: S, type: 'narrative', name: 'The crossing', story: 'The ferry left.' } as never);
  const list = async () => patchSlice('data', { elements: await folder.listElements(), loading: false } as never);
  const held = async () => String((await folder.getElement(S))!.story);
  let refuse = false;
  let lie = false;
  let retry: (() => void) | null = null;
  const real = folder.updateElementWith.bind(folder);
  folder.updateElementWith = async (id, m) => {
    let lied = false;
    const now = await real(id, was => {
      const patch = m(was);
      if (patch && refuse) { refuse = false; throw new Error('disk full'); }
      if (patch) { retry = null; lied = lie; lie = false; }
      return patch;
    });
    if (lied) throw new Error('the disk went away');
    return now;
  };
  vi.spyOn(toastManager, 'info').mockImplementation(() => {});
  vi.spyOn(toastManager, 'show').mockImplementation((_m, _k, _ms, o) => { retry = (o?.actions?.find(a => /again|retry/i.test(a.label))?.run as () => void) ?? retry; });
  setActiveStore(folder as never);
  patchSlice('registry', { ...defaultRegistry(), sync_debounce_ms: WAIT, worlds: [{ id: W, name: 'W', state: 'local-only' } as unknown as WorldRegistryEntry] });
  patchSlice('active', { worldId: W, meta: { id: W, name: 'W' } } as never);
  await list();
  window.location.hash = writingHash(W, S);
  const mount = () => mountWritingWorkspace(document.body.appendChild(document.createElement('div')));
  let unmount = mount();
  await pass(5);

  // What must not be lost: the last text I typed, a colleague's last, and those I gave up and may still copy.
  let mine: string | null = null;
  let theirs: string | null = null;
  let given: string[] = [];
  let before: Array<{ text: string; mine: string | null }> = [];
  const over = new Set<string | null>();
  let n = 0;

  const act = async (step: Step, listed = way !== 'unlisted'): Promise<void> => {
    const stood = editor().getText();
    if (step === 'theirs arrives') {
      // One that was in the folder has been written over by its next hand: there is no more to keep.
      over.add(await held());
      if (over.has(mine)) mine = null;
      theirs = `Theirs ${++n}.`;
      await folder.updateElement(S, { story: theirs } as never);
      if (listed) await list();
    } else if (step === 'a save is refused') refuse = true;
    else if (step === 'a save lands and says it failed') lie = true;
    else if (step === 'a letter') {
      if (stood === theirs) theirs = null; // written on, by a person who sees it
      before.push({ text: stood, mine });
      editor().commands.insertContentAt(editor().state.doc.content.size - 1, ` Mine ${++n}.`);
      mine = editor().getText();
    } else if (step === 'a letter taken back') {
      const was = before.pop();
      if (was === undefined || !stood.startsWith(was.text)) return;
      editor().commands.setContent(was.text, { emitUpdate: true });
      mine = over.has(was.mine) ? null : was.mine;
    } else if (step === 'Save mine') {
      const shown = quote('writing-theirs');
      if (shown === null) return;
      if (shown === theirs) theirs = null;
      mine = stood;
      press('theirs-mine')!.click();
    } else if (step === 'Keep theirs') {
      if (!press('theirs-keep')) return;
      given.push(stood);
      mine = null;
      before = [];
      press('theirs-keep')!.click();
    } else {
      unmount();
      document.body.innerHTML = '';
      await pass(fast ? 1 : 300);
      if (step !== 'left and returned') {
        [refuse, lie] = [false, false];
        const text = await held();
        const linked = `${text} Linked ${++n}.`;
        await writeStoryOver(folder, W, S, text, { story: linked });
        // Mine in the file goes on in it; beside one that waits, it is a text to be asked about, whoever wrote it.
        if (mine === text) mine = linked; else theirs = linked;
        await list();
      }
      unmount = mount();
      given = [];
      before = [];
    }
  };
  const judge = async (): Promise<string | null> => {
    const [file, text, shown, copyable, kept] = [await held(), editor().getText(), quote('writing-theirs'), quote('writing-mine') ?? '', localStorage.getItem(`atlas_scene_waits_${W}:${S}`) ?? ''];
    const all = JSON.stringify({ file, text, shown, copyable, kept });
    if (shown === null && file !== text && !retry) return `the folder has another text than the editor, and nothing is offered: ${all}`;
    if (shown !== null && !(press('theirs-mine') && press('theirs-keep'))) return `a choice without its presses: ${all}`;
    if (document.querySelector('[data-role="writing-saved"]')?.textContent && file !== text) return `"Saved" over a text that is not: ${all}`;
    if (mine !== null && ![file, text].includes(mine) && !copyable.includes(mine) && !kept.includes(JSON.stringify(mine))) return `mine is gone, "${mine}": ${all}`;
    // Mine that is in no file outlives the page.
    if (mine !== null && file !== mine && !kept.includes(JSON.stringify(mine))) return `mine is in no store, "${mine}": ${all}`;
    if (theirs !== null && ![file, text, shown].includes(theirs)) return `theirs is gone, "${theirs}": ${all}`;
    const lost = given.find(g => !copyable.includes(g) || !kept.includes(JSON.stringify(g)));
    return lost === undefined ? null : `a text given up can't be copied, "${lost}": ${all}`;
  };

  let wrong: string | null = null;
  if (way.startsWith('choice')) {
    await act('theirs arrives', false);
    await act('a letter');
    await pass(WAIT * 2);
    if (quote('writing-theirs') !== theirs) wrong = 'no choice to begin with';
  }
  for (const [i, step] of steps.entries()) {
    if (wrong) break;
    await act(step);
    await pass(fast ? 1 : WAIT * 2);
    if (paused) wrong = await judge();
    if (wrong) { wrong = `after step ${i + 1}: ${wrong}`; break; }
  }
  if (!wrong) {
    await list();
    await pass(WAIT * 4);
    wrong = await judge();
    [refuse, lie] = [false, false];
    // There is always something to press, and it does what it says.
    if (!wrong) {
      for (let i = 0; i < 3 && (press('theirs-mine') || retry); i++) {
        if (press('theirs-mine')) press('theirs-mine')!.click(); else { const r = retry as (() => void) | null; retry = null; r?.(); }
        await pass(WAIT * 2);
      }
      if (await held() !== editor().getText() || quote('writing-theirs') !== null) wrong = `pressed, and the folder still has another text: "${await held()}", "${editor().getText()}"`;
    }
  }
  unmount();
  await pass(WAIT * 3);
  return wrong && `${steps.join(' > ')}${WAYS[way]}: ${wrong}`;
}

describe('every sequence of three', () => {
  for (const way of Object.keys(WAYS) as Way[]) {
    for (const first of STEPS) {
      it(`${first}, and two more${WAYS[way]}`, async () => {
        const wrong: string[] = [];
        for (const second of STEPS) for (const third of STEPS) {
          const w = await walk([first, second, third], way);
          if (w) wrong.push(w);
        }
        expect(wrong).toEqual([]);
      }, 60_000);
    }
  }
});

describe('longer ones', () => {
  for (const way of Object.keys(WAYS) as Way[]) {
    it(`seven steps${WAYS[way]}`, async () => {
      let seed = 12345;
      const next = (): Step => { seed = (seed * 1103515245 + 12345) % 2147483648; return MORE[Math.floor(seed / 65536) % MORE.length]; };
      const wrong: string[] = [];
      for (let i = 0; i < LONG; i++) {
        const w = await walk(Array.from({ length: 7 }, next), way);
        if (w) wrong.push(w);
      }
      expect(wrong).toEqual([]);
    }, 200_000);
  }
});

const C = '0192a000-0000-7000-8000-000000000e02';
type Company = 'alone' | 'with a colleague' | 'with a colleague and refused saves';

/** One person at work for 28 steps, from a seed; what went wrong, or null. */
async function atWork(w: number, company: Company): Promise<string | null> {
  const alone = company === 'alone';
  let seed = 1000 + w;
  const r = (n: number): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
  localStorage.clear();
  forgetRecordsForTests();
  resetWritingWorkspaceMemory();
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
  await client.createElement('narrative', { id: S, type: 'narrative', name: 'The crossing', supertype: 'Scene', story: ['* one\n* two\n\nMarit left.', 'The ferry left.\r\n\r\nMarit.\r\n', 'Start.'][r(3)] } as never);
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
  window.location.hash = writingHash(W, S);
  const mount = async () => { document.body.innerHTML = ''; const un = mountWritingWorkspace(document.body.appendChild(document.createElement('div'))); await pass(10); return un; };
  let unmount: (() => void) | null = await mount();
  await pass(300);

  const tokens = (text: unknown): Set<string> => new Set(String(text ?? '').match(/\b[mt]\d+z/g) ?? []);
  const held = async () => String((await folder.getElement(S))!.story);
  const kept = () => localStorage.getItem(`atlas_scene_waits_${W}:${S}`);
  const inEditor = () => (document.querySelector('.ProseMirror') ? editor().getText() : '');
  const live = new Set<string>();
  const trail: string[] = [];
  const given: string[] = [];
  let n = 0;
  let wrong: string | null = null;
  for (let i = 0; i < 28 && !wrong; i++) {
    const k = r(alone ? 12 : 16);
    slow = r(5) === 0 ? 100 + r(500) : 0;
    let did = '';
    if (k <= 3) {
      if (inEditor() || document.querySelector('.ProseMirror')) {
        did = `m${++n}z`;
        live.add(did);
        editor().commands.insertContentAt(editor().state.doc.content.size - 1, ` Marit ${did}`);
      }
    } else if (k === 4) {
      did = unmount ? 'leave' : 'enter';
      if (unmount) { unmount(); unmount = null; document.body.innerHTML = ''; await pass(r(2) ? 10 : 400); } else unmount = await mount();
    } else if (k === 5) { did = 'sync'; void engine.syncNow().then(list); }
    else if (k === 6) { did = 'link'; void bulkLinkNarratives([S], r(2) ? 'link' : 'unlink').catch(() => {}); }
    else if (k === 7) { did = 'rename'; await folder.updateElement(C, { name: r(2) ? 'Marit' : 'Marta' } as never); await list(); }
    else if (k === 8 && !unmount) {
      await pass(400);
      const scene = getState().data.elements.find(e => e.id === S)!;
      const word = `m${++n}z`;
      const before = offered.length;
      let failed = false;
      await Promise.all([persistFieldPatch(scene, 'story', `${String(scene.story)} ${word}`).catch(() => { failed = true; }), pass(1500)]);
      if (failed || offered.slice(before).some(a => a.label === 'Copy my text')) did = `page, refused ${word}`; else { did = `page ${word}`; live.add(word); }
    } else if (k === 9) { did = 'list'; await list(); }
    else if (k === 10) { if (unmount) { did = 'drawn again'; unmount(); unmount = await mount(); } }
    else if (k === 11) { const again = offered.filter(a => /again|retry/i.test(a.label)).pop(); if (again && !alone) { did = 'retry'; void again.run(); } }
    else if (k === 12 || k === 13) {
      const was = await held();
      const word = `t${++n}z`;
      const whole = r(3) === 0;
      did = `${whole ? 'theirs instead' : 'theirs added'} ${word}`;
      if (whole) for (const x of tokens(was)) live.delete(x);
      await folder.updateElement(S, { story: whole ? `Marit ${word}` : `${was} ${word}` } as never);
      live.add(word);
      if (r(2)) await list();
    } else if (k === 14 && company === 'with a colleague and refused saves') { refuse = refuse === 'all' ? 'no' : (['once', 'late', 'all'] as const)[r(3)]; did = `refuse ${refuse}`; }
    else if (k >= 14 && press('theirs-mine')) {
      if (r(2)) {
        did = 'Save mine';
        const mine = tokens(inEditor());
        for (const x of tokens(quote('writing-theirs'))) if (!mine.has(x)) live.delete(x);
        press('theirs-mine')!.click();
      } else { did = 'Keep theirs'; given.push(inEditor()); press('theirs-keep')!.click(); }
    }
    const gap = [5, 60, 260, 700][r(4)];
    await pass(gap);
    trail.push(`${did || '-'}${slow ? ` slow ${slow}` : ''} +${gap}`);
    if (alone && quote('writing-theirs') !== null) wrong = `asked, though alone: ${quote('writing-theirs')}`;
    if (alone && document.querySelector('[data-role="writing-notice"]')) wrong = 'told of a change from elsewhere, though alone';
    if (did === 'leave') {
      await pass(1500);
      const stays = new Set([...tokens(await held()), ...tokens(kept())]);
      for (const x of tokens(given.splice(0).join(' '))) if (!stays.has(x)) live.delete(x);
    }
    if (!wrong && (i % 3 === 2 || i === 27)) {
      slow = 0;
      await pass(3000);
      await list();
      await pass(700);
      const have = tokens([await held(), inEditor(), quote('writing-theirs'), quote('writing-mine'), kept()].join('\n'));
      const lost = [...live].filter(x => !have.has(x));
      const apart = (a: string, b: string): boolean => [...tokens(a)].sort().join() !== [...tokens(b)].sort().join();
      if (lost.length > 0) wrong = `lost ${lost.join(', ')}: folder "${await held()}", editor "${inEditor()}", kept ${kept()}`;
      else if (document.querySelector('.ProseMirror') && !press('theirs-mine') && refuse === 'no' && !kept() && apart(await held(), inEditor())) wrong = `the folder and the editor part, and nothing is offered: "${await held()}", "${inEditor()}"`;
    }
  }
  unmount?.();
  await pass(1500);
  return wrong && `walk ${w}: ${wrong}\n  ${trail.slice(-9).join(' > ')}`;
}

describe('people at work', () => {
  const WALKS = Number(process.env.SCENE_WORK ?? 60);
  for (const company of ['alone', 'with a colleague', 'with a colleague and refused saves'] as const) {
    it(company, async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      vi.spyOn(console, 'info').mockImplementation(() => {});
      vi.spyOn(console, 'log').mockImplementation(() => {});
      const wrong: string[] = [];
      // The two that once told a person alone of their own link are walked whatever the number.
      for (const w of new Set([...Array(WALKS).keys(), ...(company === 'alone' ? [50, 180] : [])])) {
        const what = await atWork(w, company);
        if (what) wrong.push(what);
      }
      expect(wrong).toEqual([]);
    }, 200_000);
  }
});
