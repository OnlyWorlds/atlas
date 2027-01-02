/**
 * "What would you like to find out next?" on the real Home: at the foot in the visit it was written in, under the
 * world's name from the next one on, and what its presses do (`middle/home-find-out.ts`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { REGISTRY_STORAGE_KEY } from '../../src/core/constants';
import { findOutOf, foundOf } from '../../src/core/find-out';
import { mayChange } from '../../src/core/may-change';
import { takeSentence } from '../../src/core/sentence-to';
import { setActiveStore } from '../../src/core/active-store';
import { getState, patchSlice } from '../../src/core/state';
import { defaultRegistry, type Element, type WorldRegistryEntry, type WorldsRegistry } from '../../src/core/types';
import { resetVisitForTests } from '../../src/core/visit';
import { resetFindOutForTests } from '../../src/middle/home-find-out';
import { resetStrandTabForTests } from '../../src/middle/home-strand';
import { mountWorldHome } from '../../src/middle/world-home';
import { __setRegistryTabBaseForTests, saveRegistry } from '../../src/registry/registry';
import { toastManager } from '../../src/ui/toast-manager';
import { MockFolderStore } from '../fixtures/mock-folder-store';

const W = 'w-find';
const INN = '0192a000-0000-7000-8000-000000000c01';
const START = new Date(2026, 11, 31, 21, 0).getTime(); // a Thursday evening
const HOUR = 3_600_000;

let store: MockFolderStore;
let target: HTMLElement;
let leave: () => void = () => {};

const q = <T extends HTMLElement = HTMLElement>(sel: string): T | null => target.querySelector<T>(sel);
const foot = () => q<HTMLTextAreaElement>('[data-role="find-out-foot"] textarea');
const top = () => q('[data-role="find-out-top"]');
const line = () => q('.atlas-find-line')?.textContent ?? null;
const key = (k: string) => q<HTMLButtonElement>(`[data-find-key="${k}"]`);
const home = () => q('.atlas-world-home')!;
const stored = () => findOutOf((JSON.parse(localStorage.getItem(REGISTRY_STORAGE_KEY)!) as WorldsRegistry).worlds.find(w => w.id === W))?.text ?? null;
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(r => setTimeout(r, 0)); };
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

function openHome(): void {
  target.innerHTML = '';
  leave = mountWorldHome(target, toastManager);
}
function leaveHome(): void {
  leave();
  target.innerHTML = '';
}
/** The page closed and opened again: what Atlas holds in memory is gone. */
function reload(): void {
  leaveHome();
  resetFindOutForTests();
  resetVisitForTests();
  openHome();
}
async function world(over: Partial<WorldRegistryEntry> = {}, els: Array<[string, string, string]> = [['location', INN, 'The inn']]): Promise<void> {
  for (const [type, id, name] of els) await store.createElementVerbatim(type as never, { id, type, name } as unknown as Element);
  const reg = { ...defaultRegistry(), worlds: [{ id: W, name: 'W', state: 'local-only', created_at: 'x', folder: { handle_key: 'k', folder_name: 'f' }, ...over } as WorldRegistryEntry] };
  saveRegistry(reg);
  patchSlice('registry', reg);
  patchSlice('active', { worldId: W, meta: await store.readWorldMeta(), opened: true } as never);
  patchSlice('data', { elements: await store.listElements(), loading: false } as never);
  openHome();
}
async function type(box: HTMLTextAreaElement, text: string): Promise<void> {
  box.focus();
  box.value = text;
  box.dispatchEvent(new Event('input', { bubbles: true }));
}
async function typeAndLeave(box: HTMLTextAreaElement, text: string): Promise<void> {
  await type(box, text);
  box.blur();
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: START });
  localStorage.clear();
  __setRegistryTabBaseForTests(null);
  resetFindOutForTests();
  resetVisitForTests();
  store = new MockFolderStore();
  setActiveStore(store as never);
  target = document.createElement('div');
  document.body.appendChild(target);
});
afterEach(async () => {
  leave();
  leave = () => {};
  await settle();
  vi.useRealTimers();
  resetStrandTabForTests();
  setActiveStore(null);
  patchSlice('active', null);
  patchSlice('registry', defaultRegistry());
  patchSlice('data', { elements: [] } as never);
  document.body.innerHTML = '';
});

