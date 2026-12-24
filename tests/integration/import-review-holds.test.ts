/**
 * What the review says before the press is what stands on disk after it. The Data room mounted over the
 * real folder store (a directory in memory), a paste loaded, the press, and then the review's counts and
 * lines and the result line held against the files: for an import that touches everything, and for some
 * made by chance, each from its own seed, all with a World block. Several hundred more of those go the
 * same road without the page drawn, which is most of what it costs. The plan and the write decide by the
 * same functions but each for itself, so a test of either alone cannot see them part. Two thousand more
 * with ticks made by chance: what was ticked is what is on disk, and nothing else of theirs is.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeDirHandle } from '../fixtures/fake-fs';
import { FsFolderStore } from '../../src/store/folder-store-fs';
import { mountImportRoom } from '../../src/middle/import-room';
import { countsHtml, fieldInLine, mergedWords } from '../../src/middle/import-review';
import { plainLines } from '../../src/middle/import-pairs';
import { tickFor } from '../../src/import/take-new';
import { togetherOf } from '../../src/import/add-to';
import { newThings } from '../../src/import/add-to';
import { parsePayload } from '../../src/import/parse';
import { reconcile } from '../../src/import/reconcile';
import { importIntoActiveWorld } from '../../src/setup/atlas-root-flow';
import { mayChange, mayChangeWorld } from '../../src/core/may-change';
import { getState, patchSlice } from '../../src/core/state';
import { setActiveStore } from '../../src/core/active-store';
import { ToastManager } from '../../src/ui/toast-manager';
import { relationFieldsFor, scalarKindsFor } from '../../src/editor/field-schema';
import type { ElementType, WorldRegistryEntry } from '../../src/core/types';

type Body = Record<string, any>;
type Choice = 'add' | 'skip' | 'overwrite';

const id = (n: number): string => `abcdef00-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NOWHERE = '11111111-1111-4111-8111-111111111111';
const isId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v);
const empty = (v: unknown): boolean => v === undefined || v === null || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && v.length === 0);
const listed = (v: unknown): unknown[] => (Array.isArray(v) ? v : empty(v) ? [] : [v]);
const CALENDAR = ['time_format_names', 'time_format_equivalents', 'time_basic_unit', 'time_current'];

let ticks = 0;
const clock = (): string => new Date(Date.UTC(2026, 1, 1, 0, 0, ticks++)).toISOString();

interface World { held: Body[]; meta?: Body; entry?: Body }
/** What a person is told: the counts, the lines, how many new things the names say, and the result line. */
interface Told { stats: string[]; said: string[]; left: string[]; addedSaid: number; choice: Choice; result: string; refused: boolean; taken: Array<{ id: string; field: string; theirs?: unknown }> }
/** Which of the lines that may be ticked are. */
type Ticker = (n: number) => boolean[];

const textsIn = (box: ParentNode, sel: string): string[] => [...box.querySelectorAll<HTMLElement>(sel)].map(e => e.textContent!.replace(/\s+/g, ' ').trim());
const statsIn = (box: ParentNode): string[] => textsIn(box, '.atlas-import-stat').map(s => s.replace(/ ?expand_(more|less)$/, ''));

