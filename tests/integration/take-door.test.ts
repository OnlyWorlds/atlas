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
import { captureTake, takeName, takePendingTake } from '../../src/core/take-capture';

const openWorldBytes = vi.fn(async (..._a: unknown[]) => {});
vi.mock('../../src/ui/open-world-file', () => ({
  openWorldBytes: (...a: unknown[]) => openWorldBytes(...a),
  TAKE_WORDS: { doing: 'take words' },
}));
const showMapTab = vi.fn();
vi.mock('../../src/tabs/right/map-index-tab', () => ({ showMapTab: (...a: unknown[]) => showMapTab(...a) }));
let storage: 'ok' | 'full' | 'absent' = 'ok';
vi.mock('../../src/core/capabilities', async (orig) => ({
  ...(await orig<typeof import('../../src/core/capabilities')>()),
  opfsStatus: async () => storage,
}));

const {
  runTake, TAKE_LIMITS, TAKE_MALFORMED_LINE, TAKE_TOO_BIG_LINE, TAKE_UNREADABLE_LINE, TAKE_TOUR_LINE,
  takeAskLine, takeCardLine, takeReplacedLine, TAKE_PUT_DOWN_LINE, TAKE_TITLE,
  TAKE_NO_STORAGE_LINE, TAKE_COPIED_LINE, TAKE_NOT_COPIED_LINE,
} = await import('../../src/setup/take-door');

const j = (v: unknown) => JSON.stringify(v, null, 2) + '\n';
const WID = '0192a000-aaaa-7bbb-8ccc-000000000001';
function b64u(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
/** A fixed time for every entry: fflate stamps an entry with the clock otherwise, and two zips of one world differ. */
const ZIP_MTIME = new Date('2026-01-01T00:00:00Z');
function worldZip(name = 'Hollow Reach'): Uint8Array {
  return zipSync({
    'w/world.json': strToU8(j({ id: WID, name })),
    'w/elements/character/ana--000000a1.json': strToU8(j({ id: '0192a000-aaaa-7bbb-8ccc-0000000000a1', name: 'Ana' })),
  }, { mtime: ZIP_MTIME });
}
const world = (bytes: Uint8Array): CapturedTake => ({ kind: 'world', payload: b64u(bytes) });

// A test's zip is the same bytes whenever it is made: rows compare a zip made at paste time with one made at
// assert time, and a zip stamped with the clock differs when a 2-second boundary falls between them.
describe('the test zips', () => {
  it('are the same bytes on either side of a 2-second boundary', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-12-16T12:00:01.900Z'));
      const before = worldZip('Alpha');
      vi.setSystemTime(new Date('2026-12-16T12:00:02.100Z'));
      expect(worldZip('Alpha')).toEqual(before);
    } finally {
      vi.useRealTimers();
    }
  });
});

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

  it('every sentence speaks of a link, never a file; each with a remedy says to open the link again', () => {
    for (const line of [TAKE_MALFORMED_LINE, TAKE_TOO_BIG_LINE, TAKE_UNREADABLE_LINE, TAKE_TOUR_LINE, TAKE_PUT_DOWN_LINE]) {
      expect(line).toMatch(/link/);
      expect(line).not.toMatch(/\bfile\b/);
      expect(line).not.toMatch(/send it again/i);
      expect(line).not.toMatch(/\u2014/);
    }
    for (const line of [TAKE_MALFORMED_LINE, TAKE_UNREADABLE_LINE, TAKE_PUT_DOWN_LINE]) expect(line).toMatch(/Open the link again from the page that made it\.$/);
    // The same link would be refused the same way: no remedy that cannot work.
    expect(TAKE_TOO_BIG_LINE).toBe('This world is too big to open from a link, so nothing was opened.');
    expect(TAKE_TOUR_LINE).toBe('Finish the tour first, then open the link again from the page that made it. Nothing was opened.');
    expect(TAKE_PUT_DOWN_LINE).toBe('The question went away before you answered, so nothing was opened. Open the link again from the page that made it.');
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
    expect(toasts.show).toHaveBeenCalledTimes(1);
    expect(toasts.show.mock.calls[0][0]).toBe(TAKE_NO_STORAGE_LINE);
    expect(card()).toBeNull();
    expect(openWorldBytes).not.toHaveBeenCalled();
  });

  it('and its button copies the whole link, which has left the address; a refused clipboard is said', async () => {
    storage = 'absent';
    const take = world(worldZip());
    const writeText = vi.fn(async (_: string) => undefined);
    const had = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    try {
      await runTake(take, T());
      const [action] = toasts.show.mock.calls[0][3].actions as Array<{ label: string; run: () => Promise<void> }>;
      expect(action.label).toBe('Copy the link');
      expect(writeText).not.toHaveBeenCalled();
      await action.run();
      const link = writeText.mock.calls[0][0];
      expect(link).toBe(`${window.location.origin}/#/take/${(take as { payload: string }).payload}`);
      // The copied link is one the capture takes again, whole.
      const { captureTake, takePendingTake } = await import('../../src/core/take-capture');
      expect(captureTake({ hash: new URL(link).hash }, { replaceState: () => undefined, state: null })).toBe(true);
      expect(takePendingTake()).toEqual(take);
      expect(toasts.success.mock.calls[0][0]).toBe(TAKE_COPIED_LINE);
      writeText.mockRejectedValueOnce(new Error('denied'));
      await action.run();
      expect(toasts.error.mock.calls.map(c => c[0])).toEqual([TAKE_NOT_COPIED_LINE]);
    } finally {
      if (had) Object.defineProperty(navigator, 'clipboard', had); else delete (navigator as unknown as { clipboard?: unknown }).clipboard;
    }
  });
});

