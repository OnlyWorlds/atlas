/**
 * The line on a new Character's page that says who they are to another (`src/middle/element-detail-tie.ts`,
 * 1.150.0): written on Enter or when it is left, once; what it says afterwards, taken away again, and what a
 * refusal, another window, a choice of whose and a page left meanwhile do with the word.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { patchSlice } from '../../src/core/state';
import { setActiveStore } from '../../src/core/active-store';
import { defaultRegistry, type Element, type WorldRegistryEntry } from '../../src/core/types';
import { mountElementDetail } from '../../src/middle/element-detail';
import { persistFieldPatch } from '../../src/middle/element-detail-fields';
import { resetShortPagesForTests } from '../../src/middle/element-detail-short';
import { flushBeforeLeavingWorld } from '../../src/core/leave-flush';
import { toastManager } from '../../src/ui/toast-manager';
import { MockFolderStore } from '../fixtures/mock-folder-store';

const W = 'w-tie';
const J = '0192a000-0000-7000-8000-000000000a01';
const M = '0192a000-0000-7000-8000-000000000a02';
const E = '0192a000-0000-7000-8000-000000000a03';
const Q = '0192a000-0000-7000-8000-000000000b01';

let store: MockFolderStore;
let host: HTMLElement;
let unmount: () => void = () => {};

const settle = async () => { for (let i = 0; i < 15; i++) await new Promise(r => setTimeout(r, 0)); };
const later = (ms: number) => new Promise(done => setTimeout(done, ms));
const q = <T extends HTMLElement = HTMLElement>(sel: string): T | null => host.querySelector<T>(sel);
const box = () => q<HTMLTextAreaElement>('.atlas-tie-word')!;
const list = () => q<HTMLSelectElement>('.atlas-tie-list');
const line = () => q('.atlas-tie-line')!.textContent;
const rows = () => [...host.querySelectorAll<HTMLElement>('.atlas-tie-row')].map(r => [...r.querySelectorAll('.atlas-tie-said, .atlas-tie-acts button')].map(c => c.textContent).join(' | '));
const said = () => q('[data-role="tie"] [role="status"]')!.textContent;
const relations = async () => (await store.listElements()).filter(e => e.type === 'relation') as unknown as Array<Record<string, unknown>>;
const pressRow = (what: string, i = 0) => [...host.querySelectorAll<HTMLButtonElement>('.atlas-tie-row button')].filter(b => b.textContent === what)[i];
const typeIn = (text: string): void => {
  box().focus();
  box().value = text;
  box().dispatchEvent(new Event('input', { bubbles: true }));
};
const key = (k: string, on: HTMLElement = box()): KeyboardEvent => {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
  on.dispatchEvent(e);
  return e;
};
async function put(type: string, id: string, name: string, extra: Record<string, unknown> = {}): Promise<void> {
  await store.createElementVerbatim(type as never, { id, type, name, ...extra } as unknown as Element);
}
const refresh = async (): Promise<void> => patchSlice('data', { elements: await store.listElements(), loading: false } as never);
async function open(id = J, entry: Partial<WorldRegistryEntry> = {}): Promise<void> {
  patchSlice('registry', { ...defaultRegistry(), editor_settings: {}, worlds: [{ id: W, name: 'W', state: 'local-only', ...entry } as WorldRegistryEntry] });
  patchSlice('active', { worldId: W, meta: { id: W, name: 'W' } } as never);
  await refresh();
  window.location.hash = `#/w/${W}/element/${id}`;
  unmount = mountElementDetail(host);
}
const go = async (id: string): Promise<void> => { window.location.hash = `#/w/${W}/element/${id}`; await settle(); };

beforeEach(async () => {
  store = new MockFolderStore();
  let minute = 0;
  store.setClock(() => new Date(Date.UTC(2026, 11, 29, 10, minute++)).toISOString());
  setActiveStore(store as never);
  host = document.createElement('div');
  document.body.appendChild(host);
  await put('character', M, 'Marit Oske', { description: 'Mends nets.' });
  await put('location', Q, 'Hallow Quay');
  await put('character', J, 'Joren Oske');
});
afterEach(async () => {
  unmount();
  await settle();
  resetShortPagesForTests();
  setActiveStore(null);
  document.body.innerHTML = '';
  window.location.hash = '';
  patchSlice('active', null);
  patchSlice('registry', defaultRegistry());
  patchSlice('data', { elements: [], loading: false } as never);
  vi.restoreAllMocks();
});

describe('the line', () => {
  it('stands under the ticks: one other is named, several are a list with the last touched first', async () => {
    await open();
    expect(line()).toBe('is Marit Oske\'s');
    expect(box().getAttribute('aria-label')).toBe('Who Joren Oske is to Marit Oske');
    expect(list()).toBeNull();
    const ticks = q('.atlas-belong-ticks')!;
    expect(ticks.compareDocumentPosition(q('[data-role="tie"]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    unmount();
    await put('character', E, 'Ares');
    await go(M);
    await open();
    expect([...list()!.options].map(o => o.textContent)).toEqual(['Ares', 'Marit Oske']);
    expect(list()!.value).toBe(E);
    expect(q('.atlas-tie-who')!.lastElementChild!.textContent).toBe('\'');
    list()!.value = M;
    list()!.dispatchEvent(new Event('change', { bubbles: true }));
    expect(q('.atlas-tie-who')!.lastElementChild!.textContent).toBe('\'s');
  });

  it('is on no Location\'s page, and left empty it writes nothing', async () => {
    await open(Q);
    expect(q('[data-role="tie"]')).toBeNull();
    await go(J);
    typeIn('   ');
    box().blur();
    await settle();
    expect(await relations()).toEqual([]);
  });
});

describe('a word written', () => {
  it('on Enter, once, though the box is left right after; then the line says it and the box is empty for the next', async () => {
    await open();
    typeIn('  debtor ');
    key('Enter');
    expect(box().readOnly).toBe(true);
    key('Enter');
    box().blur();
    await settle();
    const all = await relations();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ name: 'Joren Oske, debtor of Marit Oske', supertype: 'Personal', subtype: 'debtor', actor: J, characters: [M] });
    expect(rows()).toEqual(['is Marit Oske\'s debtor | Open | Take away']);
    expect(box().value).toBe('');
    expect(box().readOnly).toBe(false);
    expect(said()).toBe('Saved in its folder');
  });

  it('when the line is left; the focus stays in the box after Enter', async () => {
    await open();
    typeIn('brother');
    box().blur();
    await settle();
    expect(rows()).toEqual(['is Marit Oske\'s brother | Open | Take away']);
    typeIn('debtor');
    key('Enter');
    await settle();
    expect(document.activeElement).toBe(box());
    expect(rows()).toHaveLength(2);
    expect((await relations()).map(r => [r.supertype, r.subtype])).toEqual([['Kinship', 'brother'], ['Personal', 'debtor']]);
  });

  it('a word the family tree has a shape for is said again as it was typed', async () => {
    await open();
    typeIn('son');
    key('Enter');
    await settle();
    expect(await relations()).toMatchObject([{ name: 'Joren Oske, son of Marit Oske', subtype: 'Parent', actor: M, characters: [J] }]);
    expect(rows()).toEqual(['is Marit Oske\'s son | Open | Take away']);
  });

  it('"mother of" and "mother" are one word', async () => {
    await open();
    typeIn('mother of');
    key('Enter');
    await settle();
    typeIn('mother');
    key('Enter');
    await settle();
    expect(await relations()).toMatchObject([{ name: 'Joren Oske, mother of Marit Oske', supertype: 'Kinship', subtype: 'Parent' }]);
    expect(rows()).toEqual(['is Marit Oske\'s mother | Open | Take away']);
    expect(said()).toBe('Marit Oske is Joren Oske\'s child already.');
  });

  it('a second time in either case it is there already, and nothing is written', async () => {
    await open();
    typeIn('rival');
    key('Enter');
    await settle();
    typeIn('Rival');
    key('Enter');
    await settle();
    expect(await relations()).toHaveLength(1);
    expect(said()).toBe('Joren Oske is Marit Oske\'s Rival already.');
    expect(box().value).toBe('');
  });

  it('Escape empties the box and writes nothing; on an empty box it is somebody else\'s', async () => {
    await open();
    typeIn('rival');
    expect(key('Escape').defaultPrevented).toBe(true);
    expect(box().value).toBe('');
    expect(key('Escape').defaultPrevented).toBe(false);
    box().blur();
    await settle();
    expect(await relations()).toEqual([]);
  });

  it('a sentence is kept whole, named after the two, and said whole', async () => {
    const word = 'late husband\'s brother, who was steering the night he drowned';
    await open();
    typeIn(word);
    key('Enter');
    await settle();
    expect(await relations()).toMatchObject([{ name: `Joren Oske to Marit Oske: ${word}`, supertype: 'Personal', subtype: word }]);
    expect(rows()).toEqual([`is Marit Oske's ${word} | Open | Take away`]);
  });

  it('the box says when it is full, and not before; a phone\'s own Enter saves', async () => {
    await open();
    const full = () => q('[data-role="tie-full"]')!.textContent;
    expect(box().maxLength).toBe(128);
    typeIn('x'.repeat(127));
    expect(full()).toBe('');
    typeIn('x'.repeat(128));
    expect(full()).toBe('That\'s as long as it can be here. There\'s room for the rest on its own page.');
    const e = new InputEvent('beforeinput', { inputType: 'insertLineBreak', bubbles: true, cancelable: true });
    box().dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    await settle();
    expect((await relations())[0].subtype).toBe('x'.repeat(128));
    expect(full()).toBe('');
  });

  it('a break that comes in another way is a space; what is pasted fits what is there', async () => {
    await open();
    typeIn('old\r\nfriend');
    expect(box().value).toBe('old friend');
    typeIn('x'.repeat(120));
    box().setSelectionRange(120, 120);
    const e = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(e, 'clipboardData', { value: { getData: () => 'one\ntwo three four' } });
    box().dispatchEvent(e);
    expect(box().value).toBe(`${'x'.repeat(120)}one two `);
  });

  it('typed text is text', async () => {
    await open();
    typeIn('<img src=x onerror=alert(1)>');
    key('Enter');
    await settle();
    expect(host.querySelector('.atlas-tie img')).toBeNull();
    expect(rows()[0]).toContain('<img src=x onerror=alert(1)>');
  });

  it('a pasted line break is a space', async () => {
    await open();
    box().focus();
    const e = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(e, 'clipboardData', { value: { getData: () => 'old\r\nfriend' } });
    box().dispatchEvent(e);
    expect(box().value).toBe('old friend');
    key('Enter');
    await settle();
    expect((await relations())[0].subtype).toBe('old friend');
  });
});

describe('leaving the line, and not leaving it', () => {
  it('to the list of whose it is: the word waits, and is said of the one chosen', async () => {
    await put('character', E, 'Ares');
    await open();
    typeIn('debtor');
    list()!.focus();
    await settle();
    expect(await relations()).toEqual([]);
    list()!.value = M;
    list()!.dispatchEvent(new Event('change', { bubbles: true }));
    list()!.blur();
    await settle();
    expect(await relations()).toMatchObject([{ actor: J, characters: [M] }]);
  });

  it('a browser that gives the list no focus: the word is written at the next press elsewhere', async () => {
    await put('character', E, 'Ares');
    await open();
    typeIn('debtor');
    list()!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    box().blur();
    await settle();
    expect(await relations()).toEqual([]);
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await settle();
    expect(await relations()).toHaveLength(1);
    // The press ends, so nothing waits for it.
    document.body.dispatchEvent(new Event('pointerup', { bubbles: true }));
    await later(350);
  });

  it('to a press on a line above: the write begins, and the pressed node stays for the press to land on', async () => {
    await open();
    typeIn('debtor');
    key('Enter');
    await settle();
    typeIn('rival');
    const press = pressRow('Open');
    box().blur();
    expect(box().readOnly).toBe(true);
    expect(press.isConnected).toBe(true);
    press.click();
    expect(window.location.hash).toContain((await relations())[0].id as string);
    await settle();
    expect(await relations()).toHaveLength(2);
  });

  it('the page put away or closed: what is typed is written, as the Description is', async () => {
    const seen = (state: 'hidden' | 'visible'): void => {
      Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    await open();
    seen('hidden');
    await settle();
    expect(await relations()).toEqual([]);
    typeIn('debtor');
    seen('hidden');
    seen('hidden');
    await settle();
    seen('visible');
    expect((await relations()).map(r => r.subtype)).toEqual(['debtor']);
    // It stands there with a way to take it back, and the box is ready for the next.
    expect(rows()).toEqual(['is Marit Oske\'s debtor | Open | Take away']);
    expect(box().value).toBe('');
  });

  it('another window beside it takes the focus: half a word is not written', async () => {
    await open();
    typeIn('bro');
    // The box keeps being the page's focused element, as a browser has it then.
    box().dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    await settle();
    expect(await relations()).toEqual([]);
    expect(box().value).toBe('bro');
  });

  it('another page: the word is written, and a refusal is said there', async () => {
    await open();
    typeIn('debtor');
    await go(Q);
    expect(await relations()).toHaveLength(1);
    await go(J);
    // It held as the page opened: no Take away.
    expect(rows()).toEqual(['is Marit Oske\'s debtor | Open']);
    const show = vi.spyOn(toastManager, 'show');
    vi.spyOn(store, 'createElement').mockRejectedValue(new Error('disk says no'));
    typeIn('rival');
    await go(Q);
    expect(show.mock.calls.some(c => String(c[0]) === 'Not saved: Joren Oske is Marit Oske\'s rival.')).toBe(true);
    expect(show.mock.calls.every(c => !String(c[0]).includes('disk says no'))).toBe(true);
  });

  it('the world: the word is written before it goes', async () => {
    const real = store.createElement.bind(store);
    vi.spyOn(store, 'createElement').mockImplementation(async (...a) => { await later(20); return real(...a); });
    await open();
    typeIn('debtor');
    await flushBeforeLeavingWorld();
    expect(await relations()).toHaveLength(1);
  });
});

describe('a word refused', () => {
  it('stays in the box and is said; leaving the box does not try again, Enter does', async () => {
    await open();
    const create = vi.spyOn(store, 'createElement').mockRejectedValueOnce(new Error('disk says no'));
    typeIn('debtor');
    key('Enter');
    await settle();
    expect(box().value).toBe('debtor');
    expect(box().readOnly).toBe(false);
    expect(said()).toBe('Not saved');
    box().blur();
    await settle();
    expect(create).toHaveBeenCalledTimes(1);
    box().focus();
    key('Enter');
    await settle();
    expect(await relations()).toHaveLength(1);
  });

  it('the other gone from the folder, or the right to add gone: nothing is made, and why is said', async () => {
    await put('character', E, 'Ares');
    await open();
    list()!.value = M;
    list()!.dispatchEvent(new Event('change', { bubbles: true }));
    await store.deleteElement(M);
    typeIn('debtor');
    key('Enter');
    await settle();
    expect(await relations()).toEqual([]);
    expect(said()).toMatch(/^Not saved: .* is not in this world any more\.$/);
    // The word is of nobody else unless it is asked for.
    expect(box().value).toBe('debtor');
    box().blur();
    await settle();
    expect(await relations()).toEqual([]);
  });

  it('a third parent is said, in the family tree\'s words', async () => {
    await put('character', E, 'Ares');
    for (const [id, p] of [['0192a000-0000-7000-8000-000000000d01', M], ['0192a000-0000-7000-8000-000000000d02', E]]) {
      await put('relation', id, '', { supertype: 'Kinship', subtype: 'Parent', actor: p, characters: [J] });
    }
    await put('character', '0192a000-0000-7000-8000-000000000a04', 'Ebba');
    await open();
    expect(rows()).toEqual(['Marit Oske is Joren Oske\'s parent | Open', 'Ares is Joren Oske\'s parent | Open']);
    typeIn('son');
    key('Enter');
    await settle();
    expect(said()).toBe('Not saved: Joren Oske has two parents already.');
  });
});

describe('the tie\'s own page', () => {
  it('is short, Description first and nothing of the four its title says, and stays so with two sentences in it', async () => {
    await open();
    typeIn('deckhand');
    key('Enter');
    await settle();
    const id = (await relations())[0].id as string;
    await go(id);
    const fields = () => [...host.querySelectorAll<HTMLElement>('.atlas-detail-section [data-field]')].map(f => f.dataset.field);
    expect(fields()).toEqual(['description']);
    const text = q<HTMLTextAreaElement>('.atlas-short-text')!;
    text.focus();
    text.value = 'She never told him why she came aboard. He has not asked.';
    text.dispatchEvent(new Event('input', { bubbles: true }));
    text.blur();
    await settle();
    await store.updateElement(id, { background: 'Old.' } as Partial<Element>);
    await refresh();
    await go(J);
    await go(id);
    expect(fields()).toEqual(['description', 'background']);
    // Everything is one press away, the four among it.
    q<HTMLButtonElement>('[data-action="show-all-fields"]')!.click();
    expect(fields().slice(0, 2)).toEqual(['description', 'background']);
    expect(fields()).toEqual(expect.arrayContaining(['supertype', 'subtype', 'actor', 'characters']));
  });
});

describe('put right on its own page', () => {
  it('the title, renamed there, takes the word along in one write; the word takes the title', async () => {
    await open();
    typeIn('deckhand');
    key('Enter');
    await settle();
    const id = (await relations())[0].id as string;
    await go(id);
    const update = vi.spyOn(store, 'updateElement');
    q('[data-role="element-name"]')!.click();
    await settle();
    const title = q<HTMLInputElement>('.atlas-element-name-input')!;
    title.value = 'Joren Oske, first mate of Marit Oske';
    title.blur();
    await settle();
    expect(update).toHaveBeenCalledTimes(1);
    expect((await relations())[0]).toMatchObject({ name: 'Joren Oske, first mate of Marit Oske', subtype: 'first mate', supertype: 'Personal', actor: J, characters: [M] });
    await persistFieldPatch((await store.getElement(id))!, 'subtype', 'captain');
    expect(update).toHaveBeenCalledTimes(2);
    expect((await relations())[0]).toMatchObject({ name: 'Joren Oske, captain of Marit Oske', subtype: 'captain' });
    await go(J);
    expect(rows()).toEqual(['is Marit Oske\'s captain | Open']);
  });
});

describe('a tie\'s own page', () => {
  it('says in its empty Description what there is to write, and no other page does', async () => {
    const text = () => q<HTMLTextAreaElement>('.atlas-short-text');
    await open();
    expect(text()!.placeholder).toBe('');
    typeIn('deckhand');
    key('Enter');
    await settle();
    const id = (await relations())[0].id as string;
    await go(id);
    expect(text()!.placeholder).toBe('The story behind it');
    // A hint, and no name: the box is still called Description.
    expect(text()!.labels![0].textContent).toBe('Description');
    // Once something is written it is a Description like any other.
    text()!.value = 'She hired him the winter the boat came back empty.';
    text()!.dispatchEvent(new Event('input', { bubbles: true }));
    text()!.dispatchEvent(new Event('blur'));
    await settle();
    await go(J);
    await go(id);
    expect(text()).toBeNull();
    expect(host.innerHTML).not.toContain('The story behind it');
    // A Relation with a name of its own is no tie.
    await put('relation', E, 'How he came aboard', { characters: [J, M] });
    await refresh();
    await go(E);
    expect(text()!.placeholder).toBe('');
  });
});

describe('the foot of a page', () => {
  const foot = () => q('.atlas-detail-meta')!.textContent!;
  it('says nothing of a server in a world that has none, unless the element was on one', async () => {
    await open();
    expect(foot()).toContain('Updated locally');
    expect(foot()).not.toContain('Server');
    await put('character', E, 'Ares');
    await store.stampServerUpdatedAt(E, 'character', '2026-12-01T10:00:00Z');
    await refresh();
    await go(E);
    expect(foot()).toContain('Server: ');
    expect(foot()).not.toContain('Not synced');
  });
  it('says so in a world on OnlyWorlds', async () => {
    await open(J, { state: 'api-linked', api: { member_role: 'owner' } } as never);
    expect(foot()).toContain('Server: Not synced');
  });
});

describe('a sentence\'s own page', () => {
  it('says it whole, where the title has room for its beginning; a word\'s has it in the title alone', async () => {
    await open();
    for (const w of ['late husband\'s brother, who steered', 'deckhand']) { typeIn(w); key('Enter'); await settle(); }
    const [sentence, word] = (await relations()).map(r => r.id as string);
    await go(sentence);
    expect(q('[data-role="tie-whole"]')!.textContent).toBe('Joren Oske is Marit Oske\'s late husband\'s brother, who steered.');
    // Said once: the title names the two, its tooltip the element, and a press opens the name whole.
    const title = () => q('[data-role="element-name"]')!;
    const name = 'Joren Oske to Marit Oske: late husband\'s brother, who steered';
    expect([title().textContent, title().title]).toEqual(['Joren Oske and Marit Oske', `${name}\nClick to rename`]);
    title().click();
    await settle();
    const input = title().querySelector('input')!;
    expect(input.value).toBe(name);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await settle();
    expect(title().textContent).toBe('Joren Oske and Marit Oske');
    expect((await relations()).map(r => r.name)).toContain(name);
    await go(word);
    expect(title().textContent).toBe('Joren Oske, deckhand of Marit Oske');
    expect(q('[data-role="tie-whole"]')).toBeNull();
    await go(M);
    expect(q('[data-role="tie-whole"]')).toBeNull();
  });
});

describe('put right', () => {
  const words = (i = 0) => [...host.querySelectorAll<HTMLButtonElement>('button.atlas-tie-said')][i];
  const say = async (word: string): Promise<string> => { typeIn(word); key('Enter'); await settle(); return (await relations()).slice(-1)[0].id as string; };
  const press = async (i = 0): Promise<void> => { words(i).click(); await settle(); };

  it('a press on the words has them in the box, whose it is with them; Enter writes the same Relation anew', async () => {
    await put('character', E, 'Ares');
    await open();
    list()!.value = M;
    list()!.dispatchEvent(new Event('change', { bubbles: true }));
    const id = await say('deckhnd');
    list()!.value = E;
    list()!.dispatchEvent(new Event('change', { bubbles: true }));
    expect(words().getAttribute('aria-label')).toBe('Change: is Marit Oske\'s deckhnd');
    await press();
    expect([box().value, list()!.value, document.activeElement]).toEqual(['deckhnd', M, box()]);
    expect(q('.atlas-tie-row')!.classList.contains('is-in-hand')).toBe(true);
    typeIn('deckhand, and then some');
    key('Enter');
    await settle();
    expect(await relations()).toMatchObject([{ id, name: 'Joren Oske to Marit Oske: deckhand, and then some', supertype: 'Personal', subtype: 'deckhand, and then some', actor: J, characters: [M] }]);
    expect(await relations()).toHaveLength(1);
    expect(rows()).toEqual(['is Marit Oske\'s deckhand, and then some | Open | Take away']);
    expect([box().value, said()]).toEqual(['', 'Saved in its folder']);
    // As it is written now, it can be put right again, and taken away.
    await press();
    typeIn('deckhand');
    box().blur();
    await settle();
    expect(rows()).toEqual(['is Marit Oske\'s deckhand | Open | Take away']);
    pressRow('Take away').click();
    await settle();
    expect(await relations()).toEqual([]);
  });

  it('a word of another kind takes its own shape, and gives it back', async () => {
    await open();
    const id = await say('debtor');
    const now = async () => { const r = (await relations())[0]; return [r.id, r.supertype, r.subtype, r.actor ?? null, r.characters]; };
    for (const [word, fields] of [
      ['son', ['Kinship', 'Parent', M, [J]]], ['wife', ['Kinship', 'Marriage', null, [J, M]]], ['mother', ['Kinship', 'Parent', J, [M]]], ['rival', ['Personal', 'rival', J, [M]]],
    ] as const) {
      await press();
      typeIn(word);
      key('Enter');
      await settle();
      expect(await now(), word).toEqual([id, ...fields]);
    }
  });

  it('into a word that is looked up as the one it had: the line it changes is no other line', async () => {
    await open();
    for (const [was, becomes] of [['debtor', 'Debtor'], ['son', 'daughter']]) {
      await say(was);
      await press((await relations()).length - 1);
      typeIn(becomes);
      key('Enter');
      await settle();
      expect(said()).toBe('Saved in its folder');
    }
    expect(rows()).toEqual(['is Marit Oske\'s Debtor | Open | Take away', 'is Marit Oske\'s daughter | Open | Take away']);
  });

  it('Escape, nothing changed, or the box emptied: it stays as it was, and nothing is written', async () => {
    await open();
    await say('debtor');
    const update = vi.spyOn(store, 'updateElementWith');
    for (const leave of [
      () => { typeIn('something else'); key('Escape'); }, () => { key('Enter'); }, () => { box().blur(); }, () => { typeIn(''); box().blur(); },
    ]) {
      await press();
      expect(box().value).toBe('debtor');
      leave();
      await settle();
      expect([box().value, q('.is-in-hand')]).toEqual(['', null]);
    }
    expect(update).not.toHaveBeenCalled();
    expect(rows()).toEqual(['is Marit Oske\'s debtor | Open | Take away']);
    // And the next word is a new one.
    await say('rival');
    expect(await relations()).toHaveLength(2);
  });

  it('the page put away with it in hand writes nothing; back again, the words and the line are still in hand', async () => {
    const seen = (state: 'hidden' | 'visible'): void => {
      Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    const word = 'late husband\'s brother, who was steering the night he drowned';
    await open();
    const id = await say(word);
    for (const typed of ['la', word, '']) {
      await press();
      typeIn(typed);
      seen('hidden');
      await settle();
      seen('visible');
      await settle();
      expect(await relations(), typed).toMatchObject([{ id, subtype: word }]);
      expect([box().value, q('.is-in-hand') !== null], typed).toEqual([typed, true]);
      key('Escape');
    }
    await press();
    typeIn('la');
    seen('hidden');
    seen('visible');
    typeIn('late husband');
    key('Enter');
    await settle();
    expect(await relations()).toMatchObject([{ id, subtype: 'late husband' }]);
  });

  it('Escape puts it down with the box empty too, from the box or the list; the next word is a new one', async () => {
    await put('character', E, 'Ares');
    await open();
    list()!.value = M;
    list()!.dispatchEvent(new Event('change', { bubbles: true }));
    const id = await say('late husband\'s brother, who steered');
    for (const from of [() => box(), () => { list()!.focus(); return list()!; }]) {
      await press();
      typeIn('');
      expect(key('Escape', from()).defaultPrevented).toBe(true);
      expect(q('.is-in-hand')).toBeNull();
    }
    // Nothing in hand and nothing typed: Escape is somebody else's again.
    expect(key('Escape').defaultPrevented).toBe(false);
    await say('rival');
    expect((await relations()).map(r => [r.id === id, r.subtype])).toEqual([[true, 'late husband\'s brother, who steered'], [false, 'rival']]);
  });

  it('every other way off the line lets it go, with the box emptied or as it was: a new word never lands on it', async () => {
    await put('character', E, 'Ares');
    await open();
    list()!.value = M;
    list()!.dispatchEvent(new Event('change', { bubbles: true }));
    const id = await say('debtor');
    await say('rival');
    const update = vi.spyOn(store, 'updateElementWith');
    const debtor = () => host.querySelector<HTMLElement>(`[data-tie-id="${id}"]`)!;
    const ways: Array<[string, () => Promise<void> | void]> = [
      ['a tick', () => { const tick = q<HTMLInputElement>('[data-tie="here"]')!; tick.focus(); tick.click(); }],
      ['the Description', () => { q('.atlas-short-text')!.focus(); }],
      ['another row taken away', async () => { const b = [...host.querySelectorAll<HTMLButtonElement>('.atlas-tie-row button')].filter(x => x.textContent === 'Take away')[1]; b.focus(); b.click(); await settle(); await say('rival'); }],
      ['somebody else chosen, then left', () => { list()!.focus(); list()!.value = E; list()!.dispatchEvent(new Event('change', { bubbles: true })); typeIn(''); box().blur(); }],
      ['Enter', () => { key('Enter'); }],
    ];
    for (const empty of [false, true]) for (const [way, leave] of ways) {
      debtor().querySelector<HTMLButtonElement>('button.atlas-tie-said')!.click();
      await settle();
      expect(q('.is-in-hand'), way).not.toBeNull();
      if (empty) typeIn('');
      await leave();
      await settle();
      expect([q('.is-in-hand'), box().value], way).toEqual([null, '']);
    }
    expect(update.mock.calls.filter(c => c[0] === id)).toEqual([]);
    expect((await relations()).find(r => r.id === id)).toMatchObject({ subtype: 'debtor', characters: [M] });
  });

  it('another row\'s Open, and the page come back to: nothing is in hand', async () => {
    await open();
    const id = await say('debtor');
    const other = await say('rival');
    await press();
    typeIn('');
    const b = pressRow('Open', 1);
    b.focus();
    b.click();
    await settle();
    expect(window.location.hash).toContain(other);
    await go(J);
    expect([q('.is-in-hand'), box().value]).toEqual([null, '']);
    await say('heir');
    expect((await relations()).find(r => r.id === id)!.subtype).toBe('debtor');
    expect(await relations()).toHaveLength(3);
  });

  it('whose it was gone from the world: the words are no longer of that line', async () => {
    await put('character', E, 'Ares');
    await open();
    list()!.value = M;
    list()!.dispatchEvent(new Event('change', { bubbles: true }));
    const id = await say('debtor');
    await press();
    typeIn('heir');
    await store.deleteElement(M);
    patchSlice('data', { elements: await store.listElements(), loading: false } as never);
    list()!.dispatchEvent(new Event('change', { bubbles: true }));
    key('Enter');
    await settle();
    // Ares is the one left: the word is a new line of theirs, and the old one says what it said.
    expect((await relations()).map(r => [r.id === id, r.subtype])).toEqual([[true, 'debtor'], [false, 'heir']]);
  });

  it('with something added since it is left alone, the words kept in the box, and why is said', async () => {
    await open();
    const id = await say('debtor');
    await press();
    await store.updateElement(id, { description: 'Forty marks.' } as Partial<Element>);
    typeIn('heir');
    key('Enter');
    await settle();
    expect(await relations()).toMatchObject([{ subtype: 'debtor', description: 'Forty marks.' }]);
    expect(box().value).toBe('heir');
    expect(said()).toBe('Not saved: more was written on Joren Oske, debtor of Marit Oske since. It can be changed on its own page.');
  });

  it('into a word another line says already: that is said, and this one stays', async () => {
    await open();
    await say('debtor');
    await say('rival');
    await press(1);
    typeIn('Debtor');
    key('Enter');
    await settle();
    expect((await relations()).map(r => r.subtype)).toEqual(['debtor', 'rival']);
    expect(said()).toBe('Joren Oske is Marit Oske\'s Debtor already.');
  });

  it('a word typed and not written yet is written before the other is taken up; one refused is not written over', async () => {
    await open();
    await say('debtor');
    typeIn('rival');
    box().blur();
    await press();
    expect((await relations()).map(r => r.subtype)).toEqual(['debtor', 'rival']);
    expect(box().value).toBe('debtor');
    key('Escape');
    vi.spyOn(store, 'createElement').mockRejectedValue(new Error('disk says no'));
    typeIn('heir');
    key('Enter');
    await settle();
    await press();
    expect(box().value).toBe('heir');
    expect(said()).toBe('The words in the box are not saved yet. Press Enter to try them again, or Escape to let them go.');
  });

  it.each([['its own row', 0], ['another', 1]])('words of a line in hand that were refused stay in the box at a press on %s', async (_row, i) => {
    await open();
    await say('debtor');
    await say('rival');
    await press();
    vi.spyOn(store, 'updateElementWith').mockRejectedValueOnce(new Error('disk says no'));
    typeIn('the man I owe for the boat');
    key('Enter');
    await settle();
    await press(i);
    expect(box().value).toBe('the man I owe for the boat');
    expect(said()).toMatch(/^The words in the box are not saved yet/);
    // Tried again they land on the line they are of; let go, the next press takes.
    key('Enter');
    await settle();
    expect((await relations()).map(r => r.subtype)).toEqual(['the man I owe for the boat', 'rival']);
    await press(1);
    expect(box().value).toBe('rival');
  });

  it('put right, and Take away pressed straight from the box: it goes, and nothing is said of a change', async () => {
    await open();
    const info = vi.spyOn(toastManager, 'info');
    await say('debtor');
    const real = store.updateElementWith.bind(store);
    vi.spyOn(store, 'updateElementWith').mockImplementation(async (...a) => { await later(60); return real(...a); });
    await press();
    typeIn('creditor');
    const b = pressRow('Take away');
    b.focus();
    b.click();
    await later(200);
    await settle();
    expect(await relations()).toEqual([]);
    expect(info).not.toHaveBeenCalled();
    expect(window.location.hash).toContain(J);
    expect([rows(), box().value, said()]).toEqual([[], '', 'Taken away']);
  });

  it.each([['put right', 'creditor'], ['as they were', 'debtor']])('its line gone meanwhile, Enter writes the words %s as a new line', async (_how, word) => {
    await open();
    const id = await say('debtor');
    await press();
    await store.deleteElement(id);
    patchSlice('data', { elements: await store.listElements(), loading: false } as never);
    typeIn(word);
    key('Enter');
    await settle();
    const now = await relations();
    expect(now).toMatchObject([{ name: `Joren Oske, ${word} of Marit Oske`, subtype: word, actor: J, characters: [M] }]);
    expect(now[0].id).not.toBe(id);
    expect(rows()).toEqual([`is Marit Oske's ${word} | Open | Take away`]);
  });

  it('its line gone meanwhile and the words left as they were: nothing comes back', async () => {
    await open();
    const id = await say('debtor');
    await press();
    await store.deleteElement(id);
    patchSlice('data', { elements: await store.listElements(), loading: false } as never);
    box().blur();
    await settle();
    expect(await relations()).toEqual([]);
  });

  it('what held as the page opened is words, no press', async () => {
    await open();
    await say('debtor');
    await go(Q);
    await go(J);
    expect(rows()).toHaveLength(1);
    expect(words()).toBeUndefined();
  });
});

describe('a write that failed', () => {
  /** The first `n` creates fail, as a busy disk does. */
  const failing = (n: number) => {
    const real = store.createElement.bind(store);
    let tried = 0;
    return vi.spyOn(store, 'createElement').mockImplementation(async (...a) => { if (tried++ < n) throw new Error('disk busy'); return real(...a); });
  };
  const notSaved = (show: { mock: { calls: unknown[][] } }) => show.mock.calls.filter(c => String(c[0]) === 'Not saved: Joren Oske is Marit Oske\'s debtor.').length;

  it.each([
    ['seen on the page, then the page left', async () => { key('Enter'); await settle(); await go(M); }],
    ['seen on the page, then the room left', async () => { key('Enter'); await settle(); unmount(); await settle(); }],
    ['seen on the page, then the world left', async () => { key('Enter'); await settle(); await flushBeforeLeavingWorld(); }],
    ['as the page is left', async () => { await go(M); }],
    ['as the world is left', async () => { await flushBeforeLeavingWorld(); }],
    ['under way as the world is left', async () => { key('Enter'); await flushBeforeLeavingWorld(); }],
  ])('%s: once more, and it is written', async (_when, leave) => {
    await open();
    const show = vi.spyOn(toastManager, 'show');
    const create = failing(1);
    typeIn('debtor');
    await leave();
    expect((await relations()).map(r => r.subtype)).toEqual(['debtor']);
    expect(create).toHaveBeenCalledTimes(2);
    expect(notSaved(show)).toBe(0);
  });

  it.each([
    ['the page left', async () => { key('Enter'); await settle(); await go(M); }],
    ['the world left', async () => { key('Enter'); await settle(); await flushBeforeLeavingWorld(); }],
    ['the page left with it typed', async () => { await go(M); }],
  ])('%s, and that fails too: the word is said once, where the person is now', async (_when, leave) => {
    await open();
    const show = vi.spyOn(toastManager, 'show');
    const create = failing(9);
    typeIn('debtor');
    await leave();
    await settle();
    expect(create).toHaveBeenCalledTimes(2);
    expect(notSaved(show)).toBe(1);
  });

  it('one refused for a reason, and read, is not tried again nor said again', async () => {
    await put('character', E, 'Ares');
    for (const [id, p] of [['0192a000-0000-7000-8000-000000000d01', M], ['0192a000-0000-7000-8000-000000000d02', E]]) {
      await put('relation', id, '', { supertype: 'Kinship', subtype: 'Parent', actor: p, characters: [J] });
    }
    await put('character', '0192a000-0000-7000-8000-000000000a04', 'Ebba');
    await open();
    const show = vi.spyOn(toastManager, 'show');
    typeIn('son');
    key('Enter');
    await settle();
    await go(M);
    expect(show.mock.calls.filter(c => String(c[0]).startsWith('Not saved'))).toEqual([]);
  });
});

