/**
 * What a short page puts first, and the line that asks what a Character wants (1.171.0): the order of an Event's and
 * a story's page and the code at its foot (`src/middle/element-detail.ts`); when the line stands and when not, what it
 * writes, and what a text from elsewhere, a failed write and a page left meanwhile do with the words
 * (`src/middle/element-detail-want.ts`, `src/ui/want-write.ts`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getState, patchSlice } from '../../src/core/state';
import { setActiveStore } from '../../src/core/active-store';
import { defaultRegistry, type Element, type WorldRegistryEntry } from '../../src/core/types';
import { wantTakes } from '../../src/core/want-line';
import { mountElementDetail } from '../../src/middle/element-detail';
import { resetShortPagesForTests } from '../../src/middle/element-detail-short';
import { resetWhoForTests } from '../../src/middle/element-detail-who';
import { resetStrandOfferForTests } from '../../src/middle/strand-offer';
import { flushBeforeLeavingWorld } from '../../src/core/leave-flush';
import { watchPresses } from '../../src/ui/press';
import { toastManager } from '../../src/ui/toast-manager';
import { MockFolderStore } from '../fixtures/mock-folder-store';

const W = 'w-want';
const J = '0192a000-0000-7000-8000-000000000a01';
const M = '0192a000-0000-7000-8000-000000000a02';
const E = '0192a000-0000-7000-8000-000000000a03';
const Q = '0192a000-0000-7000-8000-000000000b01';
const N = '0192a000-0000-7000-8000-000000000c01';
const S = '0192a000-0000-7000-8000-000000000c02';
const R = '0192a000-0000-7000-8000-000000000d01';

let store: MockFolderStore;
let host: HTMLElement;
let unmount: () => void = () => {};

const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(r => setTimeout(r, 0)); };
const later = (ms: number) => new Promise(done => setTimeout(done, ms));
const q = <T extends HTMLElement = HTMLElement>(sel: string): T | null => host.querySelector<T>(sel);
/** The line as somebody sees it: none while it is hidden. */
const line = () => q('[data-role="want"]:not([hidden])');
const asks = () => line()?.querySelector('label')!.textContent ?? null;
const box = () => q<HTMLTextAreaElement>('.atlas-want-text')!;
const saved = () => q('[data-role="want-saved"]')!.textContent;
const said = () => q('[data-role="want"] > [role="status"]')!.textContent;
const theirs = () => q('[data-role="want-theirs"]')!.textContent;
const word = () => q<HTMLTextAreaElement>('.atlas-tie-word')!;
const fields = () => [...host.querySelectorAll<HTMLElement>('.atlas-detail-section [data-field]')].map(f => f.dataset.field);
const put2 = (on: HTMLTextAreaElement, text: string): void => { on.focus(); on.value = text; on.dispatchEvent(new Event('input', { bubbles: true })); };
const typeIn = (text: string): void => put2(box(), text);
const key = (k: string, on: HTMLElement = box()): KeyboardEvent => {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
  on.dispatchEvent(e);
  return e;
};
/** Who they are to another, written. */
const tie = async (text = 'nephew'): Promise<void> => { put2(word(), text); key('Enter', word()); await settle(); };
const disk = async (id = J) => (await store.listElements()).find(e => e.id === id) as unknown as Record<string, unknown>;
const other = async (patch: Record<string, unknown>, id = J): Promise<void> => { await store.updateElement(id, patch as Partial<Element>); };
async function put(type: string, id: string, name: string, extra: Record<string, unknown> = {}): Promise<void> {
  await store.createElementVerbatim(type as never, { id, type, name, ...extra } as unknown as Element);
}
const refresh = async (): Promise<void> => patchSlice('data', { elements: await store.listElements(), loading: false } as never);
async function open(id = J, entry: Partial<WorldRegistryEntry> = {}, settings: Record<string, unknown> = {}): Promise<void> {
  unmount();
  patchSlice('registry', { ...defaultRegistry(), editor_settings: settings, worlds: [{ id: W, name: 'W', state: 'local-only', ...entry } as WorldRegistryEntry] });
  patchSlice('active', { worldId: W, meta: { id: W, name: 'W' } } as never);
  await refresh();
  window.location.hash = `#/w/${W}/element/${id}`;
  unmount = mountElementDetail(host);
}
const go = async (id: string): Promise<void> => { window.location.hash = `#/w/${W}/element/${id}`; await settle(); };
const seen = (state: 'hidden' | 'visible'): void => {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
};
/** The next write of an element fails, `times` of them. */
const failing = (times = 1) => {
  vi.spyOn(toastManager, 'error').mockImplementation(() => undefined as never);
  const spy = vi.spyOn(store, 'updateElementWith');
  for (let i = 0; i < times; i++) spy.mockRejectedValueOnce(new Error('disk says no'));
  return spy;
};

