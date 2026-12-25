/**
 * The desktop app: random sequences of presses over drives that fall silent, answer, and fail, some of them
 * after the line that says a drive is waited for (law 207, law 208). Whatever the order, no two worlds mix,
 * nobody is moved without a press, no line and no mark is left over, the newest press is never dropped
 * without a word, and no world leaves the list. Seeded: a failure names its seed and its steps. More:
 * `WALK_SEQUENCES=2000 WALK_SEED=7 npx vitest run tests/integration/silent-drive.walk.test.ts`.
 *
 * A drive falls silent only between opens here: one that does in the middle of an open holds the chain.
 */
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { setFakeFsJitter } from '../fixtures/fake-fs';
import { FakeShell, installFakeShell } from '../fixtures/fake-shell';
import { chainAsItStands, pickPending } from '../../src/core/activation-chain';
import { clearParkedStores, getActiveStore, setActiveStore } from '../../src/core/active-store';
import { HANDLE_VAULT_DB, HANDLE_VAULT_STORE } from '../../src/core/constants';
import { setDriveWaitsForTests } from '../../src/core/drive-first';
import { getState, patchSlice } from '../../src/core/state';
import { defaultRegistry } from '../../src/core/types';
import { idbPut, openDb } from '../../src/store/idb';
import { ToastManager } from '../../src/ui/toast-manager';

const SEQUENCES = Number(process.env.WALK_SEQUENCES ?? 18), SEED = Number(process.env.WALK_SEED ?? 1);
const LINE = 30;
const NAMES = ['Harrow', 'Marshland', 'Fen'];
const ID = NAMES.map((_, i) => `0190aaaa-0000-7000-8000-00000000000${i + 1}`);
const EL = NAMES.map((_, i) => `0190bbbb-0000-7000-8000-00000000000${i + 1}`);
const sleep = (ms: number) => new Promise<void>(r => { setTimeout(r, ms); });
const said = (): string[] => [...document.querySelectorAll('#toast-container .ow-toast-message')].map(e => e.textContent ?? '');
const open = (): string | null => getState().active?.worldId ?? null;
const nameOf = (id: string | null): string => (id === null ? 'none' : NAMES[ID.indexOf(id)]);

