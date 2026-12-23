/**
 * "Add to what's there" (src/import/add-to.ts): the rule as a table, then what reconcile counts and
 * names with it before anything is written.
 */
import { describe, expect, it } from 'vitest';
import { addTo, addToWorld, newThings } from '../../src/import/add-to';
import { parsePayload } from '../../src/import/parse';
import { reconcile } from '../../src/import/reconcile';
import type { Element, ElementType } from '../../src/core/types';

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const el = (n: number, type: ElementType, name: string, rest: Record<string, unknown> = {}): Element =>
  ({ id: id(n), type, name, local_updated_at: '2026-01-01T00:00:00.000Z', ...rest }) as unknown as Element;

type Said = 'filled' | 'joined' | 'left' | 'nothing';
interface Row { what: string; type?: ElementType; field: string; mine?: unknown; theirs: unknown; says: Said; after?: unknown; text?: boolean }

const ROWS: Row[] = [
  // text
  { what: 'a text absent in mine', field: 'motivations', theirs: 'Wants the mill back.', says: 'filled', after: 'Wants the mill back.' },
  { what: 'a text null in mine', field: 'motivations', mine: null, theirs: 'Wants the mill back.', says: 'filled', after: 'Wants the mill back.' },
  { what: 'an empty text in mine', field: 'motivations', mine: '', theirs: 'x', says: 'filled', after: 'x' },
  { what: 'only spaces in mine', field: 'motivations', mine: ' \n ', theirs: 'x', says: 'filled', after: 'x' },
  { what: 'only spaces in theirs', field: 'motivations', theirs: '  ', says: 'nothing' },
  { what: 'an equal text', field: 'background', mine: 'Miller.', theirs: 'Miller.', says: 'nothing' },
  { what: 'the same text with spaces at its ends', field: 'background', mine: 'Miller.', theirs: '  Miller.\n', says: 'nothing' },
  { what: 'the same text with other line endings', field: 'background', mine: 'a\nb', theirs: 'a\r\nb', says: 'nothing' },
  { what: 'a differing text', field: 'background', mine: 'Miller.', theirs: 'Baker.', says: 'left', text: true },
  // numbers
  { what: 'a number absent in mine', field: 'birth_date', theirs: 12, says: 'filled', after: 12 },
  { what: '0 in mine is a value', field: 'birth_date', mine: 0, theirs: 12, says: 'left', text: false },
  { what: '0 in theirs is a value', field: 'birth_date', theirs: 0, says: 'filled', after: 0 },
  { what: 'an equal number', field: 'birth_date', mine: 12, theirs: 12, says: 'nothing' },
  // yes and no
  { what: 'false in mine is a value', field: 'x_alive', mine: false, theirs: true, says: 'left', text: false },
  { what: 'false in theirs is a value', field: 'x_alive', theirs: false, says: 'filled', after: false },
  // a single link
  { what: 'a single link absent in mine', field: 'birthplace', theirs: id(5), says: 'filled', after: id(5) },
  { what: 'an equal single link', field: 'birthplace', mine: id(5), theirs: id(5), says: 'nothing' },
  { what: 'a differing single link', field: 'birthplace', mine: id(5), theirs: id(6), says: 'left', text: false },
  // a list of links
  { what: 'a list absent in mine', field: 'friends', theirs: [id(5)], says: 'joined', after: [id(5)] },
  { what: 'an empty list in mine', field: 'friends', mine: [], theirs: [id(5)], says: 'joined', after: [id(5)] },
  { what: 'an empty list in theirs', field: 'friends', mine: [id(5)], theirs: [], says: 'nothing' },
  { what: 'mine first in my order, then what is new', field: 'friends', mine: [id(9), id(5)], theirs: [id(5), id(2), id(9), id(1)], says: 'joined', after: [id(9), id(5), id(2), id(1)] },
  { what: 'a list mine already holds whole', field: 'friends', mine: [id(9), id(5)], theirs: [id(5)], says: 'nothing' },
  // another tool's field, whole or not at all
  { what: 'an x_ list absent in mine', field: 'x_order', theirs: ['a', 'b'], says: 'filled', after: ['a', 'b'] },
  { what: 'an x_ list is never joined', field: 'x_order', mine: ['a'], theirs: ['a', 'b'], says: 'left', text: false },
  { what: 'an x_ list with nothing in it', field: 'x_order', mine: [], theirs: ['a'], says: 'filled', after: ['a'] },
  { what: 'an x_ list with nothing in it in theirs', field: 'x_order', theirs: [], says: 'nothing' },
  { what: 'an equal x_ list', field: 'x_order', mine: ['a', 'b'], theirs: ['a', 'b'], says: 'nothing' },
  { what: 'an x_ group with its keys in another order', field: 'x_card', mine: { a: 1, b: 2 }, theirs: { b: 2, a: 1 }, says: 'nothing' },
  { what: 'a differing x_ text', field: 'x_mood', mine: 'grim', theirs: 'glad', says: 'left', text: true },
  // never changed
  { what: 'the name', field: 'name', mine: 'Anselm Rook', theirs: 'Anselm the Elder', says: 'left', text: true },
  { what: 'the name in other capitals', field: 'name', mine: 'Anselm Rook', theirs: 'anselm  rook', says: 'nothing' },
  { what: 'the id', field: 'id', theirs: id(77), says: 'nothing' },
  { what: 'the type', field: 'type', theirs: 'location', says: 'nothing' },
  // marks that say what an element is, or who sees it
  { what: 'a hidden mark', field: 'hidden', theirs: true, says: 'left', text: false },
  { what: 'no hidden mark', field: 'hidden', theirs: false, says: 'nothing' },
  { what: 'a proposed mark', field: 'x_review_proposed', theirs: { by: 'm2' }, says: 'left', text: false },
  { what: "a room's mark", field: 'x_room_of', theirs: { room: id(3) }, says: 'left', text: false },
];