beforeEach(async () => {
  store = new MockFolderStore();
  let minute = 0;
  store.setClock(() => new Date(Date.UTC(2027, 0, 1, 10, minute++)).toISOString());
  setActiveStore(store as never);
  host = document.createElement('div');
  document.body.appendChild(host);
  await put('character', M, 'Joren Hask', { description: 'Mends nets.' });
  await put('location', Q, 'Hallow Quay');
  await put('character', J, 'Marit Vey');
});
afterEach(async () => {
  unmount();
  unmount = () => {};
  await settle();
  seen('visible');
  resetShortPagesForTests();
  resetWhoForTests();
  resetStrandOfferForTests();
  setActiveStore(null);
  document.body.innerHTML = '';
  window.location.hash = '';
  patchSlice('active', null);
  patchSlice('registry', defaultRegistry());
  patchSlice('data', { elements: [], loading: false } as never);
  vi.restoreAllMocks();
});

describe('the order of a short page', () => {
  /** The parts on the page, from the top. */
  const parts = (): string[] => [...host.querySelectorAll<HTMLElement>('.atlas-detail [data-field], [data-role="belong"], [data-role="strand-offer"], [data-action="show-all-fields"], [data-action="hide-empty-fields"]')]
    .map(x => x.dataset.field ?? x.dataset.role ?? x.dataset.action!);
  const foot = () => q('.atlas-detail-meta')!.textContent!;

  it.each([['an Event', 'event', N], ['a story', 'narrative', S]])('%s: its text, how it belongs, the strand\'s press, Show all fields', async (_what, type, id) => {
    await put(type, id, 'The night Joren left', { description: 'The boat was gone by four.' });
    await open(id);
    expect(parts()).toEqual(['description', 'belong', 'strand-offer', 'show-all-fields']);
    expect(q('[data-role="strand-offer"]')!.textContent).toBe('Put this firstOn Home.');
    q<HTMLButtonElement>('[data-action="show-all-fields"]')!.click();
    expect(parts().slice(0, 4)).toEqual(['description', 'belong', 'strand-offer', 'hide-empty-fields']);
    expect(parts().length).toBeGreaterThan(8);
  });

  it('what else the page holds comes before the press too; pressed, the line that it is the strand stands there', async () => {
    await put('event', N, 'The night Joren left', { start_date: 12, consequences: 'Nobody spoke of it.' });
    await open(N);
    const at = parts();
    expect(at.slice(-2)).toEqual(['strand-offer', 'show-all-fields']);
    expect(at).toEqual(expect.arrayContaining(['start_date', 'consequences']));
    vi.spyOn(toastManager, 'show').mockImplementation(() => {});
    q<HTMLButtonElement>('[data-action="strand-make"]')!.click();
    await settle();
    expect(q('[data-role="strand-offer"]')!.textContent).toContain('This stands first in your world');
    expect(parts()).toEqual(at);
    // Live again: the press that made it has landed.
    const press = (action: string) => q<HTMLButtonElement>(`[data-action="${action}"]`)!;
    expect(press('strand-clear').disabled).toBe(false);
    press('strand-clear').click();
    press('strand-clear-confirm').click();
    await settle();
    expect([press('strand-make').textContent, press('strand-make').disabled]).toEqual(['Put this first', false]);
  });

  it('a whole page has the press at its top, as before', async () => {
    await put('event', N, 'The night Joren left');
    for (const hide of [true, false]) {
      await open(N, {}, { hide_empty_fields: hide });
      expect(parts()[0]).toBe('strand-offer');
      expect(foot()).toContain(`ID: ${N}`);
    }
  });

  it('the code at the foot waits for Show all fields; when it was changed does not', async () => {
    await put('event', N, 'The night Joren left');
    await open(N);
    expect(foot()).not.toContain('ID');
    expect(foot()).not.toContain(N);
    expect(foot()).toContain('Updated locally');
    q<HTMLButtonElement>('[data-action="show-all-fields"]')!.click();
    expect(foot()).toContain(`ID: ${N}`);
  });
});

