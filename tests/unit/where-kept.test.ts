/** Where a world is kept and what would keep it (1.187.0): the table, row by row, and the line as Home and the list draw it. */
import { afterEach, describe, expect, it } from 'vitest';
import { onDay, whereKept, type WhereKeptInput } from '../../src/core/where-kept';
import { buildWhereKept, type WhereRoom } from '../../src/middle/where-kept-line';
import { renderRow } from '../../src/sidebar/worlds-sidebar';
import { DEMO_WORLD_ID } from '../../src/core/moppetopia';
import { getState, patchSlice } from '../../src/core/state';
import { defaultRegistry, type Element, type WorldRegistryEntry } from '../../src/core/types';

/** Local times: the day is the reader's own. */
const at = (y: number, m: number, d: number, h = 12): number => new Date(y, m - 1, d, h).getTime();
const iso = (t: number): string => new Date(t).toISOString();
const NOW = at(2027, 1, 5, 20);

const world = (over: Partial<WorldRegistryEntry> = {}): WorldRegistryEntry => ({
  id: 'w1', name: 'Hollerbach', state: 'local-only', where: 'browser',
  folder: { handle_key: 'world-w1', folder_name: 'hollerbach-w1' }, created_at: iso(at(2026, 12, 1)), ...over,
}) as WorldRegistryEntry;
const online = (over: Partial<WorldRegistryEntry> = {}): WorldRegistryEntry => world({ state: 'api-linked', api: { world_id: 'srv', api_key: 'ow_w_x' }, ...over });
const inFolder = { where: undefined, folder: { handle_key: 'h', folder_name: 'Hollerbach' } } as Partial<WorldRegistryEntry>;

const made = (t: number, over: object = {}): Element => ({ id: 'c1', type: 'character', name: 'Jost', local_updated_at: iso(t), ...over }) as unknown as Element;
/** As a pull leaves it: the server's stamp as its own. */
const pulled = (over: object = {}): Element => made(at(2027, 1, 1), { server_updated_at: iso(at(2027, 1, 1)), ...over });

/** The line as it is read, its press in brackets. */
function says(entry: WorldRegistryEntry, over: Partial<WhereKeptInput> = {}): string | null {
  const w = whereKept({ entry, held: null, elements: [made(at(2027, 1, 3))], now: NOW, ...over });
  return w && w.said.map(p => (typeof p === 'string' ? p : `“${p.folder}”.`)).join('') + (w.press ? ` [${w.press.act}: ${w.press.label}]` : '');
}

