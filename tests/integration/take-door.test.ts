/**
 * The take door (`setup/take-door.ts`): a world handed over in Atlas's own
 * link. Refusals are the door's own sentences, about a link, and keep nothing
 * (a broken or too-long link, a world that does not read, a 1004:1 zip past
 * the take's limits, the tour). Then one question, the world's name cut by
 * code points and set as text: the where-question with a folder picker, a
 * card without one whose Open asks the browser to keep worlds inside its own
 * click. A put-down is said; a second take replaces the first, said. Only an
 * answer reaches the bytes door, with the take's limits and `fresh`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { patchSlice } from '../../src/core/state';
import { defaultRegistry } from '../../src/core/types';
import { TOUR_STARTED_EVENT } from '../../src/tour/tour-flag';
import type { ToastManager } from '../../src/ui/toast-manager';
import type { CapturedTake } from '../../src/core/take-capture';
import { takeName } from '../../src/core/take-capture';

const openWorldBytes = vi.fn(async (..._a: unknown[]) => {});
vi.mock('../../src/ui/open-world-file', () => ({
  openWorldBytes: (...a: unknown[]) => openWorldBytes(...a),
  TAKE_WORDS: { doing: 'take words' },
}));
let storage: 'ok' | 'full' | 'absent' = 'ok';
vi.mock('../../src/core/capabilities', async (orig) => ({
  ...(await orig<typeof import('../../src/core/capabilities')>()),
  opfsStatus: async () => storage,
}));

const {
  runTake, TAKE_LIMITS, TAKE_MALFORMED_LINE, TAKE_TOO_BIG_LINE, TAKE_UNREADABLE_LINE, TAKE_TOUR_LINE,
  takeAskLine, takeCardLine, takePutDownLine, takeReplacedLine,
} = await import('../../src/setup/take-door');

const j = (v: unknown) => JSON.stringify(v, null, 2) + '\n';
const WID = '0192a000-aaaa-7bbb-8ccc-000000000001';
function b64u(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function worldZip(name = 'Hollow Reach'): Uint8Array {
  return zipSync({
    'w/world.json': strToU8(j({ id: WID, name })),
    'w/elements/character/ana--000000a1.json': strToU8(j({ id: '0192a000-aaaa-7bbb-8ccc-0000000000a1', name: 'Ana' })),
  });
}
const world = (bytes: Uint8Array): CapturedTake => ({ kind: 'world', payload: b64u(bytes) });

function fakeToasts() {
  return { info: vi.fn(), error: vi.fn(), success: vi.fn(), show: vi.fn() };
}
let toasts: ReturnType<typeof fakeToasts>;
const T = () => toasts as unknown as ToastManager;
const whereAsk = () => document.querySelector<HTMLElement>('[data-modal="where-ask"]');
const card = () => document.querySelector<HTMLElement>('[data-modal="take-ask"]');
const pickerOn = () => { (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker = () => undefined; };
const persist = vi.fn(() => new Promise<boolean>(() => {}));
/** Everything the door said, in order. */
const said = () => [...toasts.info.mock.calls, ...toasts.error.mock.calls].map(c => c[0] as string);