describe('a slow folder, and one that reviews', () => {
  it('the page left and opened again within the write, the same word: one Relation', async () => {
    await open();
    const real = store.createElement.bind(store);
    vi.spyOn(store, 'createElement').mockImplementation(async (...a) => { await later(1500); return real(...a); });
    typeIn('debtor');
    key('Enter');
    await go(M);
    await go(J);
    typeIn('debtor');
    key('Enter');
    // The second word was asked for before the first was written.
    expect(await relations()).toEqual([]);
    await later(1700);
    await settle();
    expect(await relations()).toHaveLength(1);
    expect(said()).toBe('Joren Oske is Marit Oske\'s debtor already.');
  });

  it('a word held for review keeps its line, says so, and can be taken away', async () => {
    await open();
    typeIn('son');
    key('Enter');
    await settle();
    const id = (await relations())[0].id as string;
    await store.updateElement(id, { x_review_proposed: { by: 'm1' } } as unknown as Partial<Element>);
    // The caret went on to what they want; the page is drawn again once it has left that box.
    (document.activeElement as HTMLElement).blur();
    await refresh();
    await settle();
    expect(rows()).toEqual(['is Marit Oske\'s son waits for review | Open | Take away']);
    pressRow('Take away').click();
    await settle();
    expect(await relations()).toEqual([]);
    expect(rows()).toEqual([]);
  });
});

