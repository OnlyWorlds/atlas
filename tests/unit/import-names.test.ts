/**
 * The review opened into names (src/import/names-index.ts, src/middle/import-names.ts): what the import
 * says of each element, what else in it points there, and what a merge does to each field. A large import
 * draws its first names only, and looks for what points at a name once, when first asked.
 */
import { describe, expect, it, vi } from 'vitest';
import { buildNamesIndex } from '../../src/import/names-index';
import { parsePayload } from '../../src/import/parse';
import { reconcile } from '../../src/import/reconcile';
import { mountImportNames, nothingOpen } from '../../src/middle/import-names';
import * as schema from '../../src/editor/field-schema';
import type { ConflictResolution } from '../../src/import/types';
import type { Element } from '../../src/core/types';

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function mount(payload: unknown, existing: Element[] | null = null, onConflict: ConflictResolution = 'add') {
  const parsed = parsePayload(payload);
  const held = existing ?? [];
  const plan = reconcile(parsed, held, { onConflict });
  const host = document.createElement('div');
  mountImportNames(host, { index: buildNamesIndex(parsed, plan, held), plan, merging: !!existing, worldRead: true, existing: held, open: nothingOpen() });
  const words = (el: ParentNode, sel: string) => [...el.querySelectorAll<HTMLElement>(sel)].map(e => e.textContent!.replace(/\s+/g, ' ').trim());
  const press = (sel: string) => host.querySelector<HTMLButtonElement>(sel)!.click();
  return {
    host, words, press,
    names: () => words(host, '.atlas-import-name-text'),
    says: () => words(host, '.atlas-import-name-says'),
    one: (at: string) => {
      press(`[data-open-name="${at}"]`);
      const box = host.querySelector(`#imp-one-${at.replace(':', '-')}`)!;
      return { rows: words(box, '.atlas-import-one-row'), by: words(box, '[data-role="linked-from"]')[0], texts: words(box, '[data-role="named-in-text"]')[0], box };
    },
  };
}