describe('when it asks', () => {
  const nephew = { supertype: 'Kinship', subtype: 'nephew', actor: J, characters: [M] };
  const tied = () => put('relation', R, 'Marit Vey, nephew of Joren Hask', nephew);

  it('not before a word stands between two; then under that line, with its question for a name', async () => {
    await open();
    expect(line()).toBeNull();
    await tie();
    expect(asks()).toBe('What does Marit Vey want?');
    expect(box().placeholder).toBe('One line is enough');
    expect(box().labels![0].textContent).toBe('What does Marit Vey want?');
    expect(q('.atlas-tie-line')!.compareDocumentPosition(box()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('says what keeps it while it is typed, and then that it was kept (1.184.0)', async () => {
    await open();
    await tie();
    expect(said()).toBe('');
    typeIn('To be asked about that night');
    expect([said(), saved()]).toEqual(['Kept as you leave the line.', '']);
    box().blur(); await settle();
    expect(said()).toBe('');
    expect(saved()).toMatch(/^Saved/);
  });

  it('on a short page the question stands over the answer the next time, and no heading over it', async () => {
    await open();
    await other({ motivations: 'To be asked about that night' });
    await refresh(); unmount(); resetShortPagesForTests(); await open(); await settle();
    const row = q('.atlas-field[data-field="motivations"]')!;
    expect(row.querySelector('.atlas-field-label')!.textContent).toContain('What does Marit Vey want?');
    expect(row.textContent).not.toContain('Motivations');
    expect(row.querySelector('.atlas-field-label')!.getAttribute('aria-label')).toBe('What does Marit Vey want? Press to edit');
    expect(row.closest('.atlas-detail-section')!.classList.contains('atlas-short-lead')).toBe(true);
  });

  it('a word by Enter takes the caret on into the box, once; by leaving its box, or with the caret gone elsewhere, it moves none', async () => {
    await open();
    await tie();
    expect(document.activeElement).toBe(box());
    key('Enter');
    expect(document.activeElement).toBe(box());
    await tie('debtor');
    expect(document.activeElement).toBe(word());
    await open(M);
    put2(word(), 'rival'); word().blur(); await settle();
    expect([asks(), document.activeElement]).toEqual(['What does Joren Hask want?', document.body]);
  });

  it('a word written as the page is put away leaves the caret in its box', async () => {
    await open();
    put2(word(), 'nephew');
    seen('hidden'); await settle(); seen('visible');
    expect(asks()).toBe('What does Marit Vey want?');
    expect(document.activeElement).toBe(word());
  });

  it('a caret moved on while the word was on its way stays where it is', async () => {
    await open();
    const real = store.createElement.bind(store);
    vi.spyOn(store, 'createElement').mockImplementation(async (t, d) => { await later(30); return real(t, d); });
    put2(word(), 'nephew'); key('Enter', word());
    q('.atlas-short-text')!.focus();
    await later(60); await settle();
    expect(asks()).toBe('What does Marit Vey want?');
    expect(document.activeElement).toBe(q('.atlas-short-text'));
  });

  it('a word there already is enough, said by either of the two', async () => {
    await tied();
    await open();
    expect(asks()).toBe('What does Marit Vey want?');
    await go(M);
    expect(asks()).toBe('What does Joren Hask want?');
  });

  it('the word taken away again takes it along, unless something is typed', async () => {
    await open();
    await tie();
    const take = () => [...host.querySelectorAll<HTMLButtonElement>('.atlas-tie-row button')].find(b => b.textContent === 'Take away')!.click();
    take(); await settle();
    expect(line()).toBeNull();
    await tie('debtor');
    typeIn('To go home');
    take(); await settle();
    expect([asks(), box().value]).toEqual(['What does Marit Vey want?', 'To go home']);
  });

  it('not where Motivations holds something: it stands as its own field', async () => {
    await tied();
    await other({ motivations: 'To go home.' });
    await open();
    expect(line()).toBeNull();
    expect(fields()).toContain('motivations');
    // Emptied there since, it is that field somebody has in hand: nothing is asked in this opening.
    await other({ motivations: null });
    await refresh(); await settle();
    expect(line()).toBeNull();
  });

  it('spaces alone are nothing', async () => {
    await tied();
    await other({ motivations: '  ' });
    await open();
    typeIn('To go home'); key('Enter'); await settle();
    expect((await disk()).motivations).toBe('To go home');
  });

  it('not on a whole page, in a larger world, in a view-only one, for one who may not change them, or of anything but a Character', async () => {
    await tied();
    await open(J, {}, { hide_empty_fields: false });
    expect(line()).toBeNull();
    await open(J, { state: 'api-linked', api: { read_only: true } } as never);
    expect(line()).toBeNull();
    await other({ created_by: null });
    await open(J, { state: 'api-linked', api: { member_role: 'contributor', membership: 'me' } } as never);
    expect(line()).toBeNull();
    await open(Q);
    expect(line()).toBeNull();
    await open();
    expect(line()).not.toBeNull();
    for (let i = 10; i < 22; i++) await put('object', `0192a000-0000-7000-8000-0000000002${i}`, `Thing ${i}`);
    await go(Q);
    await open();
    expect(line()).toBeNull();
  });

  it('a text that came by another way while nothing was typed: it is said already, and the field shows it', async () => {
    await open();
    await tie();
    box().blur();
    await settle();
    await other({ motivations: 'To be left alone.' });
    await refresh();
    await settle();
    expect(line()).toBeNull();
    expect(fields()).toContain('motivations');
  });
});

describe('what it writes', () => {
  beforeEach(async () => { await open(); await tie(); });

  it('Enter: the one field, trimmed, in one write; the text stays with Saved, and no row comes for it until the page is opened again', async () => {
    const before = await disk();
    const update = vi.spyOn(store, 'updateElementWith');
    typeIn('  To see "the lamp" lit <b>again</b>  ');
    key('Enter');
    expect(box().readOnly).toBe(true);
    key('Enter');
    await settle();
    // Not trimmed under the hand, only in the file.
    expect(box().value).toBe('  To see "the lamp" lit <b>again</b>  ');
    expect(update).toHaveBeenCalledTimes(1);
    const { local_updated_at: _a, motivations, ...rest } = await disk();
    const { local_updated_at: _b, ...was } = before;
    expect(motivations).toBe('To see "the lamp" lit <b>again</b>');
    expect(rest).toEqual(was);
    expect([box().value.trim(), box().readOnly, saved(), document.activeElement === box()]).toEqual([motivations, false, 'Saved in its folder', true]);
    box().blur();
    await settle();
    expect(update).toHaveBeenCalledTimes(1);
    expect([box().value, saved(), fields()]).toEqual([motivations, 'Saved in its folder', ['description']]);
    await go(M);
    await go(J);
    expect(line()).toBeNull();
    expect(fields()).toContain('motivations');
  });

  it('leaving the box; typing on changes it, against what the line wrote itself', async () => {
    typeIn('To go home');
    box().blur();
    await settle();
    // The page was drawn again while the write landed: its words were this line's own then already.
    expect(fields()).toEqual(['description']);
    expect((await disk()).motivations).toBe('To go home');
    typeIn('To go home, alone');
    expect(saved()).toBe('');
    box().blur();
    await settle();
    expect([(await disk()).motivations, saved(), theirs()]).toEqual(['To go home, alone', 'Saved in its folder', '']);
  });

  it('empty it writes nothing; emptied after a write, the text stands there again', async () => {
    const update = vi.spyOn(store, 'updateElementWith');
    typeIn('   '); key('Enter'); box().blur();
    await settle();
    expect(update).not.toHaveBeenCalled();
    typeIn('To go home'); key('Enter'); await settle();
    typeIn(''); key('Enter');
    expect([box().value, document.activeElement === box()]).toEqual(['To go home', true]);
    typeIn(''); box().blur();
    await settle();
    expect(update).toHaveBeenCalledTimes(1);
    expect([(await disk()).motivations, box().value, saved()]).toEqual(['To go home', 'To go home', 'Saved in its folder']);
  });

  it('Escape takes back what is typed, to what was written; on a box with nothing typed it is somebody else\'s', async () => {
    expect(key('Escape').defaultPrevented).toBe(false);
    typeIn('To go');
    expect(key('Escape').defaultPrevented).toBe(true);
    expect(box().value).toBe('');
    typeIn('To go home'); key('Enter'); await settle();
    typeIn('To go home, or not');
    key('Escape');
    expect([box().value, saved()]).toEqual(['To go home', 'Saved in its folder']);
    box().blur(); await settle();
    expect((await disk()).motivations).toBe('To go home');
  });

  it('a phone\'s own Enter saves, and half of a word an input method composes does not', async () => {
    typeIn('To go home');
    box().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, isComposing: true }));
    expect(box().readOnly).toBe(false);
    const e = new InputEvent('beforeinput', { inputType: 'insertLineBreak', bubbles: true, cancelable: true });
    box().dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    await settle();
    expect((await disk()).motivations).toBe('To go home');
  });

  it('the press that leaves the box lands on the name, though the write redraws the page', async () => {
    watchPresses();
    typeIn('To go home');
    const name = q('[data-role="element-name"]')!;
    name.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    box().blur();
    await settle();
    expect([(await disk()).motivations, name.isConnected]).toEqual(['To go home', true]);
    name.dispatchEvent(new Event('pointerup', { bubbles: true }));
    await later(350);
    expect(name.isConnected).toBe(false);
  });

  it('another window beside it takes the focus: nothing is written', async () => {
    typeIn('To go ho');
    box().dispatchEvent(new FocusEvent('blur'));
    await settle();
    expect((await disk()).motivations).toBeUndefined();
  });

  it('with every field shown before, its row below says it too', async () => {
    word().blur();
    q<HTMLButtonElement>('[data-action="show-all-fields"]')!.click();
    typeIn('To go home'); box().blur(); await settle();
    expect(q('.atlas-field[data-field="motivations"]')!.textContent).toContain('To go home');
    // Put right there, the line has nothing of its own left and goes.
    await other({ motivations: 'To stay' });
    await refresh(); await settle();
    expect(line()).toBeNull();
  });
});

describe('a text from elsewhere', () => {
  it('the rule: an empty field and one\'s own words from before take it, the same text stands already, an older try stays under a newer text, any other is theirs', () => {
    const sent = new Map<unknown, number>([['b', 1], ['d', 5]]);
    expect([null, 'b', 'a', 'd', 'c', { x: 1 }].map(now => wantTakes(now, 'a', sent, 3))).toEqual(['write', 'write', 'there', 'newer', 'theirs', 'theirs']);
  });

  it('one\'s own words are never called another\'s: sent from an opening before this one, or by a write called failed that reached the file', async () => {
    await open(); await tie();
    const real = store.updateElementWith.bind(store);
    let land = (): void => {};
    const slow = new Promise<void>(done => { land = done; });
    vi.spyOn(store, 'updateElementWith').mockImplementationOnce(async (id, f) => { await slow; return real(id, f); });
    typeIn('To go home');
    await go(M); await go(J);
    expect(box().value).toBe('');
    typeIn('To go home soon');
    land(); await settle();
    key('Enter'); await settle();
    expect([(await disk()).motivations, theirs(), saved()]).toEqual(['To go home soon', '', 'Saved in its folder']);
    vi.spyOn(toastManager, 'error').mockImplementation(() => undefined as never);
    vi.spyOn(store, 'updateElementWith').mockImplementationOnce(async (id, f) => { await real(id, f); throw new Error('the look after it'); });
    typeIn('To stay'); key('Enter'); await settle();
    expect(said()).toBe('Not saved');
    typeIn('To stay a while'); key('Enter'); await settle();
    expect([(await disk()).motivations, theirs(), said(), saved()]).toEqual(['To stay a while', '', '', 'Saved in its folder']);
  });

  it('once a write has landed only that text is this line\'s own: an older one put back by somebody is theirs, and so is one that stood before theirs', async () => {
    await open(); await tie();
    for (const text of ['To go home', 'To stay']) { typeIn(text); key('Enter'); await settle(); }
    await other({ motivations: 'To go home' });
    typeIn('To stay a while'); key('Enter'); await settle();
    expect([(await disk()).motivations, theirs()]).toEqual(['To go home', 'Somebody wrote this meanwhile:To go home']);
    await other({ motivations: 'To stay' });
    key('Enter'); await settle();
    expect([(await disk()).motivations, theirs()]).toEqual(['To stay', 'Somebody wrote this meanwhile:To stay']);
  });

  it('theirs shown, what this line had saved before is saved no longer: typed again it is not called so, and Enter leaves theirs in sight', async () => {
    await open(); await tie();
    typeIn('To go home'); key('Enter'); await settle();
    await other({ motivations: 'To stay.' });
    typeIn('To go home soon'); key('Enter'); await settle();
    typeIn('To go home');
    expect([saved(), theirs()]).toEqual(['', 'Somebody wrote this meanwhile:To stay.']);
    key('Enter'); await settle();
    expect([(await disk()).motivations, saved(), theirs(), box().value]).toEqual(['To stay.', '', 'Somebody wrote this meanwhile:To stay.', 'To go home']);
  });

  it('an older text tried once more by itself does not go over a newer one, and is told', async () => {
    await open(); await tie();
    vi.spyOn(toastManager, 'error').mockImplementation(() => undefined as never);
    const show = vi.spyOn(toastManager, 'show').mockImplementation(() => {});
    let land = (): void => {};
    const slow = new Promise<void>(done => { land = done; });
    vi.spyOn(store, 'updateElementWith').mockImplementationOnce(async () => { await slow; throw new Error('no'); });
    typeIn('To go home');
    await go(M); await go(J);
    typeIn('To stay'); key('Enter'); await settle();
    expect((await disk()).motivations).toBe('To stay');
    land(); await settle();
    expect((await disk()).motivations).toBe('To stay');
    expect(show.mock.calls.map(c => c[0]).filter(t => t.startsWith('Not saved'))).toEqual(['Not saved, what Marit Vey wants: To go home']);
  });

  it('is never written over: it stands under the box, what was typed stays in it, and Escape lets that go', async () => {
    await open(); await tie();
    typeIn('To go home');
    await other({ motivations: 'To <i>stay</i>.' });
    key('Enter'); await settle();
    expect((await disk()).motivations).toBe('To <i>stay</i>.');
    expect(theirs()).toBe('Somebody wrote this meanwhile:To <i>stay</i>.');
    expect([box().value, box().readOnly, saved()]).toEqual(['To go home', false, '']);
    box().blur(); await settle();
    key('Enter'); await settle();
    expect((await disk()).motivations).toBe('To <i>stay</i>.');
    expect(box().value).toBe('To go home');
    box().focus();
    key('Escape'); await settle();
    expect(line()).toBeNull();
    expect(document.activeElement).toBe(word());
    word().blur(); await settle();
    expect(fields()).toContain('motivations');
  });

  it('over what this line wrote itself, too; and the same text written by both is saved', async () => {
    await open(); await tie();
    typeIn('To go home'); key('Enter'); await settle();
    typeIn('To go home soon');
    await other({ motivations: 'To stay.' });
    key('Enter'); await settle();
    expect([(await disk()).motivations, theirs()]).toEqual(['To stay.', 'Somebody wrote this meanwhile:To stay.']);
    typeIn('To stay.'); key('Enter'); await settle();
    expect([theirs(), saved()]).toEqual(['', 'Saved in its folder']);
  });

  it('left with the page, what could not be written is said there, to be copied', async () => {
    await open(); await tie();
    typeIn('To go home');
    await other({ motivations: 'To stay.' });
    key('Enter'); await settle();
    const show = vi.spyOn(toastManager, 'show').mockImplementation(() => {});
    await go(Q);
    expect(show.mock.calls.map(c => [c[0], c[3]?.actions?.map(a => a.label)])).toEqual([['Not saved, what Marit Vey wants: To go home', ['Copy the text']]]);
  });
});

describe('a write that did not land', () => {
  beforeEach(async () => { await open(); await tie(); });

  it('keeps the text in the box and says so; leaving the box does not try again, Enter does', async () => {
    const update = failing();
    typeIn('To go home'); key('Enter'); await settle();
    expect([box().value, box().readOnly, said(), saved()]).toEqual(['To go home', false, 'Not saved', '']);
    box().blur(); await settle();
    expect(update).toHaveBeenCalledTimes(1);
    expect(box().value).toBe('To go home');
    box().focus(); key('Enter'); await settle();
    expect([(await disk()).motivations, said(), saved()]).toEqual(['To go home', '', 'Saved in its folder']);
  });

  it('with the page left it is tried once more, and then said where the person is', async () => {
    failing(2);
    const show = vi.spyOn(toastManager, 'show').mockImplementation(() => {});
    typeIn('To go home');
    await go(Q);
    expect((await disk()).motivations).toBeUndefined();
    const told = () => show.mock.calls.map(c => c[0]).filter(t => t.startsWith('Not saved'));
    expect(told()).toEqual(['Not saved, what Marit Vey wants: To go home']);
    expect(show.mock.calls.every(c => !c[0].includes('disk says no'))).toBe(true);
    await go(J);
    show.mockClear();
    failing(1);
    typeIn('To go home');
    await go(Q);
    expect((await disk()).motivations).toBe('To go home');
    expect(told()).toEqual([]);
  });

  it('no right to change them any more, or gone from the folder: nothing is written, and why is said', async () => {
    typeIn('To go home');
    const worlds = getState().registry.worlds;
    patchSlice('registry', { ...getState().registry, worlds: [{ ...worlds[0], state: 'api-linked', api: { member_role: 'contributor', membership: 'me' } } as never] });
    await other({ created_by: 'somebody' });
    key('Enter'); await settle();
    expect([(await disk()).motivations, said()]).toEqual([undefined, 'Not saved: you may not change Marit Vey any more.']);
    patchSlice('registry', { ...getState().registry, worlds });
    await store.deleteElement(J);
    vi.spyOn(toastManager, 'show').mockImplementation(() => {});
    key('Enter'); await settle();
    expect(vi.mocked(toastManager.show).mock.calls.map(c => c[0])).toEqual([]);
    expect(said()).toBe('Not saved: this Character is not in this world any more.');
  });
});

describe('where a text is stands once, with the newest', () => {
  const tieSaid = () => q('.atlas-tie > [role="status"]')!.textContent;

  it('on a Character\'s page: the word\'s own goes as what they want has landed, and a refused word stays told', async () => {
    await open(); await tie();
    expect(tieSaid()).toBe('Saved in its folder');
    typeIn('To go home'); key('Enter'); await settle();
    expect([tieSaid(), saved()]).toEqual(['', 'Saved in its folder']);
    const create = vi.spyOn(store, 'createElement').mockRejectedValueOnce(new Error('disk says no'));
    put2(word(), 'lodger'); key('Enter', word()); await settle();
    expect(create).toHaveBeenCalled();
    expect(tieSaid()).toBe('Not saved');
    typeIn('To go home soon'); key('Enter'); await settle();
    expect([tieSaid(), saved()]).toEqual(['Not saved', 'Saved in its folder']);
  });

  /** The notices that stand, as the real keys have them come and go. */
  const notices = (): (() => string[]) => {
    const stand = new Map<string, string>();
    vi.spyOn(toastManager, 'show').mockImplementation((text, _type, _ms, o) => { if (String(text).startsWith('Not saved, what')) stand.set(o!.dedupeKey!, String(text)); });
    vi.spyOn(toastManager, 'dismiss').mockImplementation(k => { stand.delete(k); });
    return () => [...stand.values()].map(t => t.replace('Not saved, what Marit Vey wants: ', ''));
  };

  it('told as not saved, and that text written after all: its notice goes, whichever opening wrote it', async () => {
    const stand = notices();
    // With the page.
    await open(); await tie(); failing(2);
    typeIn('To go home'); key('Enter'); await settle();
    await flushBeforeLeavingWorld(); await settle();
    expect(stand()).toEqual(['To go home']);
    await go(M);
    expect([(await disk()).motivations, stand()]).toEqual(['To go home', []]);
    // By Enter on the page it was told from.
    await other({ motivations: '' }); await refresh(); await go(J); failing(2);
    typeIn('To stay'); await flushBeforeLeavingWorld(); await settle();
    expect(stand()).toEqual(['To stay']);
    box().focus(); key('Enter'); await settle();
    expect([(await disk()).motivations, stand()]).toEqual(['To stay', []]);
    // From another opening.
    await go(M); await other({ motivations: '' }); await refresh(); await go(J); failing(2);
    typeIn('To leave'); await go(M);
    expect(stand()).toEqual(['To leave']);
    await go(J); typeIn('To leave'); key('Enter'); await settle();
    expect([(await disk()).motivations, stand()]).toEqual(['To leave', []]);
  });

  it('a notice about another text of theirs stays, to be copied', async () => {
    const stand = notices();
    await open(); await tie(); failing(2);
    typeIn('A long first text'); await go(M);
    await go(J); failing(2);
    typeIn('Another'); await flushBeforeLeavingWorld(); await settle();
    expect(stand()).toEqual(['A long first text', 'Another']);
    await go(M);
    expect([(await disk()).motivations, stand()]).toEqual(['Another', ['A long first text']]);
  });

  it('a PIN given while the page stands: the word\'s line no longer says that it is not online', async () => {
    const api = { api_key: 'k', world_id: 'x' } as never;
    await open(J, { state: 'api-linked', api }); await tie();
    expect(tieSaid()).toContain('not on onlyworlds.com yet');
    patchSlice('registry', { ...getState().registry, pin: '1234' } as never);
    word().blur(); box().blur(); await settle();
    expect(tieSaid()).toBe('Saved');
  });
});

describe('nothing typed is lost', () => {
  beforeEach(async () => { await open(); await tie(); });

  it('the page put away after a space: written without it, and the box is as it was under the hand', async () => {
    typeIn('To go ');
    seen('hidden'); await settle(); seen('visible');
    expect([(await disk()).motivations, box().value, saved()]).toEqual(['To go', 'To go ', 'Saved in its folder']);
    seen('hidden'); await settle(); seen('visible');
    expect(box().value).toBe('To go ');
    typeIn(''); seen('hidden'); await settle(); seen('visible');
    expect(box().value).toBe('');
  });

  it('one text is told once: the world left and then the page, and somebody gone and then the next page', async () => {
    const show = vi.spyOn(toastManager, 'show').mockImplementation(() => {});
    const told = () => show.mock.calls.map(c => c[0]).filter(t => t.startsWith('Not saved'));
    typeIn('To go home');
    await other({ motivations: 'To stay.' });
    await flushBeforeLeavingWorld(); await settle();
    await go(Q);
    expect(told()).toEqual(['Not saved, what Marit Vey wants: To go home']);
    show.mockClear();
    await other({ motivations: null });
    await refresh();
    await go(J);
    typeIn('To sleep');
    await store.deleteElement(J);
    await refresh(); await settle();
    box()?.blur(); await settle();
    await go(M);
    expect(told()).toEqual(['Not saved, what Marit Vey wants: To sleep']);
  });

  it('told as the world was to be left, and the person stays: a text asked for again is told again, and one that failed is tried again with the page', async () => {
    const show = vi.spyOn(toastManager, 'show').mockImplementation(() => {});
    const told = () => show.mock.calls.filter(c => c[0].startsWith('Not saved')).length;
    typeIn('To go home');
    await other({ motivations: 'To stay.' });
    await flushBeforeLeavingWorld(); await settle();
    expect(told()).toBe(1);
    typeIn('To go'); typeIn('To go home'); box().blur(); await settle();
    await flushBeforeLeavingWorld(); await settle();
    expect(told()).toBe(2);
    box().focus(); key('Enter'); await settle();
    await go(Q);
    expect(told()).toBe(3);
    show.mockClear();
    await open(M); await tie('uncle');
    const update = failing(2);
    typeIn('To rest');
    await flushBeforeLeavingWorld(); await settle();
    expect([told(), update.mock.calls.length, (await disk(M)).motivations]).toEqual([1, 2, undefined]);
    await go(Q);
    expect([told(), (await disk(M)).motivations]).toEqual([1, 'To rest']);
  });

  it('the short page gives way to the whole one: a refused text is told there and then, a failed one tried once more', async () => {
    const show = vi.spyOn(toastManager, 'show').mockImplementation(() => {});
    const told = () => show.mock.calls.filter(c => c[0].startsWith('Not saved')).map(c => [c[0], c[3]?.actions?.map(a => a.label)]);
    const press = (action: string) => q<HTMLButtonElement>(`[data-action="${action}"]`)!.click();
    /** Empty fields hidden on every page, as Settings does it: then no page is a short one. */
    const choose = () => patchSlice('registry', { ...getState().registry, editor_settings: { hide_empty_fields: true } });
    typeIn('To go home');
    await other({ motivations: 'To stay.' });
    box().blur(); await settle();
    press('show-all-fields'); await settle();
    expect(told()).toEqual([]);
    // Back to the short page: the text stands in its box as before.
    press('hide-empty-fields'); await settle();
    expect([box().value, told()]).toEqual(['To go home', []]);
    choose(); await settle();
    expect(line()).toBeNull();
    expect(told()).toEqual([['Not saved, what Marit Vey wants: To go home', ['Copy the text']]]);
    await go(Q);
    expect(told()).toHaveLength(1);
    show.mockClear();
    await open(M); await tie('uncle');
    failing();
    typeIn('To rest'); box().blur(); await settle();
    patchSlice('registry', { ...getState().registry, editor_settings: {} }); await settle();
    choose(); await settle();
    expect([(await disk(M)).motivations, told()]).toEqual(['To rest', []]);
  });

  it('a redraw and a sync leave the text in the box', async () => {
    typeIn('To go');
    await put('character', E, 'Edo Brandt');
    await refresh(); await settle();
    expect([box().value, document.activeElement === box()]).toEqual(['To go', true]);
    vi.spyOn(toastManager, 'error').mockImplementation(() => undefined as never);
    vi.spyOn(store, 'updateElementWith').mockRejectedValueOnce(new Error('no'));
    box().blur(); await settle();
    const node = box();
    await put('character', '0192a000-0000-7000-8000-000000000a09', 'Ares');
    await refresh(); await settle();
    expect(box()).not.toBe(node);
    expect([box().value, said()]).toEqual(['To go', 'Not saved']);
  });

  it('another page, the world left, and the page put away each write it first', async () => {
    const real = store.updateElementWith.bind(store);
    vi.spyOn(store, 'updateElementWith').mockImplementation(async (id, f) => { await later(20); return real(id, f); });
    typeIn('To go home');
    await flushBeforeLeavingWorld();
    expect((await disk()).motivations).toBe('To go home');
    typeIn('To go home soon');
    seen('hidden');
    await later(60);
    expect((await disk()).motivations).toBe('To go home soon');
    seen('visible');
    typeIn('To go home at last');
    await go(Q);
    await later(60);
    expect((await disk()).motivations).toBe('To go home at last');
  });
});

describe('on a Location\'s page', () => {
  const name = () => q<HTMLInputElement>('.atlas-who-name')!;
  const typeName = (text: string): void => { name().focus(); name().value = text; name().dispatchEvent(new Event('input', { bubbles: true })); };
  const say = async (text: string): Promise<void> => { typeName(text); q('.atlas-who-line')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle(); };
  const tieLine = () => q('.atlas-who .atlas-tie-line:not([hidden])');
  const byName = async (n: string) => (await store.listElements()).find(e => e.name === n) as unknown as Record<string, unknown>;
  beforeEach(async () => { await open(Q); await say('Edo Brandt'); await say('Oda Lund'); });

  it('takes the place of the line for the word once that is written, about the same one', async () => {
    expect([!!tieLine(), line()]).toEqual([true, null]);
    await tie('niece');
    expect([tieLine(), asks()]).toEqual([null, 'What does Oda Lund want?']);
    expect(q('.atlas-tie-said')!.textContent).toBe("Oda Lund is Edo Brandt's niece");
    expect(document.activeElement).toBe(box());
    typeIn('A boat of her own'); key('Enter');
    // The next name can be typed while the folder is slow.
    expect(document.activeElement).toBe(name());
    await settle();
    expect((await byName('Oda Lund')).motivations).toBe('A boat of her own');
    expect((await byName('Edo Brandt')).motivations).toBeUndefined();
    expect([box().value, saved()]).toEqual(['A boat of her own', 'Saved in its folder']);
  });

  it('where it all is now is said once: by the name, then by the word, then by what they want', async () => {
    const says = () => [...host.querySelectorAll<HTMLElement>('.atlas-who [role="status"], .atlas-who [data-role="want-saved"]')].map(x => x.textContent!).filter(x => x.includes('Saved'));
    expect(says()).toEqual(['Oda Lund is here. Saved in its folder.']);
    await tie('niece');
    expect(says()).toEqual(['Saved in its folder']);
    expect(q('.atlas-tie > [role="status"]')!.textContent).toBe('Saved in its folder');
    typeIn('A boat of her own'); key('Enter'); await settle();
    expect(says()).toEqual(['Saved in its folder']);
    expect(saved()).toBe('Saved in its folder');
  });

  it('a slow word about the one before leaves the line of whoever was made since', async () => {
    const real = store.createElement.bind(store);
    let land = (): void => {};
    const held = new Promise<void>(done => { land = done; });
    vi.spyOn(store, 'createElement').mockImplementation(async (...a: Parameters<typeof real>) => { if (String(a[0]) === 'relation') await held; return real(...a); });
    put2(word(), 'niece');
    await say('Tova Lund');
    const line = () => q('.atlas-who > [role="status"]')!.textContent;
    expect(line()).toBe('Tova Lund is here. Saved in its folder.');
    land(); await settle();
    expect((await store.listElements()).some(e => e.type === 'relation')).toBe(true);
    expect(line()).toBe('Tova Lund is here. Saved in its folder.');
  });

  it('Enter on the empty box goes on to the next name, and a word written by leaving its box moves no caret', async () => {
    put2(word(), 'niece'); name().focus(); await settle();
    expect([asks(), document.activeElement === name()]).toEqual(['What does Oda Lund want?', true]);
    box().focus(); key('Enter');
    expect(document.activeElement).toBe(name());
    expect(asks()).toBe('What does Oda Lund want?');
    box().focus();
    box().dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertLineBreak', bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(name());
  });

  it('the word back in its box has the place again', async () => {
    await tie('niece');
    q<HTMLButtonElement>('button.atlas-tie-said')!.click(); await settle();
    expect([!!tieLine(), line()]).toEqual([true, null]);
    key('Escape', word()); await settle();
    expect([tieLine(), asks()]).toEqual([null, 'What does Oda Lund want?']);
  });

  it('goes at the next name typed, and a text in it is written then; one refused is said', async () => {
    await tie('niece');
    typeIn('A boat of her own');
    typeName('T');
    await settle();
    expect(q('[data-role="want"]')).toBeNull();
    expect((await byName('Oda Lund')).motivations).toBe('A boat of her own');
    expect(name().value).toBe('T');
    await say('Tova Lund');
    await tie('sister');
    const show = vi.spyOn(toastManager, 'show').mockImplementation(() => {});
    typeIn('To sleep');
    await other({ motivations: 'To wake.' }, (await byName('Tova Lund')).id as string);
    typeName('U');
    await settle();
    expect((await byName('Tova Lund')).motivations).toBe('To wake.');
    expect(show.mock.calls.map(c => c[0])).toEqual(['Not saved, what Tova Lund wants: To sleep']);
  });
});