describe('a world with exactly one Map opens with it', () => {
  const NEW = '0192a000-aaaa-7bbb-8ccc-00000000beef';
  const map = (n: number) => ({ id: `0192a000-aaaa-7bbb-8ccc-0000000001${n}0`, type: 'map', name: `Sheet ${n}` });
  /** The open lands: the world is the active one, its elements read in. */
  const lands = (elements: unknown[]) => openWorldBytes.mockImplementationOnce(async () => {
    patchSlice('active', { worldId: NEW } as never);
    patchSlice('data', { elements } as never);
  });
  const open = async () => {
    const run = runTake(world(worldZip()), T());
    await vi.waitFor(() => expect(card()).not.toBeNull());
    card()!.querySelector<HTMLElement>('[data-action="open"]')!.click();
    await run;
  };
  beforeEach(() => { showMapTab.mockClear(); patchSlice('active', null); patchSlice('data', { elements: [] } as never); });
  afterEach(() => { patchSlice('active', null); patchSlice('data', { elements: [] } as never); });

  it('one Map: it is shown', async () => {
    lands([map(1), { id: 'x', type: 'location', name: 'The land' }]);
    await open();
    expect(showMapTab.mock.calls.map(c => (c[0] as { name: string }).name)).toEqual(['Sheet 1']);
  });

  it('two Maps, or none: Atlas chooses none', async () => {
    lands([map(1), map(2)]);
    await open();
    patchSlice('active', null);
    lands([{ id: 'x', type: 'location', name: 'The land' }]);
    await open();
    expect(showMapTab).not.toHaveBeenCalled();
  });

  it('the world did not open: the one open before keeps its pane', async () => {
    patchSlice('registry', { ...defaultRegistry(), worlds: [{ id: NEW, name: 'Mine' }] } as never);
    lands([map(1)]);
    await open();
    expect(showMapTab).not.toHaveBeenCalled();
  });
});

describe('the one question', () => {
  it('with a folder picker: the where-question under a fixed title, the shown name only inside its line, as text', async () => {
    pickerOn();
    const name = '\u{1F30A}'.repeat(70) + ' <img src=x onerror="alert(1)">';
    const cut = takeName(name);
    expect(Array.from(cut)).toHaveLength(83);
    const run = runTake(world(worldZip(name)), T());
    await vi.waitFor(() => expect(whereAsk()).not.toBeNull());
    expect(whereAsk()!.querySelector('.atlas-modal-title')!.textContent).toBe(TAKE_TITLE);
    expect(TAKE_TITLE).toBe('Open a world from a link');
    expect(whereAsk()!.querySelector('[data-role="where-line"]')!.textContent).toBe(takeAskLine(cut));
    expect(takeAskLine(cut)).toBe(`A link carries a world named "${cut}". It opens as a new world of your own: choose where it lives.`);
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
    expect(card()!.querySelector('[data-role="line"]')!.textContent).toBe(takeCardLine(takeName('Hollow Reach')));
    expect(takeCardLine('X')).toBe('A link carries a world named "X". It opens as a new world of your own, in this browser.');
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
    expect(toasts.info.mock.calls.map(c => c[0])).toEqual([TAKE_PUT_DOWN_LINE, TAKE_PUT_DOWN_LINE]);
    expect(openWorldBytes).not.toHaveBeenCalled();
  });

  it('a second take while the question is up replaces it, and the first says so', async () => {
    pickerOn();
    const first = runTake(world(worldZip('Alpha')), T());
    await vi.waitFor(() => expect(whereAsk()).not.toBeNull());
    const second = runTake(world(worldZip('Beta')), T());
    await first;
    expect(toasts.info.mock.calls.map(c => c[0])).toEqual([takeReplacedLine(takeName('Alpha'))]);
    await vi.waitFor(() => expect(whereAsk()?.querySelector('[data-role="where-line"]')?.textContent).toBe(takeAskLine(takeName('Beta'))));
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
    expect(toasts.info.mock.calls.map(c => c[0])).toEqual([takeReplacedLine(takeName('Alpha'))]);
    await vi.waitFor(() => expect(card()?.querySelector('[data-role="line"]')?.textContent).toBe(takeCardLine(takeName('Beta'))));
    expect(document.querySelectorAll('[data-modal="take-ask"]')).toHaveLength(1);
    card()!.querySelector<HTMLButtonElement>('[data-action="not-now"]')!.click();
    await second;
    expect(openWorldBytes).not.toHaveBeenCalled();
  });
});

