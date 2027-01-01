/**
 * "Who is here?" on a Location's page, drawn and pressed (`src/middle/element-detail-who.ts`, 1.170.0): a name and
 * Enter make a Character there and nothing else; who stands in the row and what the page then leaves out; a name the
 * world has already; who the one just made is to another; and what is typed through a pull, a slow folder, a refusal
 * and another page.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getState, patchSlice } from '../../src/core/state';
import { setActiveStore } from '../../src/core/active-store';
import { DEMO_WORLD_ID } from '../../src/core/moppetopia';
import { defaultRegistry, type Element, type WorldRegistryEntry } from '../../src/core/types';
import { mountElementDetail } from '../../src/middle/element-detail';
import { resetShortPagesForTests } from '../../src/middle/element-detail-short';
import { resetWhoForTests } from '../../src/middle/element-detail-who';
import { flushBeforeLeavingWorld } from '../../src/core/leave-flush';
import { toastManager } from '../../src/ui/toast-manager';
import { rescanNow } from '../../src/core/live-folder';
import { MockFolderStore } from '../fixtures/mock-folder-store';

const W = 'w-who';
const Q = '0192a000-0000-7000-8000-000000000b01';
const S = '0192a000-0000-7000-8000-000000000b02';
const J = '0192a000-0000-7000-8000-000000000a01';
const M = '0192a000-0000-7000-8000-000000000a02';

let store: MockFolderStore;
let host: HTMLElement;
let unmount: () => void = () => {};

const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(r => setTimeout(r, 0)); };
const later = (ms: number) => new Promise(done => setTimeout(done, ms));
const q = <T extends HTMLElement = HTMLElement>(sel: string): T | null => host.querySelector<T>(sel);
const who = () => q('[data-role="who-here"]');
const line = () => q<HTMLInputElement>('.atlas-who-name')!;
const row = () => [...host.querySelectorAll('.atlas-who-row li')].map(li => [...li.children].map(c => c.querySelector('.atlas-link-chip-name')?.textContent ?? c.textContent).join(' '));
const said = () => q('[data-role="who-here"] > [role="status"]')!.textContent;
const offers = () => [...host.querySelectorAll('.atlas-who-offer')].map(o => [...o.children].map(c => c.textContent).join(' | '));
const ties = () => [...host.querySelectorAll<HTMLElement>('[data-role="belong"] [data-tie]')].map(i => i.closest('label')!.textContent);
const sections = () => [...host.querySelectorAll<HTMLElement>('.atlas-detail-refs-split')].map(s => s.dataset.section);
const typeIn = (text: string): void => { line().focus(); line().value = text; line().dispatchEvent(new Event('input', { bubbles: true })); };
/** Enter, and Add: the form hears both as this. */
const enter = (): void => { q('.atlas-who-line')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); };
const say = async (name: string): Promise<void> => { typeIn(name); enter(); await settle(); };
const people = async () => (await store.listElements()).filter(e => e.type === 'character') as unknown as Array<Record<string, unknown>>;
const relations = async () => (await store.listElements()).filter(e => e.type === 'relation') as unknown as Array<Record<string, unknown>>;
async function put(type: string, id: string, name: string, extra: Record<string, unknown> = {}): Promise<void> {
  await store.createElementVerbatim(type as never, { id, type, name, ...extra } as unknown as Element);
}
const refresh = async (): Promise<void> => patchSlice('data', { elements: await store.listElements(), loading: false } as never);
async function open(id = Q, entry: Partial<WorldRegistryEntry> = {}, settings: Record<string, unknown> = {}, meta: Record<string, unknown> = {}): Promise<void> {
  unmount();
  patchSlice('registry', { ...defaultRegistry(), editor_settings: settings, worlds: [{ id: W, name: 'W', state: 'local-only', ...entry } as WorldRegistryEntry] });
  patchSlice('active', { worldId: W, meta: { id: W, name: 'W', ...meta } } as never);
  await refresh();
  window.location.hash = `#/w/${W}/element/${id}`;
  unmount = mountElementDetail(host);
}
const go = async (id: string): Promise<void> => { window.location.hash = `#/w/${W}/element/${id}`; await settle(); };