describe('the table', () => {
  it('in this browser: no copy, one from today, one from before, and written on since', () => {
    expect(says(world())).toBe('Only in this browser. [keep: Keep it safe]');
    const today = world({ kept_download_at: iso(at(2027, 1, 5, 19)) });
    expect(says(today)).toBe('You saved a copy today.');
    expect(says(today, { elements: [made(at(2027, 1, 5, 20))] })).toBe('You saved a copy today. [again: Save a new one]');
    // What doesn't move an element (notes, charts) can't be seen: so from the next day on there is always the press.
    expect(says(world({ kept_download_at: iso(at(2027, 1, 4)) }))).toBe('You saved a copy yesterday. [again: Save a new one]');
    expect(says(world({ kept_download_at: iso(at(2027, 1, 2)) }), { elements: [] })).toBe('You saved a copy on 2 January. [again: Save a new one]');
  });

  it('a JSON export has only part of it, until there is a full copy', () => {
    expect(says(world({ kept_export_at: iso(at(2027, 1, 2)) }))).toBe('Your JSON file has only part of it. [full: Save a full copy]');
    expect(says(world({ kept_export_at: iso(at(2027, 1, 4)), kept_download_at: iso(at(2027, 1, 2)) }))).toBe('You saved a copy on 2 January. [again: Save a new one]');
  });

  it('in a folder, and online as well', () => {
    expect(says(world(inFolder))).toBe('In your folder “Hollerbach”.');
    expect(says(online(inFolder))).toBe('On onlyworlds.com, and in your folder “Hollerbach”.');
  });

  it('online: and what is kept beside it only here is never passed over', () => {
    expect(says(online(), { elements: [pulled()] })).toBe('On onlyworlds.com.');
    expect(says(online(), { elements: [pulled({ atlas_aliases: [] })] })).toBe('On onlyworlds.com.');
    for (const [entry, el] of [[online({ notes: 'The mill burned twice.' }), pulled()], [online(), pulled({ atlas_aliases: ['Jo'] })]] as const) {
      expect(says(entry, { elements: [el] })).toBe('On onlyworlds.com, but part of it is only here. [copy: Save a copy]');
    }
    // Whoever has saved one is told so, and not asked as if they hadn't.
    expect(says(online({ notes: 'x', kept_download_at: iso(at(2027, 1, 2)) }), { elements: [pulled()] })).toBe('On onlyworlds.com, and you saved a copy on 2 January. [again: Save a new one]');
  });

  it('online with its PIN missing: nothing to say until something is changed here', () => {
    expect(says(online(), { held: 'pin', elements: [pulled()] })).toBe('On onlyworlds.com.');
    expect(says(online(), { held: 'pin', elements: [pulled(), made(NOW, { id: 'c2' })] })).toBe('Your changes are only in this browser. [online: Put them online]');
    expect(says(online(inFolder), { held: 'pin', elements: [made(NOW)] })).toBe('Your changes are only in your folder “Hollerbach”. [online: Put them online]');
    expect(says(online({ notes: 'x' }), { held: 'pin', elements: [pulled()] })).toBe('On onlyworlds.com, but part of it is only here. [copy: Save a copy]');
  });

  it('paused, offline, refused, or a seat whose secret is gone: no PIN helps, so a copy is what can be done', () => {
    expect(says(online(), { held: 'other', elements: [made(NOW)] })).toBe('Your changes are only in this browser. [unsent: Save a copy]');
    expect(says(online({ kept_download_at: iso(at(2027, 1, 5, 19)) }), { held: 'other', elements: [made(at(2027, 1, 5, 18))] })).toBe("Your changes aren't online. You saved a copy today.");
    expect(says(online(inFolder), { held: 'other', elements: [made(NOW)] })).toBe('Your changes are only in your folder “Hollerbach”.');
  });

  it('a copy that holds the changes is named, and the way online stays', () => {
    const later = { elements: [made(at(2027, 1, 2, 18))] };
    expect(says(online({ kept_download_at: iso(at(2027, 1, 2, 19)) }), { held: 'pin', ...later })).toBe("Your changes aren't online. You saved a copy on 2 January. [online: Put them online]");
    expect(says(online({ kept_download_at: iso(at(2027, 1, 2, 19)) }), { held: 'other', ...later })).toBe("Your changes aren't online. You saved a copy on 2 January. [again: Save a new one]");
    expect(says(online({ kept_download_at: iso(at(2027, 1, 2, 17)) }), { held: 'pin', ...later })).toBe('Your changes are only in this browser. [online: Put them online]');
  });

  it('what onlyworlds.com has refused is only here, and a file without the private records says so', () => {
    expect(says(online(), { refused: true, elements: [made(NOW)] })).toBe('On onlyworlds.com, but part of it is only here. [copy: Save a copy]');
    expect(says(world({ kept_download_at: iso(at(2027, 1, 5, 19)), kept_download_part: true }))).toBe('You saved a copy today, without its private records.');
  });

  it('nothing over somebody else’s, the tour’s, one read from memory, or one that is gone', () => {
    for (const entry of [online({ api: { world_id: 's', api_key: 'ow_r_x', read_only: true } }), world({ copy_of: { at: iso(NOW) } } as never),
      world({ demo: true }), world({ where: 'memory' } as never), world({ cleared_at: iso(NOW) }), world({ folder: { handle_key: `world-${DEMO_WORLD_ID}`, folder_name: 'moppetopia' } })]) expect(says(entry), JSON.stringify(entry)).toBeNull();
    expect(whereKept({ entry: undefined, held: null, elements: null, now: NOW })).toBeNull();
  });

  it('a world that isn’t open: its elements aren’t in hand, and the line says no more than is known', () => {
    expect(says(world(), { elements: null })).toBe('Only in this browser. [keep: Keep it safe]');
    expect(says(world({ kept_download_at: iso(at(2027, 1, 5, 9)) }), { elements: null })).toBe('You saved a copy today.');
    expect(says(online(), { elements: null })).toBe('On onlyworlds.com.');
    // Whether anything waits there nobody knows: nothing is said that would comfort.
    for (const held of ['pin', 'other'] as const) {
      expect(says(online(), { elements: null, held })).toBeNull();
      expect(says(online(inFolder), { elements: null, held })).toBe('In your folder “Hollerbach”.');
    }
  });

  it('the day, over a change of month and of year, and a date nobody can read', () => {
    expect(onDay(at(2026, 12, 31, 23), at(2027, 1, 1, 0))).toBe('yesterday');
    expect(onDay(at(2026, 12, 30), at(2027, 1, 1))).toBe('on 30 December 2026');
    expect(says(world({ kept_download_at: 'soon' }))).toBe('Only in this browser. [keep: Keep it safe]');
  });
});

