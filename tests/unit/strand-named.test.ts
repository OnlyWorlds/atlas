/**
 * Whom a story or an Event names comes along when it is put first in its world (1.173.0): whom it brings and whom it
 * does not (`core/strand-named.ts`), the one write, and the card that begins with those it names where they are several.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setActiveStore } from '../../src/core/active-store';
import { getState, patchSlice } from '../../src/core/state';
import { bringsAlong, namedIn } from '../../src/core/strand-named';
import { defaultRegistry, type Element, type WorldMeta, type WorldRegistryEntry } from '../../src/core/types';
import { buildStrandPanel, resetStrandTabForTests } from '../../src/middle/home-strand';
import { buildBarStrandOffer, buildPageStrandOffer, makeLabel, resetStrandOfferForTests, strandOfferFor } from '../../src/middle/strand-offer';
import * as attach from '../../src/sync/sync-attach';
import { toastManager } from '../../src/ui/toast-manager';
import { MockFolderStore } from '../fixtures/mock-folder-store';

const W = 'w-named';
const id = (n: number) => `0192a000-0000-7000-8000-0000000000${String(n).padStart(2, '0')}`;
const [E, S, GERDA, BAS, WOOD, MILL, S2] = [1, 2, 3, 4, 5, 6, 7].map(id);

let store: MockFolderStore;
let host: HTMLElement;
const mk = (type: string, eid: string, name: string, extra: Record<string, unknown> = {}): Element => ({ id: eid, type, name, ...extra }) as unknown as Element;
const put = (...els: Element[]) => Promise.all(els.map(e => store.createElementVerbatim(e.type, e)));
const settle = async () => { for (let i = 0; i < 40; i++) await new Promise(r => setTimeout(r, 0)); };
const refresh = async () => {
  patchSlice('active', { worldId: W, meta: await store.readWorldMeta() } as never);
  patchSlice('data', { elements: await store.listElements(), loading: false } as never);
};
async function open(mark?: unknown, entry: Partial<WorldRegistryEntry> = {}): Promise<void> {
  await store.writeWorldMeta((mark ? { x_strand: mark } : {}) as unknown as Partial<WorldMeta>);
  patchSlice('registry', { ...defaultRegistry(), worlds: [{ id: W, name: 'W', state: 'local-only', ...entry } as WorldRegistryEntry] });
  await refresh();
}
const el = (eid: string) => getState().data.elements.find(e => e.id === eid)!;
const mark = async () => (await store.readWorldMeta() as unknown as Record<string, unknown>).x_strand;
const q = <T extends HTMLElement = HTMLElement>(sel: string) => host.querySelector<T>(sel);
const page = (eid: string) => { host.replaceChildren(buildPageStrandOffer(el(eid), W)!); };
const press = (action: string) => q<HTMLButtonElement>(`[data-action="${action}"]`)!.click();
const draw = () => host.replaceChildren(buildStrandPanel(W, { alone: false, redraw: draw }));
const named = () => [...host.querySelectorAll('[data-role="strand-named"] button')].map(b => b.textContent);

beforeEach(() => {
  store = new MockFolderStore();
  setActiveStore(store as never);
  host = document.body.appendChild(document.createElement('div'));
  vi.spyOn(toastManager, 'show').mockImplementation(() => {});
});
afterEach(() => {
  resetStrandTabForTests();
  resetStrandOfferForTests();
  setActiveStore(null);
  patchSlice('active', null);
  patchSlice('registry', defaultRegistry());
  patchSlice('data', { elements: [] } as never);
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('whom it brings', () => {
  const none = () => false;
  const said = (opener: Element, all: Element[], filled: (s: string) => boolean = none, kept: (i: string) => boolean = none) => {
    const b = bringsAlong(opener, filled, new Map(all.map(e => [e.id, e])), kept);
    return [b.character?.name ?? null, b.location?.name ?? null];
  };
  const gerda = mk('character', GERDA, 'Gerda'), bas = mk('character', BAS, 'Bas'), wood = mk('location', WOOD, 'Wet Wood'), mill = mk('location', MILL, 'The mill');
  const event = (x: Record<string, unknown>) => mk('event', E, 'The night', x);

  it('none named, nobody; exactly one, that one; several, nobody', () => {
    expect(said(event({}), [gerda, wood])).toEqual([null, null]);
    expect(said(event({ characters: [GERDA], locations: [WOOD] }), [gerda, bas, wood, mill])).toEqual(['Gerda', 'Wet Wood']);
    expect(said(event({ characters: [GERDA, GERDA], locations: [{ id: WOOD }] }), [gerda, wood])).toEqual(['Gerda', 'Wet Wood']);
    expect(said(event({ characters: [GERDA, BAS], locations: [WOOD, MILL] }), [gerda, bas, wood, mill])).toEqual([null, null]);
  });
  it('one who could not stand there does not count: hidden, proposed, known of by name, kept here, gone, another type', () => {
    const two = event({ characters: [GERDA, BAS] });
    for (const extra of [{ hidden: true }, { x_review_proposed: { by: 'm' } }, { known_of: true }]) {
      expect(said(two, [gerda, { ...bas, ...extra }]), JSON.stringify(extra)).toEqual(['Gerda', null]);
      expect(said(event({ characters: [BAS] }), [{ ...bas, ...extra }]), JSON.stringify(extra)).toEqual([null, null]);
    }
    expect(said(two, [gerda, bas], none, i => i === BAS)).toEqual(['Gerda', null]);
    expect(said(two, [gerda])).toEqual(['Gerda', null]);
    expect(said(event({ characters: [WOOD, GERDA] }), [gerda, wood])).toEqual(['Gerda', null]);
  });
  it('a slot that holds somebody already keeps them', () => {
    expect(said(event({ characters: [GERDA], locations: [WOOD] }), [gerda, wood], s => s === 'character')).toEqual([null, 'Wet Wood']);
  });
  it('a story\'s lead counts first, and one lead is one; a hidden lead is none, and an Event has none', () => {
    const story = (x: Record<string, unknown>) => mk('narrative', S, 'Dawn', x);
    expect(said(story({ protagonist: BAS, characters: [GERDA, BAS] }), [gerda, bas])).toEqual(['Bas', null]);
    expect(said(story({ protagonist: BAS, characters: [GERDA] }), [gerda, { ...bas, hidden: true } as Element])).toEqual(['Gerda', null]);
    expect(said(story({ characters: [GERDA], narrator: BAS }), [gerda, bas])).toEqual([null, null]);
    expect(said(event({ protagonist: BAS, characters: [GERDA] }), [gerda, bas])).toEqual(['Gerda', null]);
    expect(namedIn(story({ narrator: GERDA, characters: [BAS], protagonist: BAS }), 'character', new Map([gerda, bas].map(e => [e.id, e])), none).map(e => e.name)).toEqual(['Bas', 'Gerda']);
  });
});

describe('the press', () => {
  const people = () => put(mk('character', GERDA, 'Gerda'), mk('character', BAS, 'Bas'), mk('location', WOOD, 'Wet Wood'), mk('location', MILL, 'The mill'));

  it('is quiet and says what it does and where that shows; after it, what is', async () => {
    await people();
    await put(mk('event', E, 'The night', { characters: [GERDA], locations: [WOOD] }));
    await open();
    page(E);
    const b = q<HTMLButtonElement>('[data-action="strand-make"]')!;
    expect([b.textContent, b.className, b.nextElementSibling!.textContent]).toEqual(['Put this first', 'atlas-btn-ghost', 'On Home.']);
    const writes = vi.spyOn(store, 'writeWorldMetaWith'), links = vi.spyOn(store, 'updateElementWith');
    b.click();
    await settle();
    expect(await mark()).toEqual({ event: E, character: GERDA, location: WOOD });
    expect([writes.mock.calls.length, links.mock.calls.length]).toEqual([1, 0]);
    expect(toastManager.show).toHaveBeenCalledWith('This stands first in your world now', 'success', 6000, expect.objectContaining({ actions: [expect.objectContaining({ label: 'Open it' })] }));
    page(E);
    expect(host.textContent).toBe('This stands first in your world·Open it·Take it from there');
    press('strand-clear');
    expect(q('[data-role="strand-clear-promise"]')!.textContent).toBe('The night will no longer stand first in your world. Gerda and Wet Wood stay there. The elements and their links stay as they are.');
    press('strand-clear-confirm');
    await settle();
    expect(await mark()).toEqual({ character: GERDA, location: WOOD }); // whoever was there beside it was put there too
  });
  it('in a world on OnlyWorlds it names the world\'s page too; another there already is named', async () => {
    await people();
    await put(mk('event', E, 'The night'), mk('narrative', S, 'Dawn'));
    await open({ narrative: S, character: null, location: null }, { state: 'api-linked', api: { world_id: 'x', member_role: 'owner' } } as never);
    page(E);
    expect([q('[data-action="strand-make"]')!.textContent, q('.atlas-page-offer-under')!.textContent]).toEqual(['Put this first instead of Dawn', "On Home and on your world's page."]);
    expect(makeLabel({ instead: null })).toBe('Put this first');
  });
  it('with two Characters one Location comes along, and the Character\'s card shows both by name over the form', async () => {
    await people();
    await put(mk('event', E, 'The night', { characters: [GERDA, BAS], locations: [WOOD] }));
    await open();
    page(E);
    press('strand-make');
    await settle();
    expect(await mark()).toEqual({ event: E, character: null, location: WOOD });
    draw();
    const card = q('[data-role="strand-card"]')!;
    expect([card.dataset.cardSlot, card.querySelector('.atlas-home-strand-card-title > span:last-child')!.textContent]).toEqual(['character', 'Who is it about?']);
    expect(named()).toEqual(['Gerda', 'Bas']);
    const over = card.querySelector('.atlas-home-strand-new')!;
    expect(over.textContent).toBe('Somebody new');
    expect(over.compareDocumentPosition(card.querySelector('[data-field="name"]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const links = vi.spyOn(store, 'updateElementWith');
    q<HTMLButtonElement>(`[data-strand-key="card:character:named-${BAS}"]`)!.click();
    await settle();
    expect(await mark()).toEqual({ event: E, character: BAS, location: WOOD });
    expect(links).not.toHaveBeenCalled();
  });
  it('the card shows six, then how many more; "Somewhere else" over a Location\'s form', async () => {
    const many = Array.from({ length: 8 }, (_, i) => mk('location', id(20 + i), `Mill ${i}`));
    await put(...many, mk('character', GERDA, 'Gerda'), mk('event', E, 'The night', { locations: many.map(m => m.id) }));
    await open({ event: E, character: GERDA, location: null });
    draw();
    expect(named()).toEqual([0, 1, 2, 3, 4, 5].map(i => `Mill ${i}`).concat('+2 more'));
    expect(q('.atlas-home-strand-new')!.textContent).toBe('Somewhere else');
    q<HTMLButtonElement>('[data-strand-key="card:location:named-more"]')!.click();
    expect(named()).toHaveLength(8);
  });
  it('a card whose opener names nobody is as it was', async () => {
    await put(mk('event', E, 'The night'), mk('character', GERDA, 'Gerda'));
    await open({ event: E, character: null, location: null });
    draw();
    expect([q('[data-role="strand-named"]'), q('.atlas-home-strand-new')]).toEqual([null, null]);
    expect(q('.atlas-home-strand-card-title > span:last-child')!.textContent).toBe('Create a Character who was involved.');
  });
  it('somebody deleted between the draw and the press: that slot stays empty and the rest stands', async () => {
    await people();
    await put(mk('event', E, 'The night', { characters: [GERDA], locations: [WOOD] }));
    await open();
    page(E);
    await store.deleteElement(GERDA);
    press('strand-make');
    await settle();
    expect(await mark()).toEqual({ event: E, character: null, location: WOOD });
  });
  it('the same for one hidden meanwhile', async () => {
    await people();
    await put(mk('event', E, 'The night', { locations: [WOOD] }));
    await open();
    page(E);
    await store.updateElement(WOOD, { hidden: true } as never);
    press('strand-make');
    await settle();
    expect(await mark()).toEqual({ event: E, character: null, location: null });
  });
  it('a strand that holds a Character keeps them, and the empty Location is filled', async () => {
    await people();
    await put(mk('event', E, 'The night', { characters: [GERDA], locations: [WOOD] }), mk('narrative', S, 'Dawn'));
    await open({ narrative: S, character: BAS, location: null });
    page(E);
    press('strand-make');
    await settle();
    expect(await mark()).toEqual({ event: E, character: BAS, location: WOOD });
  });
  it('whom the mark names and this copy does not show is said before they are replaced', async () => {
    await people();
    await put(mk('event', E, 'The night', { characters: [GERDA] }));
    await open({ character: id(90), location: WOOD }, { state: 'api-linked', api: { world_id: 'x', member_role: 'owner' } } as never);
    expect(strandOfferFor(el(E), W)).toEqual({ kind: 'make', instead: null, lines: ["Your world will begin with Gerda in place of one Atlas can't find here."] });
  });
  it('a five: what it keeps stays, and an empty one is filled by whom the new one names, who is not said to leave', async () => {
    await people();
    await put(mk('narrative', S, 'Dawn', { protagonist: BAS, events: [] }), mk('narrative', S2, 'Dusk', { protagonist: GERDA, locations: [WOOD] }));
    await open({ narrative: S, event: null, location: WOOD });
    const offer = strandOfferFor(el(S2), W) as { lines: string[] };
    expect(offer.lines).toEqual(['Your world still begins with Bas.']);
    page(S2);
    press('strand-make');
    press('strand-make-confirm');
    await settle();
    expect(await mark()).toEqual({ narrative: S2, character: BAS, location: WOOD });
  });
  it('the bar reads whom the story names at the press, not as it was drawn', async () => {
    await people();
    await put(mk('narrative', S, 'Dawn'));
    await open();
    host.replaceChildren(buildBarStrandOffer(el(S), W)!);
    expect(q<HTMLButtonElement>('button')!.title).toBe('Put this first. On Home.');
    await store.updateElement(S, { characters: [GERDA] } as never);
    await refresh();
    press('strand-make');
    await settle();
    expect(await mark()).toEqual({ narrative: S, character: GERDA, location: null });
  });
  it('one kept here outside the key\'s view is not brought', async () => {
    await people();
    await put(mk('event', E, 'The night', { characters: [GERDA], locations: [WOOD] }));
    vi.spyOn(attach, 'isKeptHere').mockImplementation((_w: string, i: string) => i === GERDA);
    await open();
    page(E);
    press('strand-make');
    await settle();
    expect(await mark()).toEqual({ event: E, character: null, location: WOOD });
  });
});