/**
 * A second take pasted into a running tab arrives by a real hashchange. The
 * app's render (`onHashChange(renderMiddle)`, registered at start) hears it
 * first: its capture puts the address back to `#/` and starts the door. Only
 * then does the open question hear the same event: it is no move, so the
 * question stays, and the newer take's door decides: a good link replaces it
 * (said as replaced), a broken one leaves it up.
 */
describe('a second take pasted into a running tab', () => {
  const runs: Promise<void>[] = [];
  const app = (): void => {
    captureTake();
    const t = takePendingTake();
    if (t) runs.push(runTake(t, T()));
  };
  /** A link pasted into the address bar: a new entry, then the browser's hashchange. */
  const paste = (hash: string): void => {
    history.pushState(null, '', hash);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  };
  const lines = () => [...toasts.info.mock.calls, ...toasts.error.mock.calls].map(c => c[0] as string);

  beforeEach(() => {
    runs.length = 0;
    history.replaceState(null, '', '#/');
    window.addEventListener('hashchange', app);
  });
  afterEach(() => { window.removeEventListener('hashchange', app); });

  it('the card: a good second link replaces it, said as replaced', async () => {
    paste('#/take/' + b64u(worldZip('Alpha')));
    await vi.waitFor(() => expect(card()).not.toBeNull());
    expect(location.hash).toBe('#/');
    paste('#/take/' + b64u(worldZip('Beta')));
    await runs[0];
    expect(lines()).toEqual([takeReplacedLine(takeName('Alpha'))]);
    await vi.waitFor(() => expect(card()?.querySelector('[data-role="line"]')?.textContent).toBe(takeCardLine(takeName('Beta'))));
    expect(document.querySelectorAll('[data-modal="take-ask"]')).toHaveLength(1);
  });

  it('the card: a broken second link leaves it up, and only the broken link is said', async () => {
    paste('#/take/' + b64u(worldZip('Alpha')));
    await vi.waitFor(() => expect(card()).not.toBeNull());
    paste('#/take/abc!def');
    await runs[1];
    expect(card()?.querySelector('[data-role="line"]')?.textContent).toBe(takeCardLine(takeName('Alpha')));
    expect(lines()).toEqual([TAKE_MALFORMED_LINE]);
    card()!.querySelector<HTMLButtonElement>('[data-action="open"]')!.click();
    await runs[0];
    expect(openWorldBytes).toHaveBeenCalledTimes(1);
    expect(await (openWorldBytes.mock.calls[0][0] as () => Promise<Uint8Array>)()).toEqual(worldZip('Alpha'));
  });

  it('the card: a real move of the address still puts it down, said', async () => {
    paste('#/take/' + b64u(worldZip('Alpha')));
    await vi.waitFor(() => expect(card()).not.toBeNull());
    paste('#/settings/general');
    await runs[0];
    expect(card()).toBeNull();
    expect(lines()).toEqual([TAKE_PUT_DOWN_LINE]);
  });

  it('the where-question: a good second link replaces it, said as replaced', async () => {
    pickerOn();
    paste('#/take/' + b64u(worldZip('Alpha')));
    await vi.waitFor(() => expect(whereAsk()).not.toBeNull());
    paste('#/take/' + b64u(worldZip('Beta')));
    await runs[0];
    expect(lines()).toEqual([takeReplacedLine(takeName('Alpha'))]);
    await vi.waitFor(() => expect(whereAsk()?.querySelector('[data-role="where-line"]')?.textContent).toBe(takeAskLine(takeName('Beta'))));
  });

  it('the where-question: a broken second link leaves it up', async () => {
    pickerOn();
    paste('#/take/' + b64u(worldZip('Alpha')));
    await vi.waitFor(() => expect(whereAsk()).not.toBeNull());
    paste('#/take/abc!def');
    await runs[1];
    expect(whereAsk()?.querySelector('[data-role="where-line"]')?.textContent).toBe(takeAskLine(takeName('Alpha')));
    expect(lines()).toEqual([TAKE_MALFORMED_LINE]);
  });
});