describe('the first evening', () => {
  it('the question stands last before Recent, once the world holds something somebody made', async () => {
    await world({}, []);
    expect(foot()).toBeNull();
    leaveHome();
    await world();
    const section = q('[data-role="find-out-foot"]')!;
    expect(section.querySelector('label')!.textContent).toBe('Leave yourself a question for next time');
    expect(section.querySelector('#atlas-find-why')!.textContent).toBe('When you come back to this world, it stands at the top.');
    expect(section.querySelector('label')!.htmlFor).toBe(foot()!.id);
    expect(section.nextElementSibling?.className).toBe('atlas-home-desk');
    expect(foot()!.maxLength).toBe(200);
  });

  it('not for a guest who has made nothing there yet', async () => {
    const api = { world_id: 's', api_key: 'k', member_role: 'guest', membership: 'me' };
    await store.createElementVerbatim('location' as never, { id: INN, type: 'location', name: 'The inn', created_by: 'somebody' } as unknown as Element);
    await world({ state: 'api-linked', api }, []);
    expect(q('.atlas-home-desk')).not.toBeNull();
    expect(foot()).toBeNull();
  });

  it('never in a world that is only read, nor in the tour\'s', async () => {
    await world({ copy_of: {} });
    expect(foot()).toBeNull();
    leaveHome();
    await world({ demo: true });
    expect(foot()).toBeNull();
  });

  it('keeps what is typed as it is typed, on this Home, which is not drawn again for it', async () => {
    await world();
    const box = foot()!;
    await type(box, 'Who is the guest');
    expect(stored()).toBeNull();
    await new Promise(r => setTimeout(r, 450));
    expect(stored()).toBe('Who is the guest');
    await typeAndLeave(box, 'Who is the guest at the inn?');
    expect(stored()).toBe('Who is the guest at the inn?');
    expect(foot()).toBe(box);
    expect(top()).toBeNull();
  });

  it('says so as soon as it is written down, the caret still in it, and no longer once it is empty; an empty line shows an example', async () => {
    await world();
    const words = () => q('#atlas-find-why')!.textContent;
    const WHY = 'When you come back to this world, it stands at the top.';
    const KEPT = 'Kept. It stands at the top when you come back.';
    expect([words(), foot()!.placeholder, foot()!.value]).toEqual([WHY, 'Who is the stranger at the inn?', '']);
    const said = q('#atlas-find-why [role="status"]')!;
    let times = 0;
    const ear = new MutationObserver(all => { times += all.length; });
    ear.observe(said, { childList: true, characterData: true, subtree: true });
    foot()!.focus();
    await type(foot()!, 'Who is the guest');
    await new Promise(r => setTimeout(r, 120));
    expect([words(), stored(), document.activeElement === foot()]).toEqual([KEPT, 'Who is the guest', true]);
    await type(foot()!, 'Who is the guest at the inn?');
    await new Promise(r => setTimeout(r, 120));
    expect([said.textContent, stored(), times], 'said once, not at every letter').toEqual([KEPT, 'Who is the guest at the inn?', 1]);
    ear.disconnect();
    await typeAndLeave(foot()!, '  ');
    expect([words(), stored()]).toEqual([WHY, null]);
  });

  it('a line the browser could not store is not called kept', async () => {
    await world();
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    try { await typeAndLeave(foot()!, 'Who is the guest at the inn?'); } finally { set.mockRestore(); }
    expect(q('#atlas-find-why')!.textContent).toBe('When you come back to this world, it stands at the top.');
  });

  it('a page that goes at once keeps the last letter too', async () => {
    await world();
    await type(foot()!, 'Who is the guest at the inn?');
    window.dispatchEvent(new Event('pagehide'));
    expect(stored()).toBe('Who is the guest at the inn?');
  });

  it('Home left with the line half typed keeps it', async () => {
    await world();
    await type(foot()!, 'Who is the guest?');
    leaveHome();
    await settle();
    expect(stored()).toBe('Who is the guest?');
  });

  it('it stays at the foot for the whole visit, and can be changed there', async () => {
    await world();
    await typeAndLeave(foot()!, 'Who is the guest at the inn?');
    for (let i = 0; i < 3; i++) {
      later(3 * HOUR);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
      leaveHome();
      openHome();
      expect(foot()!.value).toBe('Who is the guest at the inn?');
      expect(top()).toBeNull();
    }
  });
});