let sidebar: typeof import('../../src/sidebar/worlds-sidebar');
beforeAll(async () => {
  vi.stubEnv('VITE_ATLAS_SHELL', '1');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  installFakeShell(new FakeShell());
  sidebar = await import('../../src/sidebar/worlds-sidebar');
  setDriveWaitsForTests({ mark: 8, line: LINE });
}, 120_000);
afterAll(() => { setDriveWaitsForTests(null); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** One sequence: its steps, and what was wrong. */
async function walk(seed: number): Promise<{ steps: string[]; wrong: string[] }> {
  const r = random(seed), some = (n: number): number => Math.floor(r() * n);
  const steps: string[] = [], wrong: string[] = [];
  localStorage.clear();
  const shell = new FakeShell();
  installFakeShell(shell);
  document.body.innerHTML = '<div id="side"></div><div id="toast-container"></div>';
  const toasts = new ToastManager();
  toasts.init();
  setActiveStore(null);
  clearParkedStores();
  patchSlice('active', null);
  patchSlice('data', { elements: [] });
  const conn = await openDb(HANDLE_VAULT_DB, 1, [{ name: HANDLE_VAULT_STORE }]);
  const worlds = [];
  for (const [i, name] of NAMES.entries()) {
    const { dir, vaultToken } = shell.folder(name);
    dir.put('world.json', JSON.stringify({ id: ID[i], name }));
    dir.put(`elements/character/someone--${EL[i].slice(-8)}.json`, JSON.stringify({ id: EL[i], type: 'character', name: `Someone of ${name}` }));
    await idbPut(conn, HANDLE_VAULT_STORE, vaultToken, `world-${ID[i]}`);
    worlds.push({ id: ID[i], name, state: 'local-only', folder: { handle_key: `world-${ID[i]}`, folder_name: name } });
  }
  conn.close();
  patchSlice('registry', { ...defaultRegistry(), worlds } as never);
  window.location.hash = '#/';
  const unmount = sidebar.mountWorldsBody({ content: document.getElementById('side')!, toasts });

  const silent = new Set<number>(), pressed = new Set<string>(), picks: Array<{ i: number; over: Promise<unknown> }> = [];
  let last: string | null = null;
  const press = (i: number, start = false): void => {
    last = ID[i];
    pressed.add(ID[i]);
    if (start) window.location.hash = `#/w/${ID[i]}`;
    picks.push({ i, over: sidebar.activateWorld(ID[i], toasts, start ? { silent: true, preserveSelection: true, permissionMode: 'query', sayLockHeld: true } : {}) });
  };
  /** Eight seconds, told off in short sleeps: a machine that stands still for three (a runner did, PR 231) uses up one of them, not the wait. */
  const patience = async (): Promise<void> => { for (let n = 0; n < 80; n++) await sleep(100); };
  const inTime = async (what: Promise<unknown>, else_: string): Promise<void> => {
    if (!await Promise.race([what.then(() => true), patience().then(() => false)]) && !wrong.includes(else_)) wrong.push(else_);
  };
  /** Every open is over but those that wait for a silent drive. */
  const quiet = async (): Promise<void> => {
    await inTime(Promise.all(picks.filter(p => !silent.has(p.i)).map(p => p.over)), 'an open never ended');
    for (let n = 0; n < 3; n++) { await inTime(chainAsItStands(), 'the chain is held'); await sleep(2); }
  };
  const check = (when: string): void => {
    const id = open(), { data, registry } = getState();
    const no = (what: string): void => { wrong.push(`${what} (${when})`); };
    if (id && !pressed.has(id)) no(`moved to ${nameOf(id)} without a press`);
    if (id && !data.loading && data.elements.some(e => e.id !== EL[ID.indexOf(id)])) no(`${nameOf(id)} shows another world's elements`);
    if (said().filter(l => l.startsWith('Waiting for')).length > 1) no('two lines say that a drive is waited for');
    if (registry.worlds.length !== NAMES.length) no('a world left the list');
  };
  /** What stands wrong once all has settled. A busy machine settles later, so it is asked again until nothing is wrong, for up to five seconds. */
  const settled = async (when: string): Promise<void> => {
    check(when);
    for (let n = 0; ; n++) {
      const now = unsettled(when);
      if (now.length === 0) return;
      if (n === 200) { wrong.push(...now); return; }
      await sleep(25);
    }
  };
  const unsettled = (when: string): string[] => {
    const found: string[] = [];
    const id = open(), { data, waitingDrive } = getState(), lines = said();
    const no = (what: string): void => { found.push(`${what} (${when})`); };
    if (data.loading) no('loading for good');
    if (!!id !== !!getActiveStore()) no('a store without its world, or a world without its store');
    if (id && !window.location.hash.includes(id)) no(`the address names another world than ${nameOf(id)}`);
    if (id && data.elements.length !== 1) no(`${nameOf(id)} shows ${data.elements.length} elements`);
    if (!pickPending() && (waitingDrive || lines.some(l => l.startsWith('Waiting for')))) no('said to wait, and nothing waits');
    // the lines that stand until something ends them; others go by themselves
    if (id && lines.some(l => l.includes(`"${nameOf(id)}"`) && /^(Waiting for|The drive that holds|Atlas cannot find)/.test(l))) no(`a line about ${nameOf(id)}, which is open: ${lines}`);
    if (last && id !== last && waitingDrive !== last && !lines.some(l => l.includes(`"${nameOf(last)}"`) || l.includes('opening this world'))) no(`the newest press, ${nameOf(last)}, has no word: ${lines}`);
    return found;
  };

  if (r() < 0.4) {
    const i = some(3);
    if (r() < 0.6) { shell.silence(NAMES[i]); silent.add(i); }
    steps.push(`start in ${NAMES[i]}${silent.has(i) ? ', silent' : ''}`);
    press(i, true);
  }
  if (r() < 0.4) { steps.push('slow disks'); setFakeFsJitter(() => sleep(r() * 3)); }
  for (let n = 6 + some(6); n > 0; n--) {
    const op = r(), i = silent.size && r() < 0.5 ? [...silent][some(silent.size)] : some(3);
    if (op < 0.35) { steps.push(`press ${NAMES[i]}`); press(i); }
    else if (op < 0.6) {
      await quiet();
      if (ID[i] !== open() && !silent.has(i)) {
        shell.silence(NAMES[i]);
        silent.add(i);
        // often pressed behind another one that opens meanwhile
        const behind = r() < 0.4 ? some(3) : i;
        if (behind !== i && !silent.has(behind)) press(behind);
        if (r() < 0.8) press(i);
        steps.push(`${NAMES[i]} silent${last === ID[i] ? `, pressed${behind !== i ? ` behind ${NAMES[behind]}` : ''}` : ''}`);
      }
    } else if (op < 0.75) { shell.answer(NAMES[i]); silent.delete(i); steps.push(`${NAMES[i]} answers`); }
    else if (op < 0.93) {
      if (ID[i] !== open() && silent.has(i)) {
        const error = ['UnreachableError', 'UnreachableError', 'UnknownError', 'NotAllowedError', 'NotFoundError'][some(5)];
        const late = r() < 0.6;
        if (late) { shell.answer(NAMES[i]); await quiet(); shell.failLater(NAMES[i], error, LINE + 20); } else shell.fail(NAMES[i], error);
        silent.delete(i);
        if (late || r() < 0.5) press(i);
        steps.push(`${NAMES[i]} fails${late ? ' late' : ''}${last === ID[i] ? ', pressed' : ''}: ${error}`);
      }
    } else {
      const it = [...document.querySelectorAll<HTMLElement>('.ow-toast-action')].find(b => ['Open it', 'Try again', 'Retry now'].includes(b.textContent ?? ''));
      const of = NAMES.findIndex(name => it?.closest('.ow-toast')?.textContent?.includes(`"${name}"`));
      if (it && of >= 0) { steps.push(`${it.textContent}: ${NAMES[of]}`); last = ID[of]; pressed.add(ID[of]); it.click(); }
    }
    await sleep([0, 0, 3, 15, LINE + 30][some(5)]);
    check(steps[steps.length - 1] ?? 'nothing yet');
  }
  await sleep(LINE * 2 + 40);
  setFakeFsJitter(null);
  await quiet();
  await settled('the silent ones still silent');
  shell.answerAll();
  silent.clear();
  await sleep(LINE + 30);
  await quiet();
  if (pickPending()) wrong.push('a pick never ended');
  await settled('all answered');
  unmount();
  return { steps, wrong };
}

it(`${SEQUENCES} random sequences`, async () => {
  const bad: string[] = [];
  for (let n = 0; n < SEQUENCES; n++) {
    const seed = SEED * 100_000 + n;
    const { steps, wrong } = await walk(seed);
    if (wrong.length) bad.push(`seed ${seed}: ${steps.join(' · ')}\n    ${wrong.join('\n    ')}`);
  }
  expect(bad.join('\n')).toBe('');
}, 60_000 + SEQUENCES * 1_000);
