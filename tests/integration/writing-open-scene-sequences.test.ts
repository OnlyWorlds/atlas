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
 * At its end what is offered is pressed, and the folder must hold the editor's text: no state is a dead end.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Editor } from '@tiptap/core';
import { setActiveStore } from '../../src/core/active-store';
import { writingHash } from '../../src/core/router';
import { forgetRecordsForTests, writeStoryOver } from '../../src/core/scene-record';
import { patchSlice } from '../../src/core/state';
import { defaultRegistry, type WorldRegistryEntry } from '../../src/core/types';
import { mountWritingWorkspace, resetWritingWorkspaceMemory } from '../../src/middle/writing-workspace';
import { toastManager } from '../../src/ui/toast-manager';
import { MockFolderStore } from '../fixtures/mock-folder-store';

const W = 'w-sequences';
const S = '0192a000-0000-7000-8000-000000000e01';
const WAIT = 200;
const LONG = Number(process.env.SCENE_WALKS ?? 100);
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
        await writeStoryOver(folder, W, S, [text], { story: linked });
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