/** The room, by its presses. */
async function byRoom(paste: unknown, wanted: Choice, ticker?: Ticker): Promise<Told> {
  const toasts = new ToastManager();
  const told: string[] = [];
  let tell: () => void = () => {};
  const pressed = new Promise<void>(done => { tell = done; });
  let refused = false;
  toasts.success = ((m: string) => { told.push(m); tell(); }) as never;
  toasts.info = ((m: string) => { told.push(m); }) as never;
  toasts.show = toasts.error = ((m: string) => { told.push(m); refused = true; tell(); }) as never;
  const room = document.createElement('div');
  document.body.appendChild(room);
  const unmount = mountImportRoom(room, toasts);
  const click = (sel: string): void => room.querySelector<HTMLElement>(sel)?.click();
  const choose = (value: string): void => {
    const i = room.querySelector<HTMLInputElement>(`input[value="${value}"]`);
    if (i && !i.checked) { i.checked = true; i.dispatchEvent(new Event('change', { bubbles: true })); }
  };
  room.querySelector<HTMLTextAreaElement>('[data-role="paste"]')!.value = JSON.stringify(paste);
  click('[data-action="load"]');
  choose('merge');
  // With nothing here that the paste names there is no choice to make, and it stays the first one.
  const choice: Choice = room.querySelector('[data-role="conflict"]') ? wanted : 'add';
  choose(choice);
  const taken: Told['taken'] = [];
  if (ticker && room.querySelector('[data-action="left"]')) {
    click('[data-action="left"]');
    const boxes = room.querySelectorAll('[data-take]').length;
    ticker(boxes).forEach((on, i) => { if (on) room.querySelectorAll<HTMLInputElement>('[data-take]')[i].click(); });
    for (const li of room.querySelectorAll<HTMLElement>('[data-pair].is-taken')) {
      const [type, id, field] = li.dataset.pair!.split('|');
      // One block may hold several fields: its head names them.
      const named = li.querySelector('.atlas-import-pair-head')!.textContent!.split(': ').pop()!.split(/, | and /);
      for (const f of (type !== 'world' && togetherOf(type as ElementType, field)) || [field]) if (f === field || named.includes(fieldInLine(f))) taken.push({ id, field: f });
    }
    click('[data-action="left"]');
  }
  const stats = statsIn(room);
  click('[data-action="said-rest"]');
  const said = textsIn(room, '[data-role="said"] li');
  click('[data-action="left"]');
  const left = textsIn(room, '#imp-left li');
  let addedSaid = 0;
  for (const type of [...room.querySelectorAll<HTMLElement>('[data-open-type]')].map(e => e.dataset.openType!)) {
    click(`[data-open-type="${type}"]`);
    for (const s of textsIn(room, '.atlas-import-name-says')) addedSaid += Number(/^(\d+) added/.exec(s)?.[1] ?? 0);
  }
  click('[data-action="import"]');
  await pressed;
  await new Promise(done => setTimeout(done, 0));
  unmount();
  room.remove();
  return { stats, said, left, addedSaid, choice, result: (told[0] ?? '').split(' · ').pop()!, refused, taken };
}

/** The same plan, words and write, with nothing drawn. */
async function byHand(paste: unknown, choice: Choice, ticker?: Ticker): Promise<Told> {
  const entry = getState().registry.worlds[0] as WorldRegistryEntry;
  const parsed = parsePayload(paste);
  const planned = (ticks?: Map<string, ReturnType<typeof tickFor>>) => reconcile(parsed, getState().data.elements, {
    onConflict: choice, existingWorld: getState().active!.meta ?? undefined, mayChange: held => mayChange(entry, held), mayChangeWorld: mayChangeWorld(entry), ticks,
  });
  let plan = planned();
  if (ticker) {
    const free = plan.differs.filter(d => !d.why);
    const on = ticker(free.length);
    if (on.includes(true)) plan = planned(new Map(free.filter((_, i) => on[i]).map(d => [d.key, tickFor(d)])));
  }
  // A count a line, read without a page: drawing two thousand of them is most of what this costs.
  const stats = countsHtml(plan.report, { left: false, dropped: false, created: false }).split('\n').filter(l => l.includes('atlas-import-stat'))
    .map(l => l.replace(/<[^>]*>/g, '').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim().replace(/ ?expand_(more|less)$/, ''));
  let addedSaid = 0;
  for (const o of plan.outcomes.values()) if (o.action === 'add') addedSaid += newThings(o.added!);
  const applied = await importIntoActiveWorld(plan);
  return { stats, said: [], left: plainLines(plan.differs.filter(d => !d.taken)), addedSaid, choice, result: mergedWords(plan.report, applied), refused: applied.failures.length > 0, taken: plan.differs.filter(d => d.taken).flatMap(d => d.fields.map(f => ({ id: d.id, field: f.field, theirs: f.theirs }))) };
}

