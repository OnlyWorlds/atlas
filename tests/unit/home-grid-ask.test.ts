/**
 * The word between two people, asked over Home's squares (`src/middle/home-grid-ask.ts`, 1.179.0): written by Enter
 * and by leaving the line, once; nothing by Escape or an empty box; what a refusal does with the word; and the
 * "just now" line with its Undo (`justSaidIn`, `undoJustNow`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { patchSlice } from '../../src/core/state';
import { setActiveStore } from '../../src/core/active-store';
import { flushBeforeLeavingWorld } from '../../src/core/leave-flush';
import { defaultRegistry, type Element } from '../../src/core/types';
import { askWho, type AskEnd } from '../../src/middle/home-grid-ask';
import { justSaidIn, resetJustNowForTests, undoJustNow } from '../../src/ui/home-grid-place';
import { toastManager } from '../../src/ui/toast-manager';
import { MockFolderStore } from '../fixtures/mock-folder-store';

const W = 'w-ask';
const R = '0192a000-0000-7000-8000-000000000a01';
const I = '0192a000-0000-7000-8000-000000000a02';
let store: MockFolderStore;
let slot: HTMLElement;
let elsewhere: HTMLButtonElement;
let ends: AskEnd[];

const settle = async () => { for (let i = 0; i < 15; i++) await new Promise(r => setTimeout(r, 0)); };
const refresh = async (): Promise<void> => patchSlice('data', { elements: await store.listElements(), loading: false } as never);
const box = () => slot.querySelector<HTMLTextAreaElement>('.atlas-tie-word')!;
const relations = async () => (await store.listElements()).filter(e => e.type === 'relation') as unknown as Array<Record<string, unknown>>;
const ask = () => askWho(slot, W, R, I, end => { ends.push(end); });
const typeIn = (text: string): void => { box().value = text; box().dispatchEvent(new Event('input', { bubbles: true })); };
const key = (k: string): void => { box().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); };

beforeEach(async () => {
  store = new MockFolderStore();
  setActiveStore(store as never);
  slot = document.createElement('p');
  elsewhere = document.createElement('button');
  document.body.append(slot, elsewhere);
  ends = [];
  for (const [id, name] of [[R, 'Rose'], [I, 'Ida Marl']]) await store.createElementVerbatim('character', { id, type: 'character', name } as unknown as Element);
  patchSlice('registry', { ...defaultRegistry(), worlds: [{ id: W, name: 'W', state: 'local-only' }] } as never);
  patchSlice('active', { worldId: W, meta: { id: W, name: 'W' } } as never);
  await refresh();
});
afterEach(async () => { await flushBeforeLeavingWorld(); resetJustNowForTests(); patchSlice('active', null); setActiveStore(null as never); document.body.innerHTML = ''; vi.restoreAllMocks(); });

describe('asking', () => {
  it('asks for it as half a sentence, with the caret in the box, and holds the picture', () => {
    ask();
    expect(slot.querySelector('.atlas-tie-line')!.textContent).toBe("Rose is Ida Marl's");
    expect(document.activeElement).toBe(box());
    expect(slot.querySelector('[data-grid-open]')).not.toBeNull();
  });

  it('Enter writes the word as a Relation, once, and says it with its Undo', async () => {
    ask();
    typeIn('sister');
    key('Enter');
    key('Enter');
    await settle();
    expect(ends).toEqual([{ how: 'wrote' }]);
    expect(await relations()).toMatchObject([{ subtype: 'sister', actor: R, characters: [I] }]);
    expect(justSaidIn(W)).toBe("Rose is Ida Marl's sister");
    expect(await undoJustNow(W)).toBe('wrote');
    expect(await relations()).toEqual([]);
    expect(justSaidIn(W)).toBeNull();
  });

  it('an empty Enter and Escape write nothing, a word typed or not', async () => {
    ask();
    key('Enter');
    ask();
    typeIn('sis');
    key('Escape');
    await settle();
    expect(ends).toEqual([{ how: 'let-go' }, { how: 'let-go' }]);
    expect(slot.querySelector('.atlas-tie-line')).toBeNull();
    expect(await relations()).toEqual([]);
  });

  it.each([['a press elsewhere', 'press'], ['the focus going', 'left']] as const)('%s writes the word, and an empty box goes', async (_, how) => {
    for (const word of ['', 'old friend']) {
      ask();
      typeIn(word);
      if (how === 'press') elsewhere.dispatchEvent(new Event('pointerdown', { bubbles: true })); else elsewhere.focus();
      await settle();
    }
    expect(ends.map(e => e.how)).toEqual([how, how]);
    expect((await relations()).map(r => r.subtype)).toEqual(['old friend']);
  });

  it("a press on the line's own words leaves the caret in the box", () => {
    ask();
    const e = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    slot.querySelector('.atlas-tie-me')!.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    expect(ends).toEqual([]);
  });

  it('the world left, or the page put away, writes what is typed first', async () => {
    ask();
    typeIn('debtor');
    await flushBeforeLeavingWorld();
    expect((await relations()).map(r => r.subtype)).toEqual(['debtor']);
  });
});

describe('a word that is not written', () => {
  it('said already: the line goes and says so', async () => {
    ask(); typeIn('sister'); key('Enter'); await settle();
    ask(); typeIn('Sister'); key('Enter'); await settle();
    expect(ends[1]).toEqual({ how: 'said', words: "Rose is Ida Marl's Sister already." });
    expect(await relations()).toHaveLength(1);
  });

  it('refused, it stays in the box with the reason; left, it is said where the person is', async () => {
    const shown = vi.spyOn(toastManager, 'show').mockImplementation(() => {});
    ask();
    typeIn('sister');
    await store.deleteElement(I);
    key('Enter');
    await settle();
    expect(box().value).toBe('sister');
    expect(box().readOnly).toBe(false);
    expect(slot.textContent).toContain('Not saved: the other Character is not in this world any more.');
    elsewhere.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await settle();
    expect(String(shown.mock.calls[shown.mock.calls.length - 1]?.[0])).toBe("Not saved, Rose is Ida Marl's sister: the other Character is not in this world any more.");
  });
});

describe('the "just now" line', () => {
  it('goes once more is written on the Relation, or anything else is made', async () => {
    ask(); typeIn('sister'); key('Enter'); await settle();
    const [rel] = await relations();
    await store.updateElementWith(String(rel.id), () => ({ description: 'Since the flood.' }) as never);
    await refresh();
    expect(justSaidIn(W)).toBeNull();
    expect(await undoJustNow(W)).toBe('nothing');
    expect(await relations()).toHaveLength(1);
  });
});