describe('as it is drawn', () => {
  afterEach(() => { patchSlice('active', null as never); patchSlice('registry', defaultRegistry()); patchSlice('data', { ...getState().data, elements: [] }); });
  const open = (entry: WorldRegistryEntry, elements: Element[], id = 'x'): void => {
    patchSlice('registry', { ...defaultRegistry(), worlds: [entry] });
    patchSlice('active', { worldId: entry.id, meta: { id, name: entry.name } } as never);
    patchSlice('data', { ...getState().data, elements, loading: false });
  };
  const room = (): WhereRoom => ({ worldId: null, width: 0, height: 0 });
  const home = (r = room()): HTMLElement | null => buildWhereKept('w1', r, {} as never);

  it('Home and the list say the same of the open world', () => {
    open(world(), [made(at(2027, 1, 3))]);
    const row = document.createElement('div');
    row.innerHTML = renderRow(getState().registry.worlds[0], true, false, false);
    expect(home()!.textContent).toBe('Only in this browser. Keep it safe');
    expect(row.querySelector('.atlas-where')!.textContent).toBe('Only in this browser. Keep it safe');
    expect(row.querySelector('.atlas-world-row-open')!.textContent, 'the name is still the row’s button').toBe('Hollerbach');
  });

  it('the open world online says so only while nothing holds its changes back', () => {
    const entry = online();
    open(entry, [made(NOW)]);
    const sync = getState().sync, says2 = (over: object, engine: unknown = { kind: 'idle', last_sync_at: null }, e: object = {}) => {
      patchSlice('registry', { ...defaultRegistry(), pin: '1234', worlds: [{ ...entry, ...e }], ...over } as never);
      patchSlice('sync', { ...sync, activeSync: engine } as never);
      return home()!.textContent;
    };
    const only = 'Your changes are only in this browser. ';
    try {
      expect(says2({})).toBe('On onlyworlds.com.');
      expect(says2({}, { kind: 'paused', reason: 'held', pending_changes: 0 }), 'a hold is over in a moment').toBe('On onlyworlds.com.');
      expect(says2({ sync_pause_all: true })).toBe(`${only}Save a copy`);
      expect(says2({}, undefined, { sync_paused: true })).toBe(`${only}Save a copy`);
      expect(says2({}, undefined, { review_first_sync: true })).toBe(`${only}Save a copy`);
      expect(says2({}, { kind: 'paused', reason: 'network', pending_changes: 1 })).toBe(`${only}Save a copy`);
      expect(says2({}, { kind: 'error', message: 'x', auth_reason: 'pin' })).toBe(`${only}Save a copy`);
      expect(says2({ pin: undefined })).toBe(`${only}Put them online`);
    } finally { patchSlice('sync', sync); }
  });

  it('over an empty world its room alone, and none at all over the demo world or while its drive is asked', () => {
    open(world(), []);
    expect([home()!.textContent, home()!.hasAttribute('data-role')]).toEqual(['', false]);
    open(world(), [made(NOW)], DEMO_WORLD_ID);
    expect(home()).toBeNull();
    expect(renderRow(world({ id: 'w2' }), false, false, false, false, true)).not.toContain('atlas-where"');
  });

  it('a folder’s name is text, and the only part that gives way', () => {
    const name = '<img src=x onerror=alert(1)>”.';
    open(world({ where: undefined, folder: { handle_key: 'h', folder_name: name } } as never), [made(NOW)]);
    const line = home()!;
    expect(line.querySelector('img')).toBeNull();
    expect(line.querySelector('.atlas-where-folder > span')!.textContent).toBe(name);
    expect(line.textContent).toBe(`In your folder “${name}”.`);
  });

  it('keeps the room it had, so what stands under it does not move; another width begins anew', () => {
    open(world(), [made(NOW)]);
    const r: WhereRoom = { worldId: 'w1', width: window.innerWidth, height: 48 };
    expect(home(r)!.style.minHeight).toBe('48px');
    expect(home({ ...r, width: 320 })!.style.minHeight).toBe('');
  });
});