describe('an import, opened into names', () => {
  const STORY = [
    { type: 'character', name: 'Ivo', location: 'Kelp House', atlas_aliases: ['I.'], x_mood: 'low', description: '  ' },
    { type: 'event', name: 'The missing key', characters: ['Maren', 'ivo', 'Nobody'], description: 'Gone.\nSince Tuesday.' },
    { type: 'character', name: 'Maren', friends: ['Ivo', 'Maren'] },
    { type: 'relation', name: 'Two who know', characters: ['Maren', 'Ivo'], actor: 'Maren' },
    { type: 'location', name: 'Kelp House' },
  ];

  it('each count is closed, and opens into its names in the import\'s order, one type at a time', () => {
    const v = mount(STORY);
    expect(v.names()).toEqual([]);
    const chip = v.host.querySelector('[data-open-type="character"]')!;
    expect(chip.textContent).toContain('2 characters');
    expect(chip.getAttribute('aria-expanded')).toBe('false');
    v.press('[data-open-type="character"]');
    expect(chip.getAttribute('aria-expanded')).toBe('true');
    expect(v.names()).toEqual(['Ivo', 'Maren']);
    v.press('[data-open-type="event"]');
    expect(v.names()).toEqual(['The missing key']);
    expect(chip.getAttribute('aria-expanded')).toBe('false');
    v.press('[data-open-type="event"]');
    expect(v.names()).toEqual([]);
  });

  it('a name opens into its fields as they came, and under them what links to it', () => {
    const v = mount(STORY);
    v.press('[data-open-type="character"]');
    const ivo = v.one('character:0');
    // Nothing of Atlas's own, no empty field; a person's own field; a link by the name of what it points at.
    expect(ivo.rows).toEqual(['LocationKelp House', 'Moodlow']);
    expect(ivo.by).toBe('Linked from: Maren (Character), The missing key (Event), Two who know (Relation)');
    // Each source once, never itself.
    expect(v.one('character:1').by).toBe('Linked from: The missing key (Event), Two who know (Relation)');
    v.press('[data-open-type="event"]');
    const key = v.one('event:0');
    expect(key.rows).toEqual(['CharactersMaren, Ivo, Nobody (not found, left out)', 'DescriptionGone. Since Tuesday.']);
    expect(key.by).toBe('Nothing else in this import links to it.');
    expect(key.texts).toBeUndefined();
  });

  it('whose text speaks of a name is said beside whose links do: whole words, the same case, no short name', () => {
    const v = mount({
      Character: [
        { name: 'Hanne', x_knows: 'Hanne herself' }, { name: 'Piet', background: 'Told Hanne of the drum.' }, { name: 'Ruben', x_knows: ["Hanne's drum"] },
        { name: 'Anna', background: 'Hannes, hanne, Johanne, Hanne_2, Ha', image_url: 'https://x.test/Hanne.png' }, { name: 'Ha' }, { name: 'Jan Bo', description: 'Told by Piet, Jan Bo.' },
      ],
      Event: [{ name: 'Hanne leaves', atlas_note: 'Hanne' }, { name: 'The end', description: `With [Jan Bo](ow://character/${id(1)}).`, x_identity_key: 'Hanne' }],
    });
    v.press('[data-open-type="character"]');
    expect(v.one('character:0')).toMatchObject({ by: 'Nothing else in this import links to it.', texts: 'Named in the text of: Piet (Character), Ruben (Character)' });
    expect(v.one('character:1').texts).toBe('Named in the text of: Jan Bo (Character)');
    expect(v.one('character:4').texts).toBeUndefined();
    expect(v.one('character:5').texts).toBe('Named in the text of: The end (Event)');
  });

  it('more than twenty whose text speaks of a name: twenty, and how many more', () => {
    const v = mount({ Character: [{ name: 'Hanne (the elder)' }, ...Array.from({ length: 23 }, (_, i) => ({ name: `C${i}`, description: 'Knows Hanne (the elder).' }))] });
    v.press('[data-open-type="character"]');
    expect(v.one('character:0').texts).toMatch(/C19 \(Character\) and 3 more$/);
  });

  it('"holds only its name" stands only where that is so', () => {
    const v = mount({ Character: [{ name: 'Ivo', id: id(1), description: ' ' }, { name: 'Maren', x_knows: 'Of the drum' }, { name: 'Tor', atlas_aliases: ['T.'] }] });
    v.press('[data-open-type="character"]');
    expect(v.one('character:0').box.textContent).toContain('The import holds only its name.');
    expect(v.one('character:1').rows).toEqual(['KnowsOf the drum']);
    expect(v.one('character:2').box.textContent).toContain('The import holds its name, and nothing else that shows here.');
  });

  it('ids read as names, of the import or of the open world', () => {
    const held = [{ id: id(9), type: 'character', name: 'Bette Lund' }] as unknown as Element[];
    const v = mount({ Character: [{ id: id(1), name: 'Ivo' }], Event: [{ name: 'E', characters: [id(1), id(9), id(8)] }] }, held);
    v.press('[data-open-type="event"]');
    expect(v.one('event:0').rows[0]).toContain('Ivo, Bette Lund, (missing element)');
    v.press('[data-open-type="character"]');
    expect(v.one('character:0').by).toBe('Linked from: E (Event)');
  });

  it('one id on two records: a link to it reads as the one it is written to', () => {
    const v = mount({ Character: [{ id: id(5), name: 'First' }, { id: id(5), name: 'Second' }, { name: 'Third', friends: [id(5)] }] });
    v.press('[data-open-type="character"]');
    expect(v.one('character:2').rows).toEqual(['FriendsFirst']);
    expect(v.one('character:0').by).toContain('Third (Character)');
    expect(v.one('character:1').by).not.toContain('Third');
  });

  it('a pin names an element of any type, and a record left out by the import is no name', () => {
    const v = mount({ Character: [{ name: 'Ivo' }, { description: 'nameless' }], Map: [{ name: 'Point' }], Pin: [{ map: 'Point', element_type: 'Character', element_id: 'Ivo' }] });
    v.press('[data-open-type="character"]');
    expect(v.names()).toEqual(['Ivo']);
    expect(v.one('character:0').by).toBe('Linked from: The unnamed pin (Pin)');
  });

  it('a stranger\'s names and texts are text, each in its own run', () => {
    const bad = '<img src=x onerror=alert(1)>';
    const v = mount({ Character: [{ name: bad, description: bad, friends: [bad + '2'] }] });
    v.press('[data-open-type="character"]');
    const one = v.one('character:0');
    expect(v.host.querySelector('img')).toBeNull();
    expect(v.names()).toEqual([bad]);
    expect(one.box.querySelectorAll('bdi').length).toBe(2);
    expect(v.host.querySelector('.atlas-import-name-text > bdi')!.textContent).toBe(bad);
  });
});

