/** Whom a new name may be here already (`near-names.ts`), and the two places of an import's review that say it. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { nearNames } from '../../src/import/near-names';
import { mountImportRoom } from '../../src/middle/import-room';
import { getState, patchSlice } from '../../src/core/state';
import { ToastManager } from '../../src/ui/toast-manager';
import type { Element, ElementType } from '../../src/core/types';

let n = 0;
const el = (type: ElementType, name: string): Element => ({ id: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, type, name }) as unknown as Element;
const HERE = [
  el('object', 'Tea flask'), el('object', 'Workshop stove'), el('object', 'The old pump'), el('location', 'Skerrow mill'), el('location', 'The watch of Kallipolis'),
  el('object', '<i>Fuel</i> drum'), el('character', 'Dov Lantry'), el('character', 'Lord Aldric Ferrow'), el('character', 'Josiah Tarn'), el('event', 'The quarrel in the mess'),
];

describe('whom the world holds under a name like it', () => {
  const near = nearNames(HERE);
  const says = (type: ElementType, name: string): string[] => near(type, name).map(e => e.name);
  it('a thing by what it is, a person by the first name', () => {
    expect(says('object', 'Radio room flask')).toEqual(['Tea flask']);
    expect(says('object', 'The Pump')).toEqual(['The old pump']);
    expect(says('character', 'Dov')).toEqual(['Dov Lantry']);
    expect(says('character', 'Aldric')).toEqual(['Lord Aldric Ferrow']);
  });
  it('never by a place, a surname, a title, another kind, or the same name', () => {
    expect(says('location', 'The harbour of Kallipolis')).toEqual([]);
    expect(says('character', 'Walter Tarn')).toEqual([]);
    expect(says('character', 'Lord Osmund')).toEqual([]);
    expect(says('object', 'Skerrow mill')).toEqual([]);
    expect(says('object', '  tea  FLASK ')).toEqual([]);
    expect(says('event', 'Another quarrel')).toEqual([]);
    expect(says('object', '')).toEqual([]);
    expect(says('object', 'No. 1')).toEqual([]);
  });
  it('two people of one first name and another last one are two; one without a last name may be either', () => {
    const near3 = nearNames([el('character', 'John Smith'), el('character', 'Mrs Dalloway'), el('character', 'Jose\u0301')]);
    expect([near3('character', 'John Brown'), near3('character', 'Mrs Ramsay')]).toEqual([[], []]);
    expect([near3('character', 'John').map(e => e.name), near3('character', 'Jos\u00e9 Paz').length]).toEqual([['John Smith'], 1]);
  });
  it('speaks for nobody in the casts of four old novels', () => {
    for (const cast of [
      'Elizabeth Bennet,Jane Bennet,Mary Bennet,Kitty Bennet,Lydia Bennet,Mr. Bennet,Mrs. Bennet,Fitzwilliam Darcy,Georgiana Darcy,Charles Bingley,Caroline Bingley,Mrs. Hurst,Mr. Hurst,George Wickham,William Collins,Lady Catherine de Bourgh,Anne de Bourgh,Colonel Fitzwilliam,Colonel Forster,Mrs. Gardiner,Mr. Gardiner,Mrs. Phillips,Charlotte Lucas,Sir William Lucas,Lady Lucas,Maria Lucas,Mrs. Reynolds,Mrs. Younge,Miss King,Mr. Denny',
      'Sherlock Holmes,Mycroft Holmes,Doctor Watson,Mary Morstan,Inspector Lestrade,Inspector Gregson,Inspector Hopkins,Mrs. Hudson,Professor Moriarty,Colonel Moran,Irene Adler,Doctor Mortimer,Sir Henry Baskerville,Sir Charles Baskerville,Jack Stapleton,Beryl Stapleton,John Barrymore,Eliza Barrymore,Jabez Wilson,Helen Stoner,Doctor Roylott,John Clay,Violet Hunter,Violet Smith,Charles Augustus Milverton,Tobias Gregson,Jefferson Hope,Billy',
      'Pip,Joe Gargery,Mrs. Joe,Miss Havisham,Estella,Abel Magwitch,Compeyson,Herbert Pocket,Matthew Pocket,Belinda Pocket,Sarah Pocket,Mr. Jaggers,John Wemmick,Miss Skiffins,Molly,Biddy,Uncle Pumblechook,Dolge Orlick,Bentley Drummle,Startop,Mr. Wopsle,Clara Barley,Bill Barley,Mrs. Whimple,The Aged Parent,Arthur Havisham,Camilla,Georgiana,Mrs. Coiler,Trabb',
      'Dorothea Brooke,Celia Brooke,Arthur Brooke,Edward Casaubon,Will Ladislaw,Tertius Lydgate,Rosamond Vincy,Fred Vincy,Walter Vincy,Lucy Vincy,Mary Garth,Caleb Garth,Susan Garth,Nicholas Bulstrode,Harriet Bulstrode,Sir James Chettam,Lady Chettam,Mrs. Cadwallader,Humphrey Cadwallader,Camden Farebrother,Mrs. Farebrother,Peter Featherstone,Joshua Rigg,John Raffles,Jane Waule,Solomon Featherstone,Mrs. Plymdale,Doctor Sprague,Doctor Minchin,Mr. Borthrop Trumbull',
    ]) {
      const all = cast.split(',').map(name => el('character', name));
      for (const one of all) expect([one.name, ...nearNames(all.filter(e => e !== one))('character', one.name).map(e => e.name)]).toEqual([one.name]);
    }
  });
  it('nobody the import speaks of itself, and no name twice', () => {
    const a = el('object', 'Tea flask'), b = el('object', 'Tin flask'), c = el('object', 'tin flask');
    expect(nearNames([a, b, c], new Set([a.id]))('object', 'Radio room flask').map(e => e.name)).toEqual(['Tin flask']);
  });
  it('one very long name held costs its length once', () => {
    const near4 = nearNames([el('object', `${'very '.repeat(20_000)}long flask`)]);
    const at = performance.now();
    for (let i = 0; i < 1000; i++) near4('object', `flask ${i} flask`);
    expect(performance.now() - at).toBeLessThan(1000);
  });
  it('two that both say whose, and differ, are two', () => {
    const near2 = nearNames([el('location', 'The mint of Himera'), el('character', 'Gorgos son of Theron')]);
    expect([near2('location', 'The mint of Selinous'), near2('character', 'Gorgos son of Nymbelos')]).toEqual([[], []]);
    expect(near2('location', 'The mint').map(e => e.name)).toEqual(['The mint of Himera']);
  });
  it('a word that more than three carry says nothing', () => {
    const cottages = ['Nab', 'Mill', 'Low', 'Beck'].map(w => el('location', `${w} cottage`));
    expect(nearNames(cottages.slice(0, 3))('location', 'High cottage')).toHaveLength(3);
    expect(nearNames(cottages)('location', 'High cottage')).toEqual([]);
  });
});

describe('the review', () => {
  let room: HTMLElement;
  let unmount: () => void;
  beforeEach(() => {
    window.location.hash = '';
    patchSlice('registry', { ...getState().registry, worlds: [{ id: 'w', name: 'Station' }] } as never);
    patchSlice('active', { worldId: 'w', meta: { id: 'w', name: 'Station' }, opened: true } as never);
    patchSlice('data', { elements: HERE, loading: false } as never);
    room = document.createElement('div'); document.body.appendChild(room);
    unmount = mountImportRoom(room, new ToastManager());
    room.querySelector<HTMLTextAreaElement>('[data-role="paste"]')!.value = JSON.stringify({ Object: [{ name: 'Radio room flask' }, { name: 'Workshop stove' }, { name: '<b>Lamp</b>' }, { name: 'The lost drum' }], Character: [{ name: 'Hanne' }] });
    room.querySelector<HTMLElement>('[data-action="load"]')!.click();
  });
  afterEach(() => { unmount(); document.body.innerHTML = ''; patchSlice('active', null as never); });
  const create = (): HTMLElement => room.querySelector<HTMLElement>('[data-action="created"]')!;

  it('the count of what is created opens into the names, and says whom he has', () => {
    expect(room.querySelector('#imp-created')).toBeNull();
    expect([create().getAttribute('aria-expanded'), create().className.includes('is-warn')]).toEqual(['false', false]);
    create().click();
    expect(create().getAttribute('aria-expanded')).toBe('true');
    expect([...room.querySelectorAll('#imp-created li')].map(l => l.textContent)).toEqual(['Radio room flask (Object), a name like yours: Tea flask', '<b>Lamp</b> (Object)', 'The lost drum (Object), a name like yours: <i>Fuel</i> drum', 'Hanne (Character)']);
    create().click();
    expect(room.querySelector('#imp-created')).toBeNull();
  });
  it('so do the names of a type, for the new ones alone', () => {
    room.querySelector<HTMLElement>('[data-open-type="object"]')!.click();
    expect([...room.querySelectorAll('.atlas-import-name-says')].map(s => s.textContent)).toEqual(['new, a name like yours: Tea flask', 'unchanged', 'new', 'new, a name like yours: <i>Fuel</i> drum']);
  });
  it('nobody is compared where the import becomes a world of its own', () => {
    const i = room.querySelector<HTMLInputElement>('input[value="new"]')!; i.checked = true; i.dispatchEvent(new Event('change', { bubbles: true }));
    create().click();
    expect(room.querySelector('#imp-created')!.textContent).not.toContain('you have');
  });
});
