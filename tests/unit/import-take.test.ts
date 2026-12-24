/**
 * "Take the new one": of what stays as yours, what a person ticked is taken instead. The plan says what may
 * be ticked and why the rest may not, and a tick takes one field of one element, or the whole of what is
 * said as one (a start and its end), and nothing else. Without a tick the plan is what it was.
 */
import { describe, expect, it } from 'vitest';
import { parsePayload } from '../../src/import/parse';
import { reconcile } from '../../src/import/reconcile';
import type { ImportPlan, ReconcileOptions } from '../../src/import/types';
import type { Element, ElementType, WorldMeta } from '../../src/core/types';

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const el = (n: number, type: ElementType, name: string, rest: Record<string, unknown> = {}): Element =>
  ({ id: id(n), type, name, ...rest }) as unknown as Element;

type Ticks = NonNullable<ReconcileOptions['ticks']>;
/** Ticks for the lines named "Name: field", or for all that may be ticked. */
function ticksFor(plan: ImportPlan, which: 'all' | string[]): Ticks {
  return new Map(plan.differs
    .filter(d => !d.why && (which === 'all' || which.includes(`${d.name}: ${d.fields[0].field}`)))
    .map(d => [d.key, { from: d.from, mine: d.fields.map(f => f.mine) }]));
}
/** The import planned with no tick, then with these. */
function plan(held: Element[], paste: unknown, which: 'all' | string[] = [], opts: ReconcileOptions = {}) {
  const parsed = parsePayload(paste);
  const run = (ticks?: Ticks) => reconcile(parsed, held, { onConflict: 'add', ...opts, ticks });
  const bare = run();
  return { bare, ticked: run(ticksFor(bare, which)), run };
}
const lines = (p: ImportPlan) => p.differs.map(d => `${d.name}: ${d.fields.map(f => f.field).join('+')}${d.why ? ` (${d.why})` : ''}`);
const names = (xs: ReadonlyArray<{ name: string; field: string }>) => xs.map(x => `${x.name}: ${x.field}`);

const HELD = [
  el(1, 'character', 'Imke', { description: 'She does not know who mends the nets.', motivations: 'Wants to know.' }),
  el(2, 'object', 'The loom', { description: 'It runs all night.' }),
  el(3, 'location', 'Tarn', { description: 'A quiet village.' }),
];
const EVENING = {
  Character: [{ name: 'Imke', description: 'She knows who mends the nets.', motivations: 'Wants him to stay.', reputation: 'Stubborn.' }],
  Object: [{ name: 'The loom', description: 'It stands still.' }],
  Location: [{ name: 'Tarn', description: 'A quiet village.' }],
  Event: [{ name: 'Imke meets the mender', characters: ['Imke'] }],
};

describe('what was ticked is taken', () => {
  it('both texts stand in the plan, and with no tick nothing of it is taken', () => {
    const { bare } = plan(HELD, EVENING);
    expect(lines(bare)).toEqual(['Imke: description', 'Imke: motivations', 'The loom: description']);
    expect(bare.differs[0].fields).toEqual([{ field: 'description', text: true, mine: 'She does not know who mends the nets.', theirs: 'She knows who mends the nets.' }]);
    expect(bare.report).toMatchObject({ created: 1, added: 1, unchanged: 2, taken: [] });
    expect(names(bare.report.left)).toEqual(['Imke: description', 'Imke: motivations', 'The loom: description']);
    expect(bare.takes).toEqual([]);
  });

  it('a tick takes that field of that element, and nothing else', () => {
    const { bare, ticked } = plan(HELD, EVENING, ['The loom: description']);
    expect(names(ticked.report.taken)).toEqual(['The loom: description']);
    expect(names(ticked.report.left)).toEqual(['Imke: description', 'Imke: motivations']);
    // Something came in for the loom now.
    expect(ticked.report).toMatchObject({ created: 1, added: 2, unchanged: 1 });
    expect(ticked.adds).toEqual(bare.adds);
    expect(ticked.takes.map(t => [t.id, t.sets.flatMap(s => s.fields.map(f => [f.field, f.theirs]))])).toEqual([[id(2), [['description', 'It stands still.']]]]);
  });

  it('all, and all but one', () => {
    const all = plan(HELD, EVENING, 'all').ticked;
    expect(all.report).toMatchObject({ added: 2, unchanged: 1, left: [] });
    expect(all.report.taken).toHaveLength(3);
    const but = plan(HELD, EVENING, ['Imke: description', 'The loom: description']).ticked;
    expect(names(but.report.left)).toEqual(['Imke: motivations']);
    expect(but.report.taken).toHaveLength(2);
  });

  it('Keep mine and Overwrite have nothing to tick', () => {
    for (const onConflict of ['skip', 'overwrite'] as const) {
      const p = plan(HELD, EVENING, 'all', { onConflict }).bare;
      expect(p.differs).toEqual([]);
      expect(p.takes).toEqual([]);
    }
  });

  it('a tick is for the text that was seen: it holds while the plan is made anew, and falls when that text is another', () => {
    const held = [...HELD, el(4, 'character', 'Joss', { birthplace: id(3) })];
    const paste = { ...EVENING, Character: [...EVENING.Character, { name: 'Joss', birthplace: 'Newton' }], Location: [{ name: 'Newton' }] };
    const parsed = parsePayload(paste);
    const run = (els: Element[], ticks?: Ticks) => reconcile(parsed, els, { onConflict: 'add', ticks });
    const ticks = ticksFor(run(held), 'all');
    // Newton is new and gets another id each time the plan is made.
    const again = run([...held], ticks);
    expect(names(again.report.taken)).toContain('Joss: birthplace');
    expect(again.takes.find(t => t.name === 'Joss')!.sets[0].fields[0].theirs).toBe(again.creates.find(c => c.data.name === 'Newton')!.data.id);
    const edited = run(held.map(e => (e.name === 'The loom' ? { ...e, description: 'It runs at night only.' } as Element : e)), ticks);
    expect(names(edited.report.left)).toEqual(['The loom: description']);
    expect(edited.differs.find(d => d.name === 'The loom')!.ticked).toBe(false);
  });
});