describe('a merge, opened into names', () => {
  const HELD = [
    { id: id(1), type: 'character', name: 'Anselm Rook', background: 'Miller.', birthplace: id(3), friends: [id(2)], x_mood: 'grim' },
    { id: id(2), type: 'character', name: 'Bette Lund' }, { id: id(3), type: 'location', name: 'Oste' },
  ] as unknown as Element[];
  const TWO = { Character: [
    { name: 'Anselm Rook', background: 'Baker.', motivations: 'The mill.', birthplace: 'Lund', friends: ['Bette Lund', 'Cass'], x_mood: 'glad', x_age: 40 },
    { name: 'Bette Lund' }, { name: 'Cass' },
  ], Location: [{ name: 'Lund' }] };

  it('says beside each field what is added and what stays, and beside each name how many', () => {
    const v = mount(TWO, HELD);
    v.press('[data-open-type="character"]');
    expect(v.says()).toEqual(['3 added, 3 left as yours', 'unchanged', 'new']);
    expect(v.one('character:0').rows).toEqual([
      'BackgroundBaker.Yours stays: Miller.',
      'MotivationsThe mill.Added',
      'BirthplaceLundYours stays: Oste',
      'FriendsBette Lund, CassAdded: Cass',
      'MoodgladYours stays: grim',
      'Age40Added',
    ]);
  });

  it('another choice says only what happens to the name', () => {
    const v = mount(TWO, HELD, 'skip');
    v.press('[data-open-type="character"]');
    expect(v.says()).toEqual(['skip', 'skip', 'new']);
    expect(v.one('character:0').rows[0]).toBe('BackgroundBaker.');
  });
});

describe('a large import', () => {
  it('draws the first 200 names, the rest on a press, and builds the look for pointers once, when asked', () => {
    const many = { Character: Array.from({ length: 20_000 }, (_, i) => ({ name: `C${i}`, friends: [`C${(i + 1) % 20_000}`] })) };
    const spy = vi.spyOn(schema, 'relationFieldsFor');
    const v = mount(many);
    spy.mockClear();
    v.press('[data-open-type="character"]');
    expect(v.names()).toHaveLength(200);
    expect(spy).not.toHaveBeenCalled(); // nothing looked for before a name opens
    expect(v.one('character:0').by).toBe('Linked from: C19999 (Character)');
    const first = spy.mock.calls.length;
    expect(v.one('character:1').by).toBe('Linked from: C0 (Character)');
    expect(spy.mock.calls.length - first).toBeLessThan(first);
    expect(v.host.querySelector('[data-names-rest]')!.textContent).toBe('Show the other 19,800');
  }, 30_000);

  it('a press draws the rest, and the keyboard goes on at the first of them', () => {
    const v = mount({ Character: Array.from({ length: 230 }, (_, i) => ({ name: `C${i}` })) });
    document.body.appendChild(v.host);
    v.press('[data-open-type="character"]');
    v.press('[data-names-rest]');
    expect(v.names()).toHaveLength(230);
    expect(v.names()[229]).toBe('C229');
    expect(document.activeElement!.textContent).toContain('C200');
    expect(v.host.querySelector('[data-names-rest]')).toBeNull();
    v.host.remove();
  });
});