describe('Open and Take away', () => {
  const say = async (word: string): Promise<void> => { typeIn(word); key('Enter'); await settle(); box().blur(); await settle(); };

  it('Open goes to the Relation; Take away deletes that one alone, and a keyboard goes on in the box', async () => {
    await open();
    await say('debtor');
    await say('rival');
    pressRow('Take away').click();
    await settle();
    expect((await relations()).map(r => r.subtype)).toEqual(['rival']);
    expect(rows()).toEqual(['is Marit Oske\'s rival | Open | Take away']);
    expect(said()).toBe('Taken away');
    expect(document.activeElement).toBe(box());
    const id = (await relations())[0].id as string;
    pressRow('Open').click();
    expect(window.location.hash).toContain(id);
  });

  it('with something added since, it is opened instead, and said why', async () => {
    await open();
    await say('debtor');
    const id = (await relations())[0].id as string;
    await store.updateElement(id, { description: 'Forty marks.' } as Partial<Element>);
    const info = vi.spyOn(toastManager, 'info');
    pressRow('Take away').click();
    await settle();
    expect(await relations()).toHaveLength(1);
    expect(window.location.hash).toContain(id);
    expect(info).toHaveBeenCalledWith('Not taken away: more was written on Joren Oske, debtor of Marit Oske since.');
  });

  it('with something linking to it since, the same', async () => {
    await open();
    await say('debtor');
    const id = (await relations())[0].id as string;
    await put('narrative', '0192a000-0000-7000-8000-000000000f01', 'The debt', { relations: [id] });
    pressRow('Take away').click();
    await settle();
    expect(await relations()).toHaveLength(1);
    expect(window.location.hash).toContain(id);
  });

  it('a delete that fails says so, and can be pressed again', async () => {
    await open();
    await say('debtor');
    vi.spyOn(store, 'deleteElement').mockRejectedValueOnce(new Error('disk says no'));
    pressRow('Take away').click();
    await settle();
    expect(said()).toBe('Not taken away');
    pressRow('Take away').click();
    await settle();
    expect(await relations()).toEqual([]);
  });
});

describe('the ticks and the word on one page', () => {
  it('a tick pressed while a word is typed leaves the word and its box', async () => {
    await open();
    typeIn('debt');
    const was = box();
    q<HTMLInputElement>('[data-tie="here"]')!.click();
    await settle();
    expect(box().value).toBe('debt');
    expect(box()).toBe(was);
    expect(document.activeElement).toBe(was);
  });
});