describe("add to what's there: one field", () => {
  for (const r of ROWS) {
    it(`${r.what}: ${r.says}`, () => {
      const base = el(1, r.type ?? 'character', 'Anselm Rook');
      const mine = r.field in base && r.mine === undefined ? base : { ...base, ...(r.mine === undefined ? {} : { [r.field]: r.mine }) } as Element;
      const before = structuredClone(mine);
      const got = addTo(mine, { [r.field]: r.theirs });
      const says: Said = got.filled.includes(r.field) ? 'filled'
        : got.joined.some(j => j.field === r.field) ? 'joined'
        : got.left.some(l => l.field === r.field) ? 'left' : 'nothing';
      expect(says).toBe(r.says);
      expect(got.patch).toEqual(r.after === undefined ? {} : { [r.field]: r.after });
      if (r.says === 'left') expect(got.left).toEqual([{ field: r.field, text: r.text }]);
      expect(mine).toEqual(before); // measured, never written
    });
  }
});

describe("add to what's there: fields that go with another one", () => {
  const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: text ? [{ type: 'text', text }] : [] }] });

  it("the editor's copy of a story comes with that story, and never beside a story of mine", () => {
    const theirs = { story: 'Theirs.', atlas_richtext_json: doc('Theirs.') };
    expect(addTo(el(1, 'narrative', 'N'), theirs).patch).toEqual(theirs);
    // An emptied scene keeps a blank copy: that is no text, and theirs replaces both halves.
    expect(addTo(el(1, 'narrative', 'N', { story: '', atlas_richtext_json: doc('') }), theirs).patch).toEqual(theirs);
    const kept = addTo(el(1, 'narrative', 'N', { story: 'Mine.' }), theirs);
    expect(kept.patch).toEqual({});
    expect(kept.left).toEqual([{ field: 'story', text: true }]);
  });

  it('a story whose plain half was dropped is still a story of mine', () => {
    const got = addTo(el(1, 'narrative', 'N', { atlas_richtext_json: doc('Mine.') }), { story: 'Theirs.' });
    expect(got.patch).toEqual({});
    expect(got.left).toEqual([{ field: 'story', text: true }]);
  });

  it('the type a pin names goes with the element it names', () => {
    const theirs = { element_id: id(5), element_type: 'location' };
    expect(addTo(el(1, 'pin', '', { element_type: 'character' }), theirs).patch).toEqual(theirs);
    const kept = addTo(el(1, 'pin', '', { element_id: id(6), element_type: 'character' }), theirs);
    expect(kept.patch).toEqual({});
    expect(kept.left).toEqual([{ field: 'element_id', text: false }]);
  });

  it('an element the world only knows of takes nothing, and what stays out is named', () => {
    const got = addTo(el(1, 'character', 'Anselm Rook', { known_of: true }), { motivations: 'x', friends: [id(5)] });
    expect(got.patch).toEqual({});
    expect(got.left.map(l => l.field)).toEqual(['motivations', 'friends']);
  });
});

describe("add to what's there: the world's own block", () => {
  it('fills what is empty, never the name, and names a difference', () => {
    const got = addToWorld({ name: 'Mine', description: 'As I wrote it.' }, { name: 'Theirs', description: 'Another.', image_url: 'https://x.test/a.png' });
    expect(got.patch).toEqual({ image_url: 'https://x.test/a.png' });
    expect(got.filled).toEqual(['image_url']);
    expect(got.left).toEqual([{ field: 'description', text: true }]);
  });

  it('a calendar comes in whole, and never beside one of mine', () => {
    const theirs = { time_format_names: ['Day', 'Week'], time_format_equivalents: [7], time_current: 0 };
    expect(addToWorld({}, theirs).patch).toEqual(theirs);
    const kept = addToWorld({ time_basic_unit: 'Hour' }, theirs);
    expect(kept.patch).toEqual({});
    expect(kept.left).toEqual([{ field: 'calendar', text: false }]);
  });
});

