/**
 * The names a text uses again and again that no element has (`core/text-names.ts`), and their rows under
 * Potentials. Each case of what is NOT a name was a wrong line in the count that came before the code.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dismissedNameKey, isUntaken, namesUsedIn, takenNames } from '../../src/core/text-names';
import { mountContextLists, namesWithoutPage } from '../../src/tabs/right/context-pane-lists';
import { patchSlice } from '../../src/core/state';
import { setActiveStore } from '../../src/core/active-store';
import * as door from '../../src/ui/create-element-door';
import { toastManager } from '../../src/ui/toast-manager';
import type { Element } from '../../src/core/types';

const names = (text: string): string[] => namesUsedIn(text).map(n => `${n.name} ${n.count}`);
const MARGOT = 'The rain had stopped when Margot came in. Nobody spoke to Margot. "Sit," said Pip, and at last Margot sat.';

describe('namesUsedIn', () => {
  it('a name written three times, with how often; one written once is not said', () => {
    expect(names(MARGOT)).toEqual(['Margot 3']);
  });

  it('twice is not enough', () => {
    expect(names('We saw Margot. We asked Margot.')).toEqual([]);
  });

  it('the first word of a sentence is no name, however often it stands there', () => {
    expect(names('Rain fell. Rain fell on us. Rain was all we had. Rain came again.')).toEqual([]);
  });

  it('a word the text also writes small is no name', () => {
    expect(names('They feared Winter. All of them knew Winter. Nobody loved Winter. It was a hard winter.')).toEqual([]);
  });

  it('a word that takes an article is no name, though it stands alone', () => {
    expect(names('He bought a Phoenician. She sold the Phoenician. They burned a Phoenician. We met the Phoenician.')).toEqual([]);
  });

  it('nor one that never stands alone, though it takes no article', () => {
    expect(names('He bought Phoenician glass there. She sold Phoenician hulls here. They burned Phoenician camps too. We met Phoenician crews often.')).toEqual([]);
  });

  it('a word that only ever stands inside a longer name is not said by itself', () => {
    expect(names('We fought the Country Bosses there. They sent the Country Bosses home. I saw the Country Bosses.')).toEqual([]);
  });

  it('a longer form counts for the shorter one', () => {
    expect(names('They feared Laseen. They served Empress Laseen, and hated Laseen. It was Empress Laseen.')).toEqual(['Laseen 4']);
  });

  it('an \'s and a curly one belong to no name; a name with one inside is whole', () => {
    expect(names('We drank at Margot\'s. We slept at Margot’s house. We left Margot. We asked O’Brien. We like O’Brien. It was O’Brien.')).toEqual(['Margot 3', 'O’Brien 3']);
  });

  it('a weekday, a kind of element, an initialism and a numbered part are no names', () => {
    for (const w of ['Monday', 'Trait', 'NPCs', 'Appendix 3']) expect([w, names(`We asked for ${w}. They came to ${w}. She thinks of ${w}. He spoke of ${w}.`)]).toEqual([w, []]);
    expect(names('We asked for Margot. They came to Margot. She thinks of Margot. He spoke of Margot.')).toEqual(['Margot 4']);
  });

  it('a heading and a list\'s mark are read as such', () => {
    expect(names('# We left Margot there\n\nWe met Margot. We like Margot.')).toEqual([]);
    expect(names('- we met Margot\n- they left Margot\n- we miss Margot')).toEqual(['Margot 3']);
  });

  it('an element\'s link is not counted, nor its label; a web link\'s label is prose', () => {
    expect(names(`${MARGOT.replace(/Margot/g, '[Margot](ow://character/00000000-0000-0000-0000-000000000001)')}`)).toEqual([]);
    expect(names('We saw [Margot](https://example.com/a). We met Margot. We left Margot.')).toEqual(['Margot 3']);
  });

  it('Mr. ends no sentence', () => {
    expect(names('We asked Mr. Poole. Then Mr. Poole went. I like Mr. Poole.')).toEqual(['Poole 3']);
  });

  it('a text that writes every noun with a capital answers nothing; the same names in one that does not are said', () => {
    const nouns = 'Er ging in das Zimmer, sie sah die Mutter, und in dem Zimmer war die Mutter. ';
    expect(names(nouns.repeat(3))).toEqual(['Mutter 6', 'Zimmer 6']); // too short to tell a language by
    expect(names(nouns.repeat(20))).toEqual([]);
    expect(names(`${'and so it went on for a long time, as it does. '.repeat(20)}${MARGOT}`)).toEqual(['Margot 3']);
  });

  it('a script without capitals answers nothing', () => {
    expect(names('מרה הלכה. ראינו את מרה. אמרו למרה. מרה חזרה.')).toEqual([]);
  });

  it('other languages\' letters are letters', () => {
    expect(names('Ils voient Cunégonde. On aime Cunégonde. Où est Cunégonde ? Elle rit.')).toEqual(['Cunégonde 3']);
  });

  it('a long or hostile text costs its length', () => {
    for (const text of ['['.repeat(2e5), 'Ab '.repeat(1e5), '<a'.repeat(1e5), '`a'.repeat(1e5), 'Mr. '.repeat(1e5), ' '.repeat(4e5), '-'.repeat(4e5)]) {
      const t = performance.now();
      namesUsedIn(text);
      expect(performance.now() - t).toBeLessThan(1500);
    }
  });
});

describe('isUntaken', () => {
  const taken = takenNames(['Mara Vell', 'The Grey Harbour', 'O\'Brien']);
  it('a name an element has, whole, in part, without its The, or with the other apostrophe, is taken', () => {
    for (const n of ['Mara Vell', 'mara vell', 'Mara', 'Vell', 'Grey Harbour', 'O’Brien']) expect([n, isUntaken(n, taken)]).toEqual([n, false]);
  });
  it('a name with a word no element has is not', () => {
    expect(isUntaken('Margot', taken)).toBe(true);
    expect(isUntaken('Mara Quill', taken)).toBe(true);
  });
});

describe('the rows under Potentials', () => {
  const el = (id: string, type: string, name: string, extra: Record<string, unknown> = {}): Element => ({ id, type, name, ...extra }) as unknown as Element;
  const scene = (extra: Record<string, unknown> = {}) => el('n1', 'narrative', 'Arrival', { story: MARGOT, ...extra });
  const mount = (narrative: Element, elements: Element[]): HTMLElement => {
    patchSlice('data', { elements });
    const host = document.createElement('div');
    document.body.appendChild(host);
    mountContextLists({ host, narrative, onSelect: () => {} });
    return host;
  };
  const rows = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>('[data-text-name]')];
  beforeEach(() => { document.body.innerHTML = ''; });
  afterEach(() => { setActiveStore(null); vi.restoreAllMocks(); });

  it('a name with no element stands there with how often, and the column does not say it is empty', () => {
    const n = scene();
    const host = mount(n, [n]);
    expect(rows(host).map(r => r.querySelector('.atlas-context-pane-row')!.textContent)).toEqual(['format_quoteMargot3 times']);
    expect(host.querySelector('.atlas-context-pane-list-suggested .atlas-context-pane-empty')).toBeNull();
  });

  it('Create opens the dialog with the name in it, and stays in the room', () => {
    const open = vi.spyOn(door, 'openCreateDoor').mockImplementation(() => {});
    const n = scene();
    rows(mount(n, [n]))[0].querySelector<HTMLElement>('[data-action="create-named"]')!.click();
    expect(open).toHaveBeenCalledTimes(1);
    expect(open.mock.calls[0][1]).toEqual({ initialName: 'Margot', suppressNavigate: true });
  });

  it('once an element has the name, by name or alias, it is a row with Link and no longer said here', () => {
    const n = scene();
    for (const m of [el('c1', 'character', 'Margot'), el('c1', 'character', 'The Baker', { atlas_aliases: ['Margot'] })]) {
      const host = mount(n, [n, m]);
      expect(rows(host)).toEqual([]);
      expect(host.querySelector('[data-named]')?.getAttribute('data-element-id')).toBe('c1');
    }
  });

  it('× keeps the name among the narrative\'s dismissed, beside what is there, and Undo takes it out; kept, it is not said again', async () => {
    const n = scene({ atlas_dismissed_suggestions: ['c9'] });
    const said = vi.spyOn(toastManager, 'show').mockImplementation(() => {});
    const host = mount(n, [n]);
    const updateElement = vi.fn(async () => {});
    setActiveStore({ updateElement, listElements: async () => [n] } as never);
    rows(host)[0].querySelector<HTMLElement>('[data-action="dismiss-name"]')!.click();
    await vi.waitFor(() => expect(updateElement).toHaveBeenCalledWith('n1', { atlas_dismissed_suggestions: ['c9', 'name:margot'] }));
    await vi.waitFor(() => expect(said).toHaveBeenCalledTimes(1));
    expect(said.mock.calls[0][0]).toBe('Margot is no longer suggested for this narrative');
    patchSlice('data', { elements: [scene({ atlas_dismissed_suggestions: ['c9', 'name:margot'] })] });
    void said.mock.calls[0][3]!.actions![0].run();
    await vi.waitFor(() => expect(updateElement).toHaveBeenLastCalledWith('n1', { atlas_dismissed_suggestions: ['c9'] }));
    expect(namesWithoutPage(n, [n], new Set([dismissedNameKey('Margot')]))).toEqual([]);
  });

  it('eight at most, the most used first', () => {
    const many = ['Ada', 'Bram', 'Cleo', 'Dov', 'Esme', 'Finn', 'Gwil', 'Hana', 'Ivo', 'Joss'].map((x, i) => `we met ${x}. `.repeat(3 + i)).join('');
    const n = scene({ story: `${'and so it went on for a long time, as it does. '.repeat(60)}${many}` });
    expect(namesWithoutPage(n, [n], new Set()).map(x => x.name)).toEqual(['Joss', 'Ivo', 'Hana', 'Gwil', 'Finn', 'Esme', 'Dov', 'Cleo']);
  });
});