describe('the next time', () => {
  const second = async (over: Partial<WorldRegistryEntry> = {}): Promise<void> => {
    await world(over);
    await typeAndLeave(foot()!, 'Who is the guest at the inn?');
    later(20 * HOUR);
    reload();
  };

  it('it stands right under the name, in their words, with the names it holds; the question is not asked and Describe steps aside', async () => {
    await world();
    expect(home().textContent).toContain('Describe your world');
    await typeAndLeave(foot()!, 'Who is the guest at the inn?');
    later(20 * HOUR);
    reload();
    // Where the world is kept stands between the two (1.187.0).
    expect(q('.atlas-home-name-row + .atlas-where')!.nextElementSibling).toBe(top());
    expect(line()).toBe('Who is the guest at the inn?');
    expect([...top()!.querySelectorAll('.atlas-find-press')].map(b => b.textContent)).toEqual(['The inn', 'I know now', 'Something else']);
    expect(top()!.querySelector('a')!.getAttribute('href')).toContain(INN);
    expect(top()!.querySelector('.atlas-find-said')!.textContent).toBe('You left this here on Thursday.');
    expect(foot()).toBeNull();
    expect(home().textContent).not.toContain('Describe your world');
  });

  it('after four hours with nothing pressed too, and not before', async () => {
    await world();
    await typeAndLeave(foot()!, 'Who is the guest at the inn?');
    leaveHome();
    later(4 * HOUR - 1);
    openHome();
    expect(top()).toBeNull();
    leaveHome();
    later(1);
    openHome();
    expect(line()).toBe('Who is the guest at the inn?');
  });

  it('Atlas left standing on Home with the caret in the line: it is there when they come back', async () => {
    await world();
    await type(foot()!, 'Who is the guest at the inn?');
    later(20 * HOUR);
    window.dispatchEvent(new Event('focus'));
    expect(line()).toBe('Who is the guest at the inn?');
    expect(stored()).toBe('Who is the guest at the inn?');
  });

  it('a description somebody wrote stays, and the line comes under it', async () => {
    await store.writeWorldMeta({ description: 'A coast and its inn.' });
    await second();
    expect(q('.atlas-home-world-description')!.textContent).toBe('A coast and its inn.');
    expect(q('.atlas-home-world-description')!.nextElementSibling).toBe(top());
  });

  it('their text is text, never markup', async () => {
    await world();
    await typeAndLeave(foot()!, 'Who is <img src=x onerror=alert(1)>?');
    reload();
    expect(line()).toBe('Who is <img src=x onerror=alert(1)>?');
    expect(top()!.querySelector('img')).toBeNull();
  });

  it('"I know now" asks anew at the foot, the question kept until it is answered; "Not yet" puts it back where it stood, with its day', async () => {
    await second();
    key('know')!.click();
    expect(top()).toBeNull();
    expect(stored()).toBe('Who is the guest at the inn?');
    expect(foot()!.value).toBe('');
    expect(home().textContent, 'no other task where their question stood').not.toContain('Describe your world');
    expect(document.activeElement, 'the open line under their question').toBe(key('answer'));
    key('undo')!.click();
    expect(line()).toBe('Who is the guest at the inn?');
    expect(top()!.querySelector('.atlas-find-said')!.textContent).toBe('You left this here on Thursday.');
    expect(stored()).toBe('Who is the guest at the inn?');
    expect(foot()).toBeNull();
  });

  it('after "I know now" nobody is asked to describe the world for the rest of that visit, and in the next one they are', async () => {
    await second();
    key('know')!.click();
    key('done')!.click();
    leaveHome();
    openHome();
    expect(home().textContent).not.toContain('Describe your world');
    leaveHome();
    later(4 * HOUR);
    openHome();
    expect(home().textContent).toContain('Describe your world');
  });

  it('something new at the foot stays there until the next visit, and Undo no longer takes its place', async () => {
    await second();
    key('know')!.click();
    await typeAndLeave(foot()!, 'And the innkeeper?');
    expect(top()).toBeNull();
    key('undo')!.click();
    expect(stored()).toBe('And the innkeeper?');
    reload();
    expect(line()).toBe('And the innkeeper?');
  });

  it('"Something else" opens it where it stands, its text in it, and keeps what is typed', async () => {
    await second();
    key('else')!.click();
    const box = top()!.querySelector('textarea')!;
    expect(box.value).toBe('Who is the guest at the inn?');
    expect(document.activeElement).toBe(box);
    expect([box.selectionStart, box.selectionEnd], 'the first letter replaces it').toEqual([0, box.value.length]);
    await type(box, 'Who keeps the inn?');
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await settle();
    expect(line()).toBe('Who keeps the inn?');
    expect(stored()).toBe('Who keeps the inn?');
    expect(document.activeElement).toBe(key('else'));
    expect(foot()).toBeNull();
  });

  it('emptied there, it is put away, and the question is asked at the foot', async () => {
    await second();
    key('else')!.click();
    await typeAndLeave(top()!.querySelector('textarea')!, '  ');
    expect(top()).toBeNull();
    expect(stored()).toBeNull();
    expect(foot()!.value).toBe('');
  });

  it('emptied by a key, the focus is on Undo, which brings the line back', async () => {
    await second();
    key('else')!.click();
    const box = top()!.querySelector('textarea')!;
    await type(box, '');
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await settle();
    expect([top(), stored(), document.activeElement === key('undo')]).toEqual([null, null, true]);
    key('undo')!.click();
    expect([line(), stored()]).toEqual(['Who is the guest at the inn?', 'Who is the guest at the inn?']);
  });

  it('a press that leaves the line finds everything where it was: the line is drawn anew once it is done', async () => {
    await second();
    key('else')!.click();
    const box = top()!.querySelector('textarea')!;
    await type(box, 'Who keeps the inn?');
    window.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    box.blur();
    await settle();
    expect(top()!.contains(box), 'still the box while the button is down').toBe(true);
    window.dispatchEvent(new Event('pointerup', { bubbles: true }));
    await new Promise(r => setTimeout(r, 330));
    expect(line()).toBe('Who keeps the inn?');
  });

  it('after "I know now" and a new line at the foot, a redraw moves nothing: the room of Undo stays until Home is left', async () => {
    await second();
    key('know')!.click();
    await typeAndLeave(foot()!, 'Who keeps the inn?');
    patchSlice('data', { elements: [...await store.listElements()], loading: false } as never);
    await settle();
    const room = q('[data-role="find-out-away"]');
    expect([room?.style.visibility, foot()!.value, top()]).toEqual(['hidden', 'Who keeps the inn?', null]);
  });

  it('a redraw while it is being typed waits, and then shows what was typed', async () => {
    await second();
    key('else')!.click();
    const box = top()!.querySelector('textarea')!;
    await type(box, 'Who keeps the inn?');
    patchSlice('data', { elements: [...getState().data.elements, { id: 'x', type: 'character', name: 'Odo Marsh' } as unknown as Element] } as never);
    expect(box.isConnected).toBe(true);
    box.blur();
    await settle();
    expect(line()).toBe('Who keeps the inn?');
  });

  it('before the world\'s elements are here the row waits for its names, and no press moves', async () => {
    await second();
    leaveHome();
    const { elements } = getState().data;
    patchSlice('data', { elements: [], loading: true } as never);
    openHome();
    expect(top()!.querySelector('.atlas-find-row')!.classList.contains('is-waiting')).toBe(true);
    patchSlice('data', { elements, loading: false } as never);
    expect(top()!.querySelector('.atlas-find-row')!.classList.contains('is-waiting')).toBe(false);
  });

  it('Home begins at the very top, until somebody presses or scrolls', async () => {
    await second();
    home().scrollTop = 300; // a late part's own scroll
    patchSlice('sync', { ...getState().sync });
    patchSlice('data', { ...getState().data, elements: [...getState().data.elements, { id: 'x', type: 'character', name: 'Odo' } as unknown as Element] } as never);
    expect(home().scrollTop).toBe(0);
    window.dispatchEvent(new Event('wheel'));
    home().scrollTop = 300;
    patchSlice('data', { ...getState().data, elements: [...getState().data.elements, { id: 'y', type: 'character', name: 'Ann' } as unknown as Element] } as never);
    expect(home().scrollTop).toBe(300);
  });

  describe('what they know now (1.183.0)', () => {
    const AAGJE = '0192a000-0000-7000-8000-000000000c11';
    const box = () => q<HTMLTextAreaElement>('[data-role="find-out-known"] textarea');
    const found = () => foundOf((JSON.parse(localStorage.getItem(REGISTRY_STORAGE_KEY)!) as WorldsRegistry).worlds.find(w => w.id === W)).map(f => [f.asked, f.text]);
    const presses = (role: string) => [...target.querySelectorAll(`[data-role="${role}"] .atlas-find-press`)].map(b => b.textContent);
    const ASKED = 'Who was the fourth one in the boat?';
    const KNOWN = "Aagje's own brother";
    const start = () => world({ find_out: { text: ASKED, at: '2026-12-31T20:00:00.000Z' } }, [['location', INN, 'The inn'], ['character', AAGJE, 'Aagje Dorn']]);

    it('opens a line under their question with the caret in it; left empty, the question is there again the next time', async () => {
      await start();
      key('know')!.click();
      expect(document.activeElement).toBe(box());
      expect(q('.atlas-find-asked')!.textContent).toBe(ASKED);
      expect(presses('find-out-known')).toEqual(['Not yet', 'Done']);
      expect(foot()!.value, 'no question to go on with at the foot').toBe('');
      box()!.blur();
      await settle();
      expect(found()).toEqual([]);
      reload();
      expect(q('[data-role="find-out-found"]')).toBeNull();
      expect(line()).toBe(ASKED);
    });

    it('"Done" over an empty line puts the question away and says so; an answer taken out again brings it back', async () => {
      await start();
      key('know')!.click();
      key('done')!.click();
      await settle();
      expect(q('[data-role="find-out-away"]')!.textContent).toBe('Put away.Undo');
      expect(stored()).toBeNull();
      key('undo')!.click();
      expect(line()).toBe(ASKED);
      key('know')!.click();
      await typeAndLeave(box()!, KNOWN);
      expect(stored(), 'answered').toBeNull();
      await typeAndLeave(box()!, '');
      expect(found()).toEqual([]);
      reload();
      expect(line()).toBe(ASKED);
    });

    it('a question nobody has answered outlives a letter at the foot, another page, and a Home left in a hurry', async () => {
      await start();
      key('know')!.click();
      await type(foot()!, 'W');
      await typeAndLeave(foot()!, '');
      expect(stored()).toBe(ASKED);
      leaveHome();
      openHome();
      expect(line(), 'in the same visit').toBe(ASKED);
      key('know')!.click();
      await type(box()!, KNOWN);
      leaveHome(); // before the line is written down
      await settle();
      expect([found(), stored()]).toEqual([[[ASKED, KNOWN]], null]);
    });

    it('"Done" over an answer leads on to whom it could go with, by keyboard too', async () => {
      await start();
      key('know')!.click();
      await type(box()!, KNOWN);
      key('done')!.focus(); // Tab: the line is left by it
      await settle();
      expect(document.activeElement?.textContent).toBe('Aagje Dorn');
    });

    it('keeps the answer beside its question, offers whom it is about by a first name, and is there the next time', async () => {
      await start();
      key('know')!.click();
      await typeAndLeave(box()!, KNOWN);
      expect(found()).toEqual([[ASKED, KNOWN]]);
      expect(presses('find-out-known')).toEqual(['Aagje Dorn', 'Somebody new']);
      expect(q('[data-role="find-out-known"] .atlas-find-row')!.textContent).toBe('Put this withAagje DornSomebody new');
      await typeAndLeave(foot()!, 'And where is the boat?');
      reload();
      expect(line()).toBe('And where is the boat?');
      expect([...target.querySelectorAll('[data-role="find-out-found"] bdi')].slice(0, 2).map(b => b.textContent)).toEqual([ASKED, KNOWN]);
      expect(presses('find-out-found')).toEqual(['Aagje Dorn', 'Somebody new', 'Put away']);
      q<HTMLButtonElement>('[data-find-key^="drop:"]')!.click();
      expect(found()).toEqual([]);
      key('undrop')!.click();
      expect(found()).toEqual([[ASKED, KNOWN]]);
    });

    it('a press on a name opens their page for it, and it is gone from here only once their text has it', async () => {
      await start();
      key('know')!.click();
      await typeAndLeave(box()!, KNOWN);
      q('[data-find-key^="to:"]')!.click();
      expect(location.hash).toContain(AAGJE);
      expect(takeSentence(INN)).toBeNull();
      const s = takeSentence(AAGJE)!;
      expect(s.text).toBe(KNOWN);
      expect(found(), 'nothing is taken away by the press').toEqual([[ASKED, KNOWN]]);
      s.kept();
      expect(found()).toEqual([]);
    });

    it('an answer corrected just before the press goes out as it is now, and one corrected after it stays', async () => {
      await start();
      key('know')!.click();
      await typeAndLeave(box()!, KNOWN);
      const to = q('[data-find-key^="to:"]')!;
      await type(box()!, 'Her brother Wim');
      to.click();
      const s = takeSentence(AAGJE)!;
      expect([s.text, found()]).toEqual(['Her brother Wim', [[ASKED, 'Her brother Wim']]]);
      await typeAndLeave(box()!, 'Her brother Wim, who never spoke of it');
      s.kept();
      expect(found()).toEqual([[ASKED, 'Her brother Wim, who never spoke of it']]);
    });

    it('the card takes a corrected answer into its text until somebody types there', async () => {
      await start();
      key('know')!.click();
      await typeAndLeave(box()!, KNOWN);
      q('[data-find-key^="new:"]')!.click();
      await typeAndLeave(box()!, 'a brother nobody spoke of');
      const card = q<HTMLFormElement>('[data-role="find-out-new"]')!;
      expect(card.querySelector<HTMLTextAreaElement>('[data-field="text"]')!.value).toBe('a brother nobody spoke of');
      const name = card.querySelector<HTMLInputElement>('[data-field="name"]')!;
      name.value = 'Wim'; name.dispatchEvent(new Event('input', { bubbles: true }));
      card.requestSubmit();
      await settle();
      const wim = (await store.listElements() as unknown as Array<Record<string, unknown>>).find(e => e.name === 'Wim')!;
      expect([wim.description, found()]).toEqual(['a brother nobody spoke of', []]);
    });

    it('an answer emptied under the card lets it go, and one written again has its ways', async () => {
      await start();
      key('know')!.click();
      await typeAndLeave(box()!, KNOWN);
      q('[data-find-key^="new:"]')!.click();
      await typeAndLeave(box()!, '');
      expect([q('[data-role="find-out-new"]'), presses('find-out-known')]).toEqual([null, ['Not yet', 'Done']]);
      await typeAndLeave(box()!, KNOWN);
      expect(presses('find-out-known')).toEqual(['Aagje Dorn', 'Somebody new']);
      expect(q('[data-role="find-out-known"] .atlas-find-row')!.style.visibility).toBe('');
    });

    it('Enter goes on to the first of the ways, and a Tab that left the line keeps its place', async () => {
      await start();
      key('know')!.click();
      await type(box()!, KNOWN);
      box()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await settle();
      expect(document.activeElement).toBe(q('[data-find-key^="to:"]'));
      box()!.focus();
      q('[data-find-key^="new:"]')!.focus();
      await settle();
      expect(document.activeElement).toBe(q('[data-find-key^="new:"]'));
    });

    it('a Character somebody else made is not offered to a contributor', async () => {
      await world({ find_out: { text: ASKED, at: '2026-12-31T20:00:00.000Z' }, state: 'api-linked', api: { world_id: 'x', api_key: 'k', role: 'contributor', membership_id: 'me' } } as never, [['location', INN, 'The inn'], ['character', AAGJE, 'Aagje Dorn']]);
      await store.updateElement(AAGJE, { created_by: 'somebody' } as never);
      patchSlice('data', { elements: await store.listElements(), loading: false } as never);
      if (!key('know')) return; // nobody who may not write here is asked
      key('know')!.click();
      await typeAndLeave(box()!, KNOWN);
      expect(presses('find-out-known').includes('Aagje Dorn')).toBe(mayChange(getState().registry.worlds[0], getState().data.elements.find(e => e.id === AAGJE)!));
    });

    it('somebody new gets a small card with the one the lines name in it; made, they stand in the world and the answer has its place', async () => {
      await start();
      key('know')!.click();
      await typeAndLeave(box()!, KNOWN);
      const begin = () => q('[data-find-key^="new:"]')!.click();
      const card = () => q<HTMLFormElement>('[data-role="find-out-new"]');
      begin();
      expect(document.activeElement).toBe(key('new-name'));
      expect(card()!.querySelector('.atlas-tie-who')!.textContent).toBe("is Aagje Dorn's");
      expect(card()!.querySelector<HTMLTextAreaElement>('[data-field="text"]')!.value).toBe(KNOWN);
      card()!.querySelector<HTMLButtonElement>('.atlas-btn-ghost')!.click();
      await settle();
      expect([card(), found()]).toEqual([null, [[ASKED, KNOWN]]]);
      begin();
      const put = (el: HTMLInputElement | HTMLTextAreaElement, text: string): void => { el.value = text; el.dispatchEvent(new Event('input', { bubbles: true })); };
      put(card()!.querySelector<HTMLInputElement>('[data-field="name"]')!, 'Wim Dorn');
      put(card()!.querySelector<HTMLTextAreaElement>('.atlas-tie-word')!, 'brother');
      card()!.requestSubmit();
      await settle();
      const all = await store.listElements() as unknown as Array<Record<string, unknown>>;
      const wim = all.find(e => e.name === 'Wim Dorn')!;
      expect([wim.type, wim.description, all.filter(e => e.type === 'relation').length]).toEqual(['character', KNOWN, 1]);
      expect(found()).toEqual([]);
      expect([card(), q('[data-role="find-out-known"]')]).toEqual([null, null]);
      expect(home().textContent).toContain('Wim Dornis in your world now.');
    });
  });
});