/** The paste loaded and pressed; every place where the review, the result line and the disk disagree. */
async function press(world: World, paste: unknown, wanted: Choice, road = byRoom, ticker?: Ticker): Promise<Told & { wrong: string[]; disk: Map<string, Body>; meta: Body }> {
  const root = new FakeDirHandle('w');
  root.put('world.json', JSON.stringify({ id: 'w', name: 'Oste', ...world.meta }));
  world.held.forEach((h, k) => root.put(`elements/${h.type}/e${k}.json`, JSON.stringify(h)));
  const store = new FsFolderStore({ clock, tabId: 'test', disableHeartbeat: true, forceTakeLock: true });
  await store.open(root as never);
  setActiveStore(store);
  patchSlice('registry', { ...getState().registry, worlds: [{ id: 'w', name: 'Oste', ...world.entry }] } as never);
  patchSlice('active', { worldId: 'w', meta: await store.readWorldMeta(), opened: true } as never);
  const heldNow = await store.listElements();
  patchSlice('data', { elements: heldNow, loading: false } as never);
  const before = new Map(heldNow.map(e => [e.id, JSON.parse(JSON.stringify(e)) as Body]));
  const metaBefore = (await store.readWorldMeta()) as unknown as Body;

  const told = await road(paste, wanted, ticker);
  const { stats, left, addedSaid, choice, result, refused } = told;
  const disk = new Map((await store.listElements()).map(e => [e.id, e as unknown as Body]));
  const meta = (await store.readWorldMeta()) as unknown as Body;
  setActiveStore(null);
  await store.close();

  const wrong: string[] = [];
  const same = (what: string, ...values: unknown[]): void => { if (new Set(values.map(v => JSON.stringify(v))).size > 1) wrong.push(`${what}: ${values.map(v => JSON.stringify(v)).join(' / ')}`); };
  if (!refused) {
    const parts = result.split(', ');
    const inReview = (word: string): number => Number(stats.map(s => new RegExp(`^(\\d+) ${word}\\b`).exec(s)?.[1]).find(Boolean) ?? 0);
    const inResult = (word: string): number => Number(parts.map(s => new RegExp(`^(\\d+) ${word}\\b`).exec(s)?.[1]).find(Boolean) ?? 0);
    const changed = [...before.keys()].filter(k => JSON.stringify(before.get(k)) !== JSON.stringify(disk.get(k)));
    same('created: review, result, disk', inReview('create'), inResult('created'), disk.size - before.size);
    same('unchanged: review, result', inReview('unchanged'), inResult('unchanged'));
    same('skipped: review, result', inReview('skip'), inResult('skipped'));
    same('updated: review, result', inReview('update'), inResult('updated'));
    same('left: review, result', inReview('(?:text|value)s?'), inResult('(?:text|value)s?'));
    same('taken: review, result', inReview('new (?:text|value)s? taken'), inResult('new (?:text|value)s? taken'));
    if (choice !== 'overwrite') same('added to: review, result, disk', inReview('added to'), inResult('added to'), changed.length);
    // The world's own block.
    const block = (lines: string[]): string => lines.find(s => s.startsWith("the world's ")) ?? '';
    same('the world: review, result', block(stats), /the world's .* filled in/.exec(result)?.[0] ?? '');
    let takenOnDisk = 0;
    const moved = (fields: string[]): boolean => fields.some(f => JSON.stringify(metaBefore[f]) !== JSON.stringify(meta[f]));
    for (const [word, fields] of [['description', ['description']], ['image', ['image_url']], ['length unit', ['length_unit']], ['calendar', CALENDAR]] as const) {
      const isTaken = told.taken.some(t => t.id === '' && t.field === fields[0]);
      if (isTaken) takenOnDisk++;
      same(`the world's ${word}: review, disk`, block(stats).includes(word) || isTaken, moved([...fields]));
    }
    if (moved(CALENDAR) && left.some(l => l.includes('calendar'))) wrong.push('the calendar was left as yours, and written');
    let addedOnDisk = 0;
    for (const k of changed) {
      const was = before.get(k)!;
      const now = disk.get(k)!;
      const rels = new Map(relationFieldsFor(was.type).map(r => [r.diskField, r]));
      for (const f of new Set([...Object.keys(was), ...Object.keys(now)])) {
        if (f === 'local_updated_at' || JSON.stringify(was[f]) === JSON.stringify(now[f])) continue;
        const news = listed(now[f]).filter(v => !listed(was[f]).includes(v));
        if (rels.has(f)) for (const v of news) {
          if (isId(v) && !disk.has(v)) wrong.push(`${was.name}.${f} names nothing: ${v}`);
          else if (isId(v) && rels.get(f)!.target && disk.get(v)!.type !== rels.get(f)!.target) wrong.push(`${was.name}.${f} names a ${disk.get(v)!.type}: ${v}`);
        }
        if (choice === 'overwrite') continue;
        const ticked = told.taken.find(t => t.id === k && t.field === f);
        if (ticked) {
          takenOnDisk++;
          if ('theirs' in ticked && JSON.stringify(ticked.theirs) !== JSON.stringify(now[f])) wrong.push(`${was.name}.${f} was ticked for ${JSON.stringify(ticked.theirs)} and is ${JSON.stringify(now[f])}`);
          continue;
        }
        if (Array.isArray(was[f]) ? !was[f].every((v: unknown) => listed(now[f]).includes(v)) : !empty(was[f])) wrong.push(`${was.name}.${f} was ${JSON.stringify(was[f])} and is ${JSON.stringify(now[f])}`);
        if (f !== 'element_type') addedOnDisk += rels.get(f)?.kind === 'multi' ? news.length : 1;
      }
    }
    same('taken: review, disk', inReview('new (?:text|value)s? taken'), takenOnDisk);
    // What others made is theirs, and no parent leads back to where it began.
    if (world.entry?.api) for (const k of changed) if (before.get(k)!.created_by === null) wrong.push(`${before.get(k)!.name} was made by others, and written`);
    for (const { id: k, field } of told.taken) {
      if (field !== 'parent_location' && field !== 'superior_title') continue;
      const seen = new Set<string>();
      for (let at = disk.get(k)![field] as string | undefined; at && !seen.has(at); at = disk.get(at)?.[field]) { if (at === k) wrong.push(`${k} stands inside itself`); seen.add(at); }
    }
    if (choice === 'add') same('new things: said by the names, on disk', addedSaid, addedOnDisk);
  }
  for (const k of before.keys()) if (!disk.has(k)) wrong.push(`${before.get(k)!.name} is gone`);
  return { ...told, wrong, disk, meta };
}

// The folder in memory throws for every file it does not hold, and the trace of each costs more than the import.
const traces = Error.stackTraceLimit;
beforeEach(() => { window.location.hash = '#/import'; Error.stackTraceLimit = 0; });
afterEach(() => { document.body.innerHTML = ''; window.location.hash = ''; Error.stackTraceLimit = traces; });

describe('the review, the result line and the folder say the same', () => {
  const el = (n: number, type: ElementType, name: string, rest: Body = {}): Body => ({ id: id(n), type, name, created_by: 'm2', ...rest });
  const HELD = [
    el(1, 'character', 'Anselm Rook', { background: 'Miller', friends: [id(2)], supertype: 'Miller' }),
    el(2, 'character', 'Bette  Lund', { created_by: null }),
    el(3, 'character', 'Rook', { background: 'father' }), el(4, 'character', 'Rook', { background: 'son' }),
    { ...el(9, 'character', 'Cass'), id: id(9).toUpperCase() },
    el(5, 'character', 'Dirk', { x_review_proposed: { by: id(77), at: '2026-12-01' } }), el(6, 'character', 'Dirk'),
    el(10, 'location', 'Oste'), el(11, 'location', 'Valley', { parent_location: id(10) }),
    el(20, 'map', 'North', { width: 1000, image_url: 'https://a.test/n.png' }), el(21, 'map', 'South'),
    el(22, 'pin', 'Mill', { map_id: id(20), x: 5 }), el(23, 'zone', 'Moor'),
    el(24, 'marker', 'corner', { zone_id: id(23), x: 1, y: 1, order: 0 }),
    el(30, 'event', 'War', { start_date: 1200 }), el(31, 'narrative', 'Chapter 1', { story: 'Mine.' }),
    el(32, 'relation', 'Feud', { actor: id(1) }),
  ];
  const PASTE = {
    World: { name: 'oste', description: 'A mill town.', time_basic_unit: 'Day', length_unit: 'm', image_url: 'https://a.test/w.png' },
    Character: [
      { name: 'anselm  rook', motivations: 'The mill', friends: ['Bette Lund', 'Cass', 'Rook', NOWHERE, 'Nobody'], birthplace: 'Oste', subtype: 'Knight', supertype: 'Noble' },
      { name: 'Anselm Rook', background: 'Baker', physicality: 'Tall', friends: [id(9)] },
      { name: 'ANSELM ROOK', reputation: ['x'], birth_date: 312, x_mood: 'grim', x_identity_key: 'k' },
      { name: 'Anselm Rook', mentality: 'The traitor', hidden: true },
      { id: id(300), name: 'Anselm Rook', background: 'Another man' },
      { name: 'Bette Lund', friends: ['Anselm Rook', 'Rook', id(10)], background: 'Told Cass of the drum' },
      { name: 'Rook', motivations: 'x' }, { id: id(9), name: 'Cass', friends: ['Hanne'] },
      { name: 'Dirk', motivations: 'settled' }, { name: 'Hanne', friends: ['Anselm Rook', 'Dirk', 'Rook'], background: 'Knows Cass' }, { name: '' },
    ],
    Location: [{ name: 'Oste', parent_location: 'Valley', description: 'x' }],
    Map: [{ name: 'North', height: 300, width: 400 }, { name: 'South', width: 400, height: 300, image_url: 'https://a.test/s.png' }],
    Pin: [
      { name: 'Mill', map: 'North', x: 5, y: 90, element_type: 'Character', element_id: 'Anselm Rook' },
      { name: 'Mill', map: 'South', x: 80, y: 90 }, { name: 'Gate', map: 'North', x: 1, y: 2, element_type: 'Character', element_id: 'Hanne' },
    ],
    Zone: [{ name: 'Fen' }], Marker: [1, 2, 3].map(k => ({ name: 'corner', zone: 'Fen', x: k * 10, y: k * 10, order: k })),
    Event: [{ name: 'War', start_date: 1100, end_date: 1150, characters: ['Anselm Rook'] }],
    Narrative: [{ name: 'Chapter 1', story: 'Theirs.', protagonist: 'Hanne' }, { name: 'Chapter 2', parent_narrative: 'Chapter 1', characters: ['Rook'] }],
    Relation: [{ name: 'Feud', actor: 'Bette Lund', characters: ['Cass'], background: 'old', intensity: 'high' }],
  };
  const SEAT = { api: { member_role: 'contributor', membership: 'm2' } };

  for (const [who, entry] of [['the owner', undefined], ['a contributor', SEAT]] as const) {
    for (const choice of ['add', 'skip', 'overwrite'] as const) {
      it(`an import that touches everything: ${who}, ${choice}`, async () => {
        const got = await press({ held: HELD, entry }, PASTE, choice);
        expect(got.refused).toBe(false);
        expect(got.wrong).toEqual([]);
        if (choice === 'add' && !entry) {
          expect(got.left.find(l => l.startsWith('Oste: calendar'))).toBe('Oste: calendar (dates here were written without it)');
          expect(got.meta).toMatchObject({ description: 'A mill town.', length_unit: 'm' });
          expect(got.meta.time_basic_unit).toBeUndefined();
        }
      });
    }
  }

  /**
   * A small world and a paste of its people, made by chance from one seed: always the same for the same seed.
   * `near`: the paste speaks of the ones that are here, in the few fields they have, so that both often say something.
   */
  const chance = (() => {
    let seed = 1;
    let near = false;
    const rnd = (): number => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    const pick = <T,>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)];
    const TYPES: ElementType[] = ['character', 'location', 'event', 'map', 'pin', 'marker', 'zone', 'title'];
    const NAMES = ['Anselm', 'Bette Lund', 'Rook', 'Cass'];
    const vary = (n: string): string => pick([n, n, n.toUpperCase(), n.replace(' ', '  '), ` ${n} `]);
    const block = (): Body => Object.fromEntries(Object.entries({
      description: ['A mill town.', 'Another.'], image_url: ['https://a.test/1.png', 'https://a.test/2.png'], length_unit: ['m', 'ft'],
      time_basic_unit: ['Day', 'Year'], time_format_names: [['Day'], ['Day', 'Year']], time_current: [5, 6],
    }).filter(() => rnd() < 0.4).map(([k, v]) => [k, pick<unknown>(v)]));
    /** A few fields of its type: texts, numbers, now and then of a wrong kind; links by name, by id, to nothing. */
    const fill = (e: Body, type: ElementType, imported: boolean, ids: Array<{ id: string; type: ElementType }>): void => {
      const all = [...scalarKindsFor(type)].filter(([f]) => f !== 'name' && f !== 'element_type');
      const kinds = near ? all.filter(([f], at) => at < 3 || f.endsWith('_date')) : all;
      for (let q = 0; q < 1 + rnd() * 4; q++) {
        const [f, kind] = pick(kinds);
        e[f] = imported && rnd() < 0.08 ? pick<unknown>([{ a: 1 }, ['x'], 'word']) : kind === 'text' ? pick(['Miller', 'Baker', ' Miller ', '', 'Told Rook of the drum']) : pick([0, 1, 2]);
      }
      const every = relationFieldsFor(type);
      const rels = near ? every.filter((r, at) => at < 2 || r.schemaField.startsWith('parent_')) : every;
      for (let q = 0; q < rnd() * 4; q++) {
        const r = pick(rels);
        const fit = ids.filter(i => r.target === null || i.type === r.target);
        const one = (): string | undefined => {
          const x = rnd();
          if (!imported || x < 0.4) return fit.length ? pick(fit).id : undefined;
          return x < 0.8 ? vary(pick(NAMES)) : x < 0.87 ? NOWHERE : x < 0.94 && ids.length ? pick(ids).id : 'Nobody';
        };
        if (r.target === null && imported) e.element_type = pick(TYPES);
        const v = r.kind === 'multi' ? [...new Set([one(), one()])].filter(z => z !== undefined) : one();
        if (v !== undefined) e[imported ? r.schemaField : r.diskField] = v;
      }
    };
    return { rnd, made(i: number, isNear = false): { world: World; paste: Body; choice: Choice } {
      seed = i * 7919 + 13;
      near = isNear;
      const held: Body[] = Array.from({ length: 1 + Math.floor(rnd() * 7) }, (_, k) => {
        const type = pick(TYPES);
        return { id: rnd() < 0.15 ? id(k + 1).toUpperCase() : id(k + 1), type, name: pick(NAMES), created_by: pick([null, 'm2', 'm2', undefined]), ...(rnd() < 0.1 ? { x_review_proposed: { by: id(77), at: '2026-12-01' } } : {}) };
      });
      for (const e of held) fill(e, e.type, false, held as Array<{ id: string; type: ElementType }>);
      const records = Array.from({ length: 1 + Math.floor(rnd() * 7) }, (_, k) => {
        const type = near ? pick(held).type as ElementType : pick(TYPES);
        const twin = held.find(h => h.type === type);
        const x = rnd() * (near ? 0.5 : 1);
        return { type, rec: { name: x < 0.2 && twin ? twin.name : vary(pick(NAMES)), ...(x < 0.2 && twin ? { id: twin.id.toLowerCase() } : x < 0.4 ? { id: id(100 + k) } : {}), ...(rnd() < 0.08 ? { hidden: true } : {}) } as Body };
      });
      const ids = [...held.map(h => ({ id: h.id as string, type: h.type as ElementType })), ...records.filter(r => r.rec.id).map(r => ({ id: r.rec.id as string, type: r.type }))];
      const paste: Body = { World: { ...(rnd() < 0.7 ? { name: 'Oste' } : {}), ...block() } };
      for (const { type, rec } of records) { fill(rec, type, true, ids); (paste[type[0].toUpperCase() + type.slice(1)] ??= []).push(rec); }
      const choice = pick(['add', 'add', 'add', 'skip', 'overwrite'] as const);
      return { world: { held, meta: block(), entry: rnd() < 0.25 ? SEAT : undefined }, paste, choice };
    } };
  })();

  it('made by chance, each with a World block: sixty by the room, four hundred with nothing drawn', async () => {
    let compared = 0;
    const wrong: string[] = [];
    for (let i = 0; i < 460; i++) {
      const { world, paste, choice } = chance.made(i);
      const got = await press(world, paste, choice, i < 60 ? byRoom : byHand);
      if (!got.refused) compared++;
      for (const w of got.wrong) wrong.push(`seed ${i}, ${choice}: ${w}`);
    }
    expect(wrong).toEqual([]);
    expect(compared).toBeGreaterThan(430);
  }, 60_000);

  it('the same with ticks made by chance: two thousand, twenty of them by the room', async () => {
    let taken = 0;
    const wrong: string[] = [];
    for (let i = 0; i < 2000; i++) {
      const { world, paste } = chance.made(1000 + i, true);
      const often = [0.5, 1, 0.5, 0.2][i % 4];
      const got = await press(world, paste, 'add', i < 20 ? byRoom : byHand, n => Array.from({ length: n }, () => chance.rnd() < often));
      taken += got.taken.length;
      for (const w of got.wrong) wrong.push(`seed ${1000 + i}: ${w}`);
    }
    expect(wrong).toEqual([]);
    expect(taken).toBeGreaterThan(1200);
  }, 60_000);
});