beforeEach(async () => {
  store = new MockFolderStore();
  let minute = 0;
  store.setClock(() => new Date(Date.UTC(2027, 0, 1, 10, minute++)).toISOString());
  setActiveStore(store as never);
  host = document.createElement('div');
  document.body.appendChild(host);
  await put('location', Q, 'Netterby');
});
afterEach(async () => {
  unmount();
  unmount = () => {};
  await settle();
  resetShortPagesForTests();
  resetWhoForTests();
  setActiveStore(null);
  document.body.innerHTML = '';
  window.location.hash = '';
  document.body.classList.remove('atlas-tour-active');
  patchSlice('active', null);
  patchSlice('registry', defaultRegistry());
  patchSlice('data', { elements: [], loading: false } as never);
  vi.restoreAllMocks();
});

describe('the line', () => {
  it('stands first on the page, short or whole, with its label, and takes no focus by itself', async () => {
    for (const settings of [{}, { hide_empty_fields: false }, { hide_empty_fields: true }]) {
      await open(Q, {}, settings);
      const block = who()!;
      expect(q('.atlas-detail')!.firstElementChild).toBe(block);
      expect(block.compareDocumentPosition(q('[data-field="description"]') ?? q('.atlas-detail-section')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(line().labels![0].textContent).toBe('Who is here?');
      expect(line().placeholder).toBe('A name');
      expect(document.activeElement).toBe(document.body);
      expect(row()).toEqual([]);
    }
  });

  it('a name and Enter: one Character with that name and this Location, nothing else written, and the caret stays', async () => {
    await open();
    const create = vi.spyOn(store, 'createElement');
    const update = vi.spyOn(store, 'updateElementWith');
    const node = line();
    await say('  Marit   Vey ');
    expect(create.mock.calls).toEqual([['character', { name: 'Marit Vey', location: Q }]]);
    expect(update).not.toHaveBeenCalled();
    expect(row()).toEqual(['Marit Vey']);
    expect(said()).toBe('Marit Vey is here. Saved in its folder.');
    expect(line()).toBe(node);
    expect(line().value).toBe('');
    expect(document.activeElement).toBe(node);
    await say('Joren Hask');
    expect(row()).toEqual(['Joren Hask', 'Marit Vey']);
    expect(await people()).toHaveLength(2);
  });

  it('two names typed quickly over a slow folder are two people, and the first stands in the row meanwhile', async () => {
    await open();
    const real = store.createElement.bind(store);
    vi.spyOn(store, 'createElement').mockImplementation(async (t, d) => { await later(20); return real(t, d); });
    typeIn('Marit Vey'); enter();
    expect(line().value).toBe('');
    expect([...host.querySelectorAll('.atlas-who-row .is-coming')].map(x => x.textContent)).toEqual(['Marit Vey']);
    typeIn('Joren Hask'); enter();
    typeIn('Half a na');
    await later(80); await settle();
    expect(row()).toEqual(['Joren Hask', 'Marit Vey']);
    expect(line().value).toBe('Half a na');
    // Somebody else is being typed: nothing is asked about the last one.
    expect(q('.atlas-tie')).toBeNull();
  });

  it('a phone that still calls the word half composed at its Enter: the line is empty for the next all the same', async () => {
    await open();
    line().dispatchEvent(new Event('compositionstart', { bubbles: true }));
    await say('Marit Vey');
    expect([line().value, row()]).toEqual(['', ['Marit Vey']]);
  });

  it('empty it makes nobody, and says what is missing', async () => {
    await open();
    for (const nothing of ['   ', '\u200B', ' \uFEFF\u2060 ', '\u3164', '\u2800\u00AD']) {
      typeIn(nothing); enter();
      await settle();
      expect(said()).toBe('Type a name first');
    }
    expect(await people()).toEqual([]);
  });

  it('a name is only ever text', async () => {
    await open();
    await say('<img src=x onerror=alert(1)>');
    expect(row()).toEqual(['<img src=x onerror=alert(1)>']);
    typeIn('<img');
    expect(host.querySelector('.atlas-who img')).toBeNull();
  });
});

describe('where it is not asked', () => {
  const shown = async (): Promise<void> => {
    await put('character', M, 'Marit Vey', { location: Q });
  };
  it('a view-only world, the demo world and the tour: whoever is here stands in Located here, as before', async () => {
    await shown();
    await open(Q, { api: { read_only: true }, state: 'api-linked' } as never);
    expect([who(), sections()]).toEqual([null, ['Located here']]);
    await open(Q, {}, {}, { id: DEMO_WORLD_ID });
    expect([who(), sections()]).toEqual([null, ['Located here']]);
    await open(Q, { demo: true });
    expect([who(), sections()]).toEqual([null, ['Located here']]);
  });
  it('a Location known of only by name, and any other kind of page', async () => {
    await shown();
    await put('location', S, 'Far Isle', { known_of: true });
    await open(S);
    expect(who()).toBeNull();
    await go(M);
    expect(who()).toBeNull();
  });
  it('a member whose elements wait for review has the line: they may add', async () => {
    await open(Q, { state: 'api-linked', api: { member_role: 'contributor', membership: 'me' } } as never);
    await say('Marit Vey');
    expect(row()).toEqual(['Marit Vey']);
    expect(said()).toBe('Marit Vey is here. Saved.');
  });
});

describe('the row', () => {
  it('six names and a count, the last touched first; the count brings the rest', async () => {
    for (let i = 1; i <= 8; i++) await put('character', `0192a000-0000-7000-8000-00000000010${i}`, `Person ${i}`, { location: Q, local_updated_at: `2027-01-01T09:0${i}:00.000Z` });
    await open();
    expect(row()).toEqual(['Person 8', 'Person 7', 'Person 6', 'Person 5', 'Person 4', 'Person 3', '+2 more']);
    // Not all of them are in sight here, so the whole list stands below.
    expect(sections()).toEqual(['Located here']);
    q<HTMLButtonElement>('.atlas-who-more')!.click();
    expect(row()).toHaveLength(8);
    expect(document.activeElement!.textContent).toBe('Person 2');
  });

  it('a great many come fifty at a press', async () => {
    for (let i = 0; i < 70; i++) await put('character', `0192a000-0000-7000-8000-0000000003${10 + i}`, `Person ${i}`, { location: Q });
    await open();
    expect(row().slice(-1)).toEqual(['+64 more']);
    q<HTMLButtonElement>('.atlas-who-more')!.click();
    expect([row().length, ...row().slice(-1)]).toEqual([57, '+14 more']);
    q<HTMLButtonElement>('.atlas-who-more')!.click();
    expect(row()).toHaveLength(70);
  });

  it('a name opens its page; a hidden one and a proposed one carry their word', async () => {
    await put('character', M, 'Marit Vey', { location: Q, hidden: true });
    await put('character', J, 'Joren Hask', { location: Q, x_review_proposed: { by: 'x' } });
    await open();
    expect(row().sort()).toEqual(['Joren Hask Proposed', 'Marit Vey Hidden']);
    [...host.querySelectorAll<HTMLElement>('.atlas-who-row .atlas-link-chip')].find(c => c.textContent!.includes('Marit Vey'))!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(window.location.hash).toBe(`#/w/${W}/element/${M}`);
  });

  it('with Characters alone it says all Located here would; with anything else here that stands whole, and links from stay out of it', async () => {
    await put('character', M, 'Marit Vey', { location: Q });
    await open();
    expect(sections()).toEqual([]);
    expect(q('.atlas-detail-refs-wrap')).toBeNull();
    await put('creature', J, 'Gull', { location: Q });
    await open();
    expect(sections()).toEqual(['Located here']);
    expect(q('.atlas-detail-refs-split')!.textContent).toMatch(/Marit Vey.*Gull/);
  });

  it('whoever comes by a sync stands there while a name is typed, and the name, its node and the caret stay', async () => {
    await open();
    typeIn('Marit');
    const node = line();
    node.setSelectionRange(2, 2);
    await put('character', J, 'Joren Hask', { location: Q });
    await refresh();
    await settle();
    expect(row()).toEqual(['Joren Hask']);
    expect(line()).toBe(node);
    expect([node.value, node.selectionStart, document.activeElement === node]).toEqual(['Marit', 2, true]);
  });
});

describe('a name the world has', () => {
  beforeEach(async () => {
    await put('location', S, 'Saltmouth');
    await put('character', M, 'Marit Vey', { location: S });
    await put('character', J, 'Marit Oske');
  });

  it('is offered with where they are; the press moves them, and the line is empty for the next', async () => {
    await open();
    typeIn('mar');
    expect(offers().sort()).toEqual(['Move Marit Vey here from Saltmouth', 'Put Marit Oske here']);
    const press = (words: string): void => [...host.querySelectorAll<HTMLButtonElement>('.atlas-who-offer button')].find(b => b.textContent === words)!.click();
    press('Move Marit Vey here from Saltmouth');
    await settle();
    expect((await people()).find(p => p.id === M)!.location).toBe(Q);
    expect(row()).toEqual(['Marit Vey']);
    expect([line().value, said(), offers(), document.activeElement === line()]).toEqual(['', 'Marit Vey is here. Saved in its folder.', [], true]);
    typeIn('marit o');
    press('Put Marit Oske here');
    await settle();
    expect((await people()).map(p => p.location)).toEqual([Q, Q]);
  });

  it('Enter makes a new one all the same', async () => {
    await open();
    await say('Marit Vey');
    expect((await people()).map(p => [p.name, p.location]).sort()).toEqual([['Marit Oske', undefined], ['Marit Vey', Q], ['Marit Vey', S]]);
  });

  it('the very name of somebody here makes nobody, and says so; the name stays to be put right', async () => {
    await open(S);
    await say('marit vey');
    expect(said()).toBe('Marit Vey is here already.');
    expect(line().value).toBe('marit vey');
    expect(await people()).toHaveLength(2);
  });

  it('typed twice before the first has landed it is still one', async () => {
    await open();
    typeIn('Edo Brandt'); enter();
    typeIn('Edo Brandt'); enter();
    await settle();
    expect((await people()).filter(p => p.name === 'Edo Brandt')).toHaveLength(1);
    expect(said()).toBe('Edo Brandt is here already.');
  });

  it('moved elsewhere since it was offered: nothing is written, and the line says so', async () => {
    await open();
    typeIn('Marit V');
    await store.updateElement(M, { location: null } as never);
    host.querySelector<HTMLButtonElement>('.atlas-who-offer button')!.click();
    await settle();
    expect((await people()).find(p => p.id === M)!.location).toBeNull();
    expect([said(), line().value]).toEqual(['Not saved: Marit Vey was moved meanwhile.', 'Marit V']);
    expect(offers()).toEqual(['Put Marit Vey here']);
  });

  it('the letters go at the press: an Enter while the folder is slow makes nobody of them, and a refusal brings them back', async () => {
    await open();
    const real = store.updateElementWith.bind(store);
    vi.spyOn(store, 'updateElementWith').mockImplementation(async (id, f) => { await later(20); return real(id, f); });
    const press = (): void => host.querySelector<HTMLButtonElement>('.atlas-who-offer button')!.click();
    typeIn('Marit V'); press();
    expect([line().value, offers(), [...host.querySelectorAll('.atlas-who-row .is-coming')].map(x => x.textContent)]).toEqual(['', [], ['Marit Vey']]);
    enter();
    await later(60); await settle();
    expect((await people()).map(p => p.name).sort()).toEqual(['Marit Oske', 'Marit Vey']);
    expect(row()).toEqual(['Marit Vey']);
  });

  it('moved by a sync while the press waits its turn: what the press said is no longer so, and nothing is written', async () => {
    await open();
    const real = store.createElement.bind(store);
    vi.spyOn(store, 'createElement').mockImplementation(async (t, d) => { await later(20); return real(t, d); });
    typeIn('Edo Brandt'); enter();
    typeIn('Marit V');
    host.querySelector<HTMLButtonElement>('.atlas-who-offer button')!.click();
    await store.updateElement(M, { location: null } as never);
    await refresh();
    await later(60); await settle();
    expect((await people()).find(p => p.id === M)!.location).toBeNull();
    expect(said()).toBe('Not saved: Marit Vey was moved meanwhile.');
  });
});

describe('who they are to another here', () => {
  const ask = () => q('.atlas-who .atlas-tie-line:not([hidden])')?.textContent ?? null;
  const word = (text: string): void => {
    const box = q<HTMLTextAreaElement>('.atlas-who .atlas-tie-word')!;
    box.focus();
    box.value = text;
    box.dispatchEvent(new Event('input', { bubbles: true }));
  };
  it('is asked of the second one made, not the first, and goes with the next name typed', async () => {
    await open();
    await say('Joren Hask');
    expect(ask()).toBeNull();
    await say('Marit Vey');
    expect(ask()).toBe("Marit Vey is Joren Hask's");
    expect(document.activeElement).toBe(line());
    typeIn('E');
    expect(ask()).toBeNull();
    expect(await relations()).toEqual([]);
  });

  it('a word is one Relation, said whole with a way back; the box goes, and the caret is in the line for a name', async () => {
    await open();
    await say('Joren Hask');
    await say('Marit Vey');
    word('sister');
    q('.atlas-who .atlas-tie-word')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await settle();
    expect(await relations()).toMatchObject([{ name: 'Marit Vey, sister of Joren Hask', subtype: 'sister' }]);
    expect(q('.atlas-who .atlas-tie-said')!.textContent).toBe("Marit Vey is Joren Hask's sister");
    expect(ask()).toBeNull();
    expect(document.activeElement).toBe(line());
  });

  it('a word left for the next name is written too', async () => {
    await open();
    await say('Joren Hask');
    await say('Marit Vey');
    word('debtor');
    typeIn('Edo');
    await settle();
    expect(await relations()).toMatchObject([{ name: 'Marit Vey, debtor of Joren Hask' }]);
    expect(line().value).toBe('Edo');
  });

  it('not with the others elsewhere, and not in a larger world', async () => {
    await put('location', S, 'Saltmouth');
    await put('character', J, 'Joren Hask', { location: S });
    await open();
    await say('Marit Vey');
    expect(ask()).toBeNull();
    for (let i = 10; i < 22; i++) await put('object', `0192a000-0000-7000-8000-0000000002${i}`, `Thing ${i}`);
    await refresh();
    await say('Edo Brandt');
    expect(row()).toEqual(['Edo Brandt', 'Marit Vey']);
    expect(ask()).toBeNull();
  });
});

describe('nothing typed is lost', () => {
  const failing = (): void => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(toastManager, 'error').mockImplementation(() => undefined as never);
    vi.spyOn(store, 'createElement').mockRejectedValueOnce(new Error('disk full'));
  };
  it('a write that failed puts the name back, and Enter tries again', async () => {
    await open();
    failing();
    await say('Marit Vey');
    expect([line().value, said(), row()]).toEqual(['Marit Vey', 'Marit Vey is not saved yet. The name is still in the line.', []]);
    enter();
    await settle();
    expect([line().value, row()]).toEqual(['', ['Marit Vey']]);
  });

  /** The file is written, and the folder can't be read for a while after; the next look at it finds the file. */
  const lostAnswer = (): { found: () => void } => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(toastManager, 'error').mockImplementation(() => undefined as never);
    const real = store.createElement.bind(store), list = store.listElements.bind(store), look = store.rescanDisk.bind(store);
    let made: Element | null = null, seen = false;
    vi.spyOn(store, 'createElement').mockImplementationOnce(async (t, d) => { made = await real(t, d); throw Object.assign(new Error('x'), { name: 'NotReadableError' }); });
    vi.spyOn(store, 'listElements').mockImplementation(async () => (await list()).filter(e => seen || e.id !== made?.id));
    let may = false;
    vi.spyOn(store, 'rescanDisk').mockImplementation(async o => {
      if (!made || seen || !may) return look(o);
      seen = true;
      return { changes: [{ kind: 'created', id: made.id, type: 'character' }] } as never;
    });
    return { found: () => { may = true; } };
  };
  it('a file written whose answer was lost: the look finds them, the line is empty, and nobody is called not saved', async () => {
    await open();
    lostAnswer().found();
    await say('Marit Vey');
    expect([line().value, said(), row()]).toEqual(['', 'Marit Vey is here. Saved in its folder.', ['Marit Vey']]);
    expect(await people()).toHaveLength(1);
  });

  it('found only as the name is tried again: here, and not made twice; the same name later is somebody new', async () => {
    await open();
    const folder = lostAnswer();
    await say('Marit Vey');
    expect([line().value, said(), row()]).toEqual(['Marit Vey', 'Marit Vey is not saved yet. The name is still in the line.', []]);
    folder.found();
    enter();
    await settle();
    expect([line().value, said(), row()]).toEqual(['', 'Marit Vey is here. Saved in its folder.', ['Marit Vey']]);
    const first = (await people())[0].id as string;
    await put('location', S, 'Saltmouth');
    await store.updateElement(first, { location: S, description: 'An evening of work.' } as never);
    await refresh();
    await settle();
    await say('Marit Vey');
    expect((await people()).map(p => [p.location, p.description ?? null])).toEqual([[S, 'An evening of work.'], [Q, null]]);
  });

  it('one under the line whom the look finds leaves it', async () => {
    await open();
    const folder = lostAnswer();
    typeIn('Marit Vey'); enter(); typeIn('Jo'); await settle();
    expect(again()).toHaveLength(1);
    folder.found();
    await rescanNow({ force: true });
    await settle();
    expect([row(), again(), line().value]).toEqual([['Marit Vey'], [], 'Jo']);
  });

  const again = () => [...host.querySelectorAll('.atlas-who-again .atlas-who-offer')].map(o => [...o.children].map(c => c.textContent).join(' | '));
  const pressAgain = (words: string): void => [...host.querySelectorAll<HTMLButtonElement>('.atlas-who-again button')].find(b => b.textContent === words)!.click();
  it('with the next name begun by then, it stands under the line to be tried again, and the line is left alone', async () => {
    await open();
    failing();
    typeIn('Marit Vey'); enter();
    typeIn('Joren Hask');
    await settle();
    expect([line().value, again()]).toEqual(['Joren Hask', ['Marit Vey is not saved yet. | Try again | Leave it']]);
    enter();
    await settle();
    expect([line().value, row(), again()]).toEqual(['', ['Joren Hask'], ['Marit Vey is not saved yet. | Try again | Leave it']]);
    pressAgain('Try again');
    await settle();
    expect([line().value, row(), again()]).toEqual(['', ['Marit Vey', 'Joren Hask'], []]);
    expect(await people()).toHaveLength(2);
  });

  it('one refused is never both here and not saved, stays through another page, and can be left', async () => {
    await put('location', S, 'Saltmouth');
    await open();
    for (const name of ['Marit Vey', 'Edo Brandt']) { failing(); typeIn(name); enter(); typeIn('Jo'); await settle(); }
    await go(S);
    expect(again()).toEqual([]);
    await go(Q);
    expect([line().value, again().length]).toEqual(['Jo', 2]);
    // Typed again by hand, and made.
    await say('marit vey');
    expect([row(), again()]).toEqual([['marit vey'], ['Edo Brandt is not saved yet. | Try again | Leave it']]);
    pressAgain('Leave it');
    expect(again()).toEqual([]);
    expect(await people()).toHaveLength(1);
  });

  it('a world that became view-only under it says why', async () => {
    await open();
    typeIn('Marit Vey');
    patchSlice('registry', { ...getState().registry, worlds: [{ id: W, name: 'W', state: 'api-linked', api: { read_only: true } } as never] });
    enter();
    await settle();
    expect([line().value, said()]).toEqual(['Marit Vey', 'Marit Vey is not saved: nothing can be added to this world now. The name is still in the line.']);
    expect(await people()).toEqual([]);
  });

  it('half a name is there again after another page', async () => {
    await put('location', S, 'Saltmouth');
    await open();
    typeIn('Marit V');
    await go(S);
    expect(line().value).toBe('');
    await go(Q);
    expect(line().value).toBe('Marit V');
    expect(await people()).toEqual([]);
  });

  it('a name refused after its page was left is said where the person is, and waits on its page', async () => {
    await put('location', S, 'Saltmouth');
    await open();
    const toast = vi.spyOn(toastManager, 'show').mockImplementation(() => undefined as never);
    failing();
    typeIn('Marit Vey'); enter();
    window.location.hash = `#/w/${W}/element/${S}`;
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await settle();
    expect(toast.mock.calls.map(c => c[0])).toContain('Not saved: Marit Vey in Netterby. The name is kept on its page.');
    await go(Q);
    expect(line().value).toBe('Marit Vey');
  });

  it('the world is left only once a name is through', async () => {
    await open();
    const real = store.createElement.bind(store);
    vi.spyOn(store, 'createElement').mockImplementation(async (t, d) => { await later(20); return real(t, d); });
    typeIn('Marit Vey'); enter();
    await flushBeforeLeavingWorld();
    expect(await people()).toHaveLength(1);
  });

  it('Escape takes back what is typed, but not the half of a word an input method composes', async () => {
    await open();
    typeIn('Marit');
    const esc = (isComposing: boolean) => line().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, isComposing }));
    esc(true);
    expect(line().value).toBe('Marit');
    esc(false);
    expect(line().value).toBe('');
  });
});

describe('the ticks under it', () => {
  it('a Character who came by the line has no tick for it; one ticked here keeps the tick, to take it back', async () => {
    await put('character', J, 'Joren Hask');
    await put('character', M, 'Marit Vey');
    await open();
    expect(ties().sort()).toEqual(['Joren Hask is here now', 'Marit Vey is here now']);
    q<HTMLInputElement>(`[data-tie="here"][data-tie-to="${J}"]`)!.click();
    await settle();
    expect(row()).toEqual(['Joren Hask']);
    typeIn('Marit');
    host.querySelector<HTMLButtonElement>('.atlas-who-offer button')!.click();
    await settle();
    line().blur();
    await settle();
    expect(row()).toEqual(['Marit Vey', 'Joren Hask']);
    expect(ties()).toEqual(['Joren Hask is here now']);
    q<HTMLInputElement>(`[data-tie="here"][data-tie-to="${J}"]`)!.click();
    await settle();
    expect(row()).toEqual(['Marit Vey']);
  });
});