describe("add to what's there: the plan", () => {
  const one = [
    el(1, 'character', 'Anselm Rook', { background: 'Miller at Oste.', friends: [id(2)] }),
    el(2, 'character', 'Bette Lund'),
  ];
  const two = () => parsePayload({ Character: [
    { name: 'Anselm Rook', motivations: 'Wants the mill back.', friends: ['Cass Hale'] },
    { name: 'Cass Hale', friends: ['Bette Lund'] },
  ] });
  let n = 0;
  const genId = () => id(100 + n++);

  it('the second batch: Cass comes in, Anselm takes his wish and keeps Bette', () => {
    n = 0;
    const plan = reconcile(two(), one, { onConflict: 'add', genId });
    expect(plan.report).toMatchObject({ created: 1, added: 1, unchanged: 0, skipped: 0, updated: 0, left: [] });
    expect(plan.updates).toEqual([]);
    expect(addTo(one[0], plan.adds[0].incoming).patch).toEqual({ motivations: 'Wants the mill back.', friends: [id(2), id(100)] });
  });

  it('Keep mine says how many new things the skipped records carry', () => {
    n = 0;
    const plan = reconcile(two(), one, { onConflict: 'skip', genId });
    expect(plan.report).toMatchObject({ created: 1, skipped: 1, skippedNew: 2, added: 0 });
    expect(plan.adds).toEqual([]);
    expect(newThings([...plan.outcomes.values()][0].added!)).toBe(2);
  });

  it('a difference is named, and an element nothing comes in for is not in the plan', () => {
    const plan = reconcile(parsePayload({ Character: [
      { name: 'Anselm Rook', background: 'Baker at Oste.' }, { name: 'bette lund' },
    ] }), one, { onConflict: 'add', genId });
    expect(plan.adds).toEqual([]);
    expect(plan.report).toMatchObject({ added: 0, unchanged: 2 });
    expect(plan.report.left).toEqual([{ type: 'character', id: id(1), name: 'Anselm Rook', field: 'background', text: true }]);
  });

  it('two records of one import for one held element are counted once, the second against both', () => {
    const plan = reconcile(parsePayload({ Character: [
      { id: id(1), name: 'Anselm Rook', friends: [id(7)] }, { id: id(1), name: 'Anselm Rook', friends: [id(7), id(8)] },
    ] }), [...one, el(7, 'character', 'Dirk'), el(8, 'character', 'Ebba')], { onConflict: 'add', genId });
    expect(plan.report.added).toBe(1);
    expect(plan.adds).toHaveLength(2);
    expect([...plan.outcomes.values()].map(o => o.added!.joined[0].ids)).toEqual([[id(7)], [id(8)]]);
  });

  it('a link to a held element in capitals is not a second link', () => {
    const lettered = 'abcdef00-0000-4000-8000-000000000001';
    const mine = [el(1, 'character', 'Anselm Rook', { friends: [lettered] }), { ...el(2, 'character', 'Bette Lund'), id: lettered } as Element];
    const plan = reconcile(parsePayload({ Character: [{ name: 'Anselm Rook', friends: [lettered.toUpperCase()] }] }), mine, { onConflict: 'add', genId });
    expect(plan.report.unchanged).toBe(1);
    // And a new link to it is written as the world spells it.
    const fresh = reconcile(parsePayload({ Character: [{ name: 'Anselm Rook', friends: [lettered.toUpperCase()] }] }),
      [el(1, 'character', 'Anselm Rook'), mine[1]], { onConflict: 'add', genId });
    expect(fresh.adds[0].incoming.friends).toEqual([lettered]);
  });

  it("the world's block is measured only for an add, against the world as it stands", () => {
    const parsed = () => parsePayload({ World: { name: 'Second', description: 'A mill town.' }, Character: [{ name: 'Bette Lund' }] });
    expect(reconcile(parsed(), one, { onConflict: 'add', existingWorld: { name: 'Oste' }, genId }).report.worldFilled).toEqual(['description']);
    const kept = reconcile(parsed(), one, { onConflict: 'add', existingWorld: { name: 'Oste', description: 'Mine.' }, genId }).report;
    expect(kept.worldFilled).toEqual([]);
    expect(kept.left).toEqual([{ type: 'world', id: '', name: 'Oste', field: 'description', text: true }]);
    expect(reconcile(parsed(), one, { onConflict: 'overwrite', existingWorld: { name: 'Oste' }, genId }).report.worldFilled).toEqual([]);
  });
});