beforeEach(() => {
  toasts = fakeToasts();
  storage = 'ok';
  openWorldBytes.mockClear();
  persist.mockClear();
  (navigator as unknown as { storage: unknown }).storage = { persist };
  patchSlice('atlasRoot', null);
  patchSlice('registry', defaultRegistry());
  localStorage.clear();
  window.location.hash = '#/';
});
afterEach(() => {
  delete (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker;
  delete (navigator as unknown as { storage?: unknown }).storage;
  document.body.innerHTML = '';
});

describe('the take door refuses in its own words, keeping nothing', () => {
  it('a link the capture refused: not complete, or too long', async () => {
    await runTake({ kind: 'refused', why: 'malformed' }, T());
    await runTake({ kind: 'refused', why: 'too-long' }, T());
    expect(toasts.error.mock.calls.map(c => c[0])).toEqual([TAKE_MALFORMED_LINE, TAKE_TOO_BIG_LINE]);
    expect(openWorldBytes).not.toHaveBeenCalled();
  });

  it('a payload that is not a world: could not read', async () => {
    await runTake(world(strToU8('not a zip at all, just words')), T());
    await runTake(world(zipSync({ 'readme.txt': strToU8('hello') })), T());
    expect(toasts.error.mock.calls.map(c => c[0])).toEqual([TAKE_UNREADABLE_LINE, TAKE_UNREADABLE_LINE]);
    expect(whereAsk()).toBeNull();
    expect(card()).toBeNull();
    expect(openWorldBytes).not.toHaveBeenCalled();
  });

  it('a 1004:1 zip is refused by the take\'s limits before the question', async () => {
    const bomb = zipSync({
      'w/world.json': strToU8(j({ id: WID, name: 'Bomb' })),
      'w/elements/character/a--00000001.json': new Uint8Array(17 * 1024 * 1024).fill(0x61),
    }, { level: 9 });
    expect(bomb.length).toBeLessThan(40_000);
    await runTake(world(bomb), T());
    expect(toasts.error.mock.calls.map(c => c[0])).toEqual([TAKE_TOO_BIG_LINE]);
    expect(card()).toBeNull();
    expect(openWorldBytes).not.toHaveBeenCalled();
    expect(TAKE_LIMITS).toEqual({ maxBytes: 16 * 1024 * 1024, maxEntries: 5000 });
  });

  it('every sentence speaks of a link, never a file, and says it can be sent again', () => {
    for (const line of [TAKE_MALFORMED_LINE, TAKE_TOO_BIG_LINE, TAKE_UNREADABLE_LINE, TAKE_TOUR_LINE, takePutDownLine('W')]) {
      expect(line).toMatch(/link/);
      expect(line).not.toMatch(/\bfile\b/);
      expect(line).toMatch(/send it again from the page that made it/i);
      expect(line).not.toMatch(/\u2014/);
    }
  });

  it('during the tour it opens nothing and asks nothing', async () => {
    localStorage.setItem('atlas_tour_v1', JSON.stringify({ active: true }));
    pickerOn();
    await runTake(world(worldZip()), T());
    expect(toasts.info.mock.calls.map(c => c[0])).toEqual([TAKE_TOUR_LINE]);
    expect(whereAsk()).toBeNull();
    expect(openWorldBytes).not.toHaveBeenCalled();
  });

  it('a browser with no room for worlds is said, and nothing is asked', async () => {
    storage = 'absent';
    await runTake(world(worldZip()), T());
    expect(toasts.error).toHaveBeenCalledTimes(1);
    expect(card()).toBeNull();
    expect(openWorldBytes).not.toHaveBeenCalled();
  });
});

describe('the one question', () => {
  it('with a folder picker: the where-question, the name cut by code points and set as text', async () => {
    pickerOn();
    const name = '\u{1F30A}'.repeat(70) + ' <img src=x onerror="alert(1)">';
    const cut = takeName(name);
    expect(Array.from(cut)).toHaveLength(81);
    const run = runTake(world(worldZip(name)), T());
    await vi.waitFor(() => expect(whereAsk()).not.toBeNull());
    expect(whereAsk()!.querySelector('.atlas-modal-title')!.textContent).toBe(cut);
    expect(whereAsk()!.querySelector('[data-role="where-line"]')!.textContent).toBe(takeAskLine(cut));
    expect(whereAsk()!.querySelector('img')).toBeNull();
    expect(openWorldBytes).not.toHaveBeenCalled();
    whereAsk()!.querySelector<HTMLInputElement>('input[name="where"][value="browser"]')!.checked = true;
    whereAsk()!.querySelector<HTMLButtonElement>('[data-action="go"]')!.click();
    await run;
    expect(openWorldBytes).toHaveBeenCalledTimes(1);
    const [getBytes, , words, overlay, opts] = openWorldBytes.mock.calls[0] as [() => Promise<Uint8Array>, unknown, unknown, unknown, unknown];
    expect(words).toEqual({ doing: 'take words' });
    expect(overlay).toBeUndefined();
    expect(opts).toEqual({ readLimits: TAKE_LIMITS, fresh: true, where: 'browser' });
    expect(await getBytes()).toEqual(worldZip(name));
  });

  it('a Cancel opens nothing and says nothing', async () => {
    pickerOn();
    const run = runTake(world(worldZip()), T());
    await vi.waitFor(() => expect(whereAsk()).not.toBeNull());
    whereAsk()!.querySelector<HTMLButtonElement>('[data-action="cancel"]')!.click();
    await run;
    expect(openWorldBytes).not.toHaveBeenCalled();
    expect(said()).toEqual([]);
  });

  it('without a folder picker: a card, and Open asks the browser to keep worlds inside its own click', async () => {
    const run = runTake(world(worldZip()), T());
    await vi.waitFor(() => expect(card()).not.toBeNull());
    expect(card()!.querySelector('[data-role="line"]')!.textContent).toBe(takeCardLine('Hollow Reach'));
    expect(persist).not.toHaveBeenCalled();
    card()!.querySelector<HTMLButtonElement>('[data-action="open"]')!.click();
    // Synchronously, inside the click: before any await of the door's.
    expect(persist).toHaveBeenCalledTimes(1);
    await run;
    expect(openWorldBytes).toHaveBeenCalledTimes(1);
    expect(openWorldBytes.mock.calls[0][4]).toEqual({ readLimits: TAKE_LIMITS, fresh: true, where: 'browser' });
  });

  it('the card\'s Not now opens nothing and says nothing', async () => {
    const run = runTake(world(worldZip()), T());
    await vi.waitFor(() => expect(card()).not.toBeNull());
    card()!.querySelector<HTMLButtonElement>('[data-action="not-now"]')!.click();
    await run;
    expect(openWorldBytes).not.toHaveBeenCalled();
    expect(persist).not.toHaveBeenCalled();
    expect(said()).toEqual([]);
  });

  it('a put-down is said: the where-question by a move of the address, the card by the tour\'s start', async () => {
    pickerOn();
    const a = runTake(world(worldZip('Alpha')), T());
    await vi.waitFor(() => expect(whereAsk()).not.toBeNull());
    window.location.hash = '#/settings/general';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await a;
    expect(whereAsk()).toBeNull();
    // jsdom fires its own hashchange for the move after a task: let it pass before the card comes up.
    await new Promise(r => setTimeout(r, 20));

    delete (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker;
    const b = runTake(world(worldZip('Beta')), T());
    await vi.waitFor(() => expect(card()).not.toBeNull());
    document.dispatchEvent(new CustomEvent(TOUR_STARTED_EVENT));
    await b;
    expect(card()).toBeNull();
    expect(toasts.info.mock.calls.map(c => c[0])).toEqual([takePutDownLine('Alpha'), takePutDownLine('Beta')]);
    expect(openWorldBytes).not.toHaveBeenCalled();
  });

  it('a second take while the question is up replaces it, and the first says so', async () => {
    pickerOn();
    const first = runTake(world(worldZip('Alpha')), T());
    await vi.waitFor(() => expect(whereAsk()).not.toBeNull());
    const second = runTake(world(worldZip('Beta')), T());
    await first;
    expect(toasts.info.mock.calls.map(c => c[0])).toEqual([takeReplacedLine('Alpha')]);
    await vi.waitFor(() => expect(whereAsk()?.querySelector('.atlas-modal-title')?.textContent).toBe('Beta'));
    expect(document.querySelectorAll('[data-modal="where-ask"]')).toHaveLength(1);
    whereAsk()!.querySelector<HTMLInputElement>('input[name="where"][value="browser"]')!.checked = true;
    whereAsk()!.querySelector<HTMLButtonElement>('[data-action="go"]')!.click();
    await second;
    expect(openWorldBytes).toHaveBeenCalledTimes(1);
    expect(await (openWorldBytes.mock.calls[0][0] as () => Promise<Uint8Array>)()).toEqual(worldZip('Beta'));
  });

  it('a second take replaces the card too', async () => {
    const first = runTake(world(worldZip('Alpha')), T());
    await vi.waitFor(() => expect(card()).not.toBeNull());
    const second = runTake(world(worldZip('Beta')), T());
    await first;
    expect(toasts.info.mock.calls.map(c => c[0])).toEqual([takeReplacedLine('Alpha')]);
    await vi.waitFor(() => expect(card()?.querySelector('[data-role="line"]')?.textContent).toBe(takeCardLine('Beta')));
    expect(document.querySelectorAll('[data-modal="take-ask"]')).toHaveLength(1);
    card()!.querySelector<HTMLButtonElement>('[data-action="not-now"]')!.click();
    await second;
    expect(openWorldBytes).not.toHaveBeenCalled();
  });
});