describe('what may not be ticked says why', () => {
  const cases: Array<[string, Element[], unknown, string[], ReconcileOptions?]> = [
    ['a name', [el(1, 'character', 'Imke')], { Character: [{ id: id(1), name: 'Imke Holt' }] }, ['Imke: name (name)'], { sameWorld: true }],
    ['a mark of another tool', [el(1, 'character', 'Imke', { x_identity_key: 'a' })], { Character: [{ name: 'Imke', x_identity_key: 'b' }] }, ['Imke: x_identity_key (mark)']],
    ['who sees it', [el(1, 'character', 'Imke', { hidden: { from: 'a' } })], { Character: [{ name: 'Imke', hidden: true }] }, ['Imke: hidden (mark)']],
    ['somebody the world only knows of', [el(1, 'character', 'Imke', { known_of: true, description: 'a' })], { Character: [{ name: 'Imke', description: 'b' }] }, ['Imke: description (known)']],
    ['a value of the wrong kind', [el(1, 'character', 'Imke', { description: 'a' })], { Character: [{ name: 'Imke', description: { a: 1 }, background: ['x'] }] }, ['Imke: description (kind)', 'Imke: background (kind)']],
    ['a record marked hidden', [el(1, 'character', 'Imke', { description: 'a' })], { Character: [{ name: 'Imke', description: 'The traitor.', hidden: true }] }, ['Imke: description (hidden)', 'Imke: hidden (mark)']],
    ['a record marked proposed', [el(1, 'character', 'Imke', { description: 'a' })], { Character: [{ name: 'Imke', description: 'b', x_review_proposed: { by: 'm', at: '2026-12-01' } }] }, ['Imke: description (proposed)', 'Imke: x_review_proposed (mark)']],
    ['half of a pair whose other half was no date', [el(1, 'event', 'The flood', { start_date: 10, end_date: 12 })], { Event: [{ name: 'The flood', start_date: 'spring', end_date: 14 }] }, ['The flood: end_date (part)']],
    ['a parent that leads back', [el(1, 'location', 'Tarn'), el(2, 'location', 'Mill', { parent_location: id(1) })], { Location: [{ name: 'Tarn', parent_location: 'Mill' }] }, ['Tarn: parent_location (loop)']],
    ['a field another record of the import fills', [el(1, 'character', 'Imke')], { Character: [{ name: 'Imke', description: 'Tall.' }, { name: 'Imke', description: 'Short.' }] }, ['Imke: description (other)']],
    ['a view-only world', HELD, EVENING, ['Imke: description (view)', 'Imke: motivations (view)', 'The loom: description (view)'], { viewOnly: true }],
  ];
  for (const [what, held, paste, says, opts] of cases) {
    it(what, () => {
      const { bare, run } = plan(held, paste, [], opts);
      expect(lines(bare)).toEqual(says);
      // Forced all the same: nothing is taken.
      const forced = run(new Map(bare.differs.map(d => [d.key, { from: d.from, mine: d.fields.map(f => f.mine) }])));
      expect(forced.report.taken).toEqual([]);
      expect(forced.takes).toEqual([]);
      expect(forced.report.left).toEqual(bare.report.left);
    });
  }

  it("what others made is no line at all in a shared world, by one who may not change it", () => {
    const { ticked } = plan(HELD, EVENING, 'all', { mayChange: held => held.name !== 'Imke' });
    expect(lines(ticked)).toEqual(['The loom: description']);
    expect(names(ticked.report.taken)).toEqual(['The loom: description']);
  });

  it('an open record beside a hidden one: the open text is the one offered', () => {
    const { bare } = plan(HELD, { Character: [{ name: 'Imke', description: 'The traitor.', hidden: true }, { name: 'Imke', description: 'She knows.' }] });
    expect(bare.differs.map(d => [d.why, d.fields[0].theirs])).toEqual([[undefined, 'She knows.'], ['mark', true]]);
  });
});

