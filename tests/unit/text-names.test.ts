/**
 * The names a text uses again and again that no element has (`core/text-names.ts`), and their rows under
 * Potentials. Each case of what is NOT a name was a wrong line in the count that came before the code.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dismissedNameKey, isUntaken, namesUsedIn, takenNames } from '../../src/core/text-names';
import { mountContextLists, namesWithoutPage } from '../../src/tabs/right/context-pane-lists';
import { patchSlice } from '../../src/core/state';
import { getActiveStore, setActiveStore } from '../../src/core/active-store';
import { ElementCreateModal } from '../../src/ui/element-create-modal';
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

  it('a heading alone makes no name, and counts once there is one; a list\'s mark is none of the text', () => {
    expect(names('# We left Margot there\n\n# We met Margot here\n\nWe like Margot.')).toEqual([]);
    expect(names('# Margot\n\n"Margot!" "Margot?" We met Margot. We like Margot.')).toEqual(['Margot 5']);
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
    for (const n of [1, 3, 20]) expect(names(nouns.repeat(n))).toEqual([]);
    expect(names('Der Regen fiel auf die Stadt. Anna nahm den Brief, und der Regen hörte nicht auf. Der Brief war von ihrer Mutter. Regen, Regen, dachte sie. Am Fenster lag noch ein Brief.')).toEqual([]);
    expect(names(`${'and so it went on for a long time, as it does. '.repeat(20)}${MARGOT}`)).toEqual(['Margot 3']);
  });

  it('who mostly starts the sentences is found, in the past and in the present', () => {
    expect(names('Margot lit the lamp. Pip watched Margot. Margot smiled at him.')).toEqual(['Margot 3']);
    expect(names('I follow Margot down the stairs. Margot moves fast. I call out, but Margot keeps going. At the bottom Margot stops. I see what Margot sees.')).toEqual(['Margot 5']);
  });

  it('a recap full of names keeps them as it grows', () => {
    const recap = 'We met Vane at the keep. Vane wants the stone. Kessa stole the stone from Vane and hid it with Aldous. Aldous told Kessa that Vane was coming. ';
    for (const n of [2, 12]) expect(names(recap.repeat(n)).map(x => x.split(' ')[0])).toEqual(['Vane', 'Aldous', 'Kessa']);
  });

  it('a first name said once does not take the whole name away; two people of one name are both said', () => {
    expect(names('We met Ilsa Brandt. They like Ilsa Brandt. He asked Ilsa Brandt. "Call me Ilsa," she said.')).toEqual(['Ilsa Brandt 3']);
    expect(names('We met John Smith. We like John Smith. We left John Smith. We met Mary Smith. We like Mary Smith. We left Mary Smith. We asked Smith. They saw Smith.')).toEqual(['Smith 8', 'John Smith 3', 'Mary Smith 3']);
  });

  it('names in parts, short ones, and those with small words inside are whole', () => {
    for (const n of ['Jean-Luc', 'Al-Rashid', 'DeVito', 'T\'Pol', 'Bo', 'Jean de la Tour', 'Piet van der Berg', 'New York']) {
      expect(names(`We asked for ${n}. They came to ${n}. She thinks of ${n}.`)).toEqual([`${n} 3`]);
    }
    expect(names('We asked J. R. Poole. They like J. R. Poole. It was J. R. Poole.')).toEqual(['Poole 3']);
  });

  it('a name that begins with New is whole at the start of a sentence too, and words with a comma between are two', () => {
    expect(names('We came to New York in the spring. New York was loud. She had left New York before. New York did not miss her. He loved New York.')).toEqual(['New York 5']);
    expect(names('We met Mara Vell. They like Mara Vell. It was Mara Vell. He told Mara, Vell and Pip to go.')).toEqual(['Mara Vell 3']);
  });

  it('a language, a feast and an adjective before a noun in -eed are no names', () => {
    expect(names('She spoke English. He learned English. They liked English. We came at Christmas. They left at Christmas. It was Christmas.')).toEqual([]);
    expect(names('He sowed Egyptian seed. They sold Egyptian seed. We ate Egyptian seed.')).toEqual([]);
  });

  it('one name with its accent stored in two ways is one', () => {
    expect(names('We met Zoë. We like Zoe\u0308. We left Zoë.')).toEqual(['Zoë 3']);
  });

  it('a script without capitals answers nothing', () => {
    expect(names('מרה הלכה. ראינו את מרה. אמרו למרה. מרה חזרה.')).toEqual([]);
  });

  it('other languages\' letters are letters', () => {
    expect(names('Ils voient Cunégonde. On aime Cunégonde. Où est Cunégonde ? Elle rit.')).toEqual(['Cunégonde 3']);
  });

  it('a long or hostile text costs its length', () => {
    for (const text of ['['.repeat(2e5), 'Ab '.repeat(1e5), '<a'.repeat(1e5), '`a'.repeat(1e5), 'Mr. '.repeat(1e5), ' '.repeat(4e5), '-'.repeat(4e5),
      `We met Ab-${'a'.repeat(40)}X.`, `We met Key-${'a1b2'.repeat(10)}Q.`, `We met Ab-${'a'.repeat(3e5)}X.`, `We met ${'Ab-'.repeat(1e5)}X.`, `We met ${'Ab'.repeat(1e5)}CD.`,
      Array.from({ length: 6000 }, (_, i) => `We met Q${'abcdefghij'[i % 10]}${[...String(i)].map(d => 'klmnopqrst'[+d]).join('')} Smith. `.repeat(2)).join('') + 'We met Smith. We like Smith. '.repeat(3)]) {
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
  it('an accent stored the other way, and the plural of a family, are taken', () => {
    const t = takenNames(['Zoe\u0308', 'Harkonnen']);
    expect(['Zoë', 'Harkonnens'].map(n => isUntaken(n, t))).toEqual([false, false]);
  });
  it('a title takes its whole name and none of the words in it', () => {
    const t = takenNames([], ['Margot comes home', 'Hollin']);
    expect(['Margot', 'Margot comes home', 'Hollin'].map(n => isUntaken(n, t))).toEqual([true, false, false]);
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
  /** A store as slow as a disk whose writes to one element wait for each other, as the folder store's do. */
  const diskOf = (n: Element) => {
    let now = n as Element & { atlas_dismissed_suggestions?: string[] };
    let chain: Promise<unknown> = Promise.resolve();
    let writes = 0;
    const updateElementWith = (id: string, mutate: (e: Element) => Partial<Element> | null) => (chain = chain.then(async () => {
      if (id !== n.id) return null;
      const patch = mutate(now);
      await new Promise(done => setTimeout(done, 5));
      if (patch) { now = { ...now, ...patch } as typeof now; writes++; }
      return now;
    }));
    setActiveStore({ updateElementWith, listElements: async () => [now] } as never);
    return { kept: () => now.atlas_dismissed_suggestions, writes: () => writes };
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
    const open = vi.spyOn(ElementCreateModal.prototype, 'open').mockImplementation(() => {});
    const n = scene();
    rows(mount(n, [n]))[0].querySelector<HTMLElement>('[data-action="create-named"]')!.click();
    expect(open).toHaveBeenCalledTimes(1);
    expect((open.mock.contexts[0] as unknown as { opts: unknown }).opts).toEqual({ initialName: 'Margot', suppressNavigate: true });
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
    const disk = diskOf(n);
    rows(host)[0].querySelector<HTMLElement>('[data-action="dismiss-name"]')!.click();
    await vi.waitFor(() => expect(said).toHaveBeenCalledTimes(1));
    expect(disk.kept()).toEqual(['c9', 'name:margot']);
    expect(said.mock.calls[0][0]).toBe('Margot is no longer suggested for this narrative');
    void said.mock.calls[0][3]!.actions![0].run();
    await vi.waitFor(() => expect(disk.kept()).toEqual(['c9']));
    expect(namesWithoutPage(n, [n], new Set([dismissedNameKey('Margot')]))).toEqual([]);
  });

  it('two × pressed before the first is written are both kept', async () => {
    const n = scene({ story: `${MARGOT} They looked at Pip. They waited for Pip.` });
    vi.spyOn(toastManager, 'show').mockImplementation(() => {});
    const host = mount(n, [n]);
    const disk = diskOf(n);
    expect(rows(host).map(r => r.dataset.textName)).toEqual(['Margot', 'Pip']);
    for (const r of rows(host)) r.querySelector<HTMLElement>('[data-action="dismiss-name"]')!.click();
    await vi.waitFor(() => expect(disk.kept()).toEqual(['name:margot', 'name:pip']));
  });

  it('a × that failed and is tried again keeps its Undo', async () => {
    const n = scene();
    const host = mount(n, [n]);
    const disk = diskOf(n);
    const store = getActiveStore() as unknown as { updateElementWith: (...a: unknown[]) => Promise<unknown> };
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(store, 'updateElementWith').mockRejectedValueOnce(new DOMException('full', 'QuotaExceededError'));
    const said = vi.spyOn(toastManager, 'show').mockImplementation(() => {});
    const failed = vi.spyOn(toastManager, 'problem').mockImplementation(() => {});
    rows(host)[0].querySelector<HTMLElement>('[data-action="dismiss-name"]')!.click();
    await vi.waitFor(() => expect(failed).toHaveBeenCalledTimes(1));
    expect(said).not.toHaveBeenCalled();
    void failed.mock.calls[0][1]!.fixes!.find(f => f.label === 'Retry now')!.run();
    await vi.waitFor(() => expect(said).toHaveBeenCalledTimes(1));
    expect(disk.kept()).toEqual(['name:margot']);
    expect(said.mock.calls[0][3]!.actions![0].label).toBe('Undo');
  });

  it('Undo in another world writes nothing and says so', async () => {
    const n = scene();
    const said = vi.spyOn(toastManager, 'show').mockImplementation(() => {});
    const host = mount(n, [n]);
    diskOf(n);
    rows(host)[0].querySelector<HTMLElement>('[data-action="dismiss-name"]')!.click();
    await vi.waitFor(() => expect(said).toHaveBeenCalledTimes(1));
    const other = diskOf(el('n2', 'narrative', 'Elsewhere'));
    patchSlice('data', { elements: [el('n2', 'narrative', 'Elsewhere')] });
    void said.mock.calls[0][3]!.actions![0].run();
    await vi.waitFor(() => expect(said).toHaveBeenCalledTimes(2));
    expect(said.mock.calls[1][0]).toContain('Margot stays dismissed');
    expect(other.writes()).toBe(0);
  });

  it('a story called after her does not give Margot an element', () => {
    const n = scene({ name: 'Margot comes home' });
    expect(namesWithoutPage(n, [n, el('e1', 'event', 'Death of Margot')], new Set()).map(x => x.name)).toEqual(['Margot']);
    expect(namesWithoutPage(n, [n, el('c1', 'character', 'Margot Vane')], new Set())).toEqual([]);
  });

  it('eight at most, the most used first', () => {
    const many = ['Ada', 'Bram', 'Cleo', 'Dov', 'Esme', 'Finn', 'Gwil', 'Hana', 'Ivo', 'Joss'].map((x, i) => `we met ${x}. `.repeat(3 + i)).join('');
    const n = scene({ story: `${'and so it went on for a long time, as it does. '.repeat(60)}${many}` });
    expect(namesWithoutPage(n, [n], new Set()).map(x => x.name)).toEqual(['Joss', 'Ivo', 'Hana', 'Gwil', 'Finn', 'Esme', 'Dov', 'Cleo']);
  });
});