describe('fields that are one statement are one line, taken whole', () => {
  it('a start and its end; a kind and its finer word, one of them empty here', () => {
    const held = [el(1, 'event', 'The flood', { start_date: 10, end_date: 12 }), el(2, 'character', 'Imke', { supertype: 'Weaver' })];
    const { bare, ticked } = plan(held, { Event: [{ name: 'The flood', start_date: 20, end_date: 22 }], Character: [{ name: 'Imke', supertype: 'Miller', subtype: 'Fuller' }] }, ['The flood: start_date', 'Imke: supertype']);
    expect(lines(bare)).toEqual(['The flood: start_date+end_date', 'Imke: supertype+subtype']);
    expect(bare.report.left).toHaveLength(4);
    expect(ticked.report).toMatchObject({ left: [], added: 2, unchanged: 0 });
    expect(ticked.report.taken).toHaveLength(4);
  });

  it('two records that each say a part of it: one of them is offered, never half of each', () => {
    const { bare, ticked } = plan([el(1, 'event', 'The flood', { start_date: 10, end_date: 12 })], { Event: [{ name: 'The flood', start_date: 20 }, { name: 'The flood', end_date: 5 }] }, 'all');
    expect(lines(bare)).toEqual(['The flood: start_date', 'The flood: end_date (other)']);
    expect(names(ticked.report.taken)).toEqual(['The flood: start_date']);
    expect(names(ticked.report.left)).toEqual(['The flood: end_date']);
  });
});

describe('two records that say two things of one field', () => {
  it('the first is offered, and the line says there is another', () => {
    const paste = { Character: [{ name: 'Imke', description: 'She knows.' }, { name: 'Imke', description: 'She has left.' }] };
    const { bare, ticked } = plan(HELD, paste, 'all');
    expect(bare.differs).toMatchObject([{ others: true, fields: [{ theirs: 'She knows.' }] }]);
    expect(ticked.report).toMatchObject({ added: 1, left: [] });
    expect(ticked.report.taken).toHaveLength(1);
  });
});

describe('parents', () => {
  // Mill stands in Tarn, Tarn in Vale; the import turns the two round.
  const held = [el(1, 'location', 'Vale'), el(2, 'location', 'Tarn', { parent_location: id(1) }), el(3, 'location', 'Mill', { parent_location: id(2) })];
  const paste = { Location: [{ name: 'Tarn', parent_location: 'Mill' }, { name: 'Mill', parent_location: 'Vale' }] };

  it('one alone would lead back to itself, so it stays; with the other it does not', () => {
    const one = plan(held, paste, ['Tarn: parent_location']).ticked;
    expect(one.report.taken).toEqual([]);
    expect(one.differs[0]).toMatchObject({ ticked: true, taken: false });
    const both = plan(held, paste, 'all').ticked;
    expect(names(both.report.taken)).toEqual(['Tarn: parent_location', 'Mill: parent_location']);
  });
});

describe("the world's own block", () => {
  const world = { name: 'Vale', description: 'A valley.', length_unit: 'm', time_basic_unit: 'Day' } as Partial<WorldMeta>;
  const paste = { World: { name: 'Vale', description: 'A valley under water.', length_unit: 'ft', time_basic_unit: 'Year' }, Character: [{ name: 'Imke' }] };

  it('its description and its units may be ticked, a calendar never', () => {
    const { bare, ticked } = plan(HELD, paste, 'all', { existingWorld: world });
    expect(lines(bare)).toEqual(['Vale: description', 'Vale: length_unit', 'Vale: calendar (calendar)']);
    expect(names(ticked.report.taken)).toEqual(['Vale: description', 'Vale: length_unit']);
    expect(names(ticked.report.left)).toEqual(['Vale: calendar']);
    expect(ticked.report).toMatchObject({ added: 0, unchanged: 1 });
  });

  it('nor anything of it by one who is not its owner', () => {
    expect(plan(HELD, paste, [], { existingWorld: world, mayChangeWorld: false }).bare.differs).toEqual([]);
  });
});
