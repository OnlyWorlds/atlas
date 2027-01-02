/** Where a world is kept and what would keep it (1.187.0): the table, row by row, and the line as Home and the list draw it. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ON_ITS_WAY_MS, onDay, whereKept, type WhereKeptInput } from '../../src/core/where-kept';
import { buildWhereKept, setSaving, type WhereRoom } from '../../src/middle/where-kept-line';
import { renderRow } from '../../src/sidebar/worlds-sidebar';
import { DEMO_WORLD_ID } from '../../src/core/moppetopia';
import { __test_refreshProposedSet } from '../../src/sync/sync-attach';
import { getState, patchSlice, subscribe } from '../../src/core/state';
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
  const w = whereKept({ entry, unsent: null, elements: [made(at(2027, 1, 3))], now: NOW, ...over });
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
    // A picture that is a file of the world's folder, an element's or the world's own; one with an address is there.
    const partly = 'On onlyworlds.com, but part of it is only here. [copy: Save a copy]';
    expect(says(online(), { elements: [pulled({ image_url: 'media/jost.png' })] })).toBe(partly);
    expect(says(online(), { elements: [pulled()], worldPicture: 'media/shore.png' })).toBe(partly);
    expect(says(online(), { elements: [pulled({ image_url: 'https://x.test/a.png' })], worldPicture: 'https://x.test/b.png' })).toBe('On onlyworlds.com.');
    // Whoever has saved one is told so, and not asked as if they hadn't.
    expect(says(online({ notes: 'x', kept_download_at: iso(at(2027, 1, 2)) }), { elements: [pulled()] })).toBe('On onlyworlds.com, and you saved a copy on 2 January. [again: Save a new one]');
  });

  it('online with its PIN missing: nothing to say until something is changed here', () => {
    expect(says(online(), { elements: [pulled()] })).toBe('On onlyworlds.com.');
    expect(says(online(), { unsent: 'pin', elements: [pulled(), made(NOW, { id: 'c2' })] })).toBe('Your changes are only in this browser. [online: Put them online]');
    expect(says(online(inFolder), { unsent: 'pin', elements: [made(NOW)] })).toBe('Your changes are only in your folder “Hollerbach”. [online: Put them online]');
    expect(says(online({ notes: 'x' }), { elements: [pulled()] })).toBe('On onlyworlds.com, but part of it is only here. [copy: Save a copy]');
  });

  it('paused, offline, refused, or a seat whose secret is gone: no PIN helps, so a copy is what can be done', () => {
    expect(says(online(), { unsent: 'other', elements: [made(NOW)] })).toBe('Your changes are only in this browser. [unsent: Save a copy]');
    expect(says(online({ kept_download_at: iso(at(2027, 1, 5, 19)) }), { unsent: 'other', elements: [made(at(2027, 1, 5, 18))] })).toBe("Your changes aren't online. You saved a copy today.");
    expect(says(online(inFolder), { unsent: 'other', elements: [made(NOW)] })).toBe('Your changes are only in your folder “Hollerbach”.');
  });

  it('a copy that holds the changes is named, and the way online stays', () => {
    const later = { elements: [made(at(2027, 1, 2, 18))] };
    expect(says(online({ kept_download_at: iso(at(2027, 1, 2, 19)) }), { unsent: 'pin', ...later })).toBe("Your changes aren't online. You saved a copy on 2 January. [online: Put them online]");
    expect(says(online({ kept_download_at: iso(at(2027, 1, 2, 19)) }), { unsent: 'other', ...later })).toBe("Your changes aren't online. You saved a copy on 2 January. [again: Save a new one]");
    expect(says(online({ kept_download_at: iso(at(2027, 1, 2, 17)) }), { unsent: 'pin', ...later })).toBe('Your changes are only in this browser. [online: Put them online]');
  });

  it('a file without the private records says so', () => {
    expect(says(world({ kept_download_at: iso(at(2027, 1, 5, 19)), kept_download_part: true }))).toBe('You saved a copy today, without its private records.');
  });

  it('nothing over somebody else’s, the tour’s, one read from memory, or one that is gone', () => {
    for (const entry of [online({ api: { world_id: 's', api_key: 'ow_r_x', read_only: true } }), world({ copy_of: { at: iso(NOW) } } as never),
      world({ demo: true }), world({ where: 'memory' } as never), world({ cleared_at: iso(NOW) }), world({ folder: { handle_key: `world-${DEMO_WORLD_ID}`, folder_name: 'moppetopia' } })]) expect(says(entry), JSON.stringify(entry)).toBeNull();
    expect(whereKept({ entry: undefined, unsent: null, elements: null, now: NOW })).toBeNull();
  });

  it('a world that isn’t open: its elements aren’t in hand, and the line says no more than is known', () => {
    expect(says(world(), { elements: null })).toBe('Only in this browser. [keep: Keep it safe]');
    expect(says(world({ kept_download_at: iso(at(2027, 1, 5, 9)) }), { elements: null })).toBe('You saved a copy today.');
    // Whether all of it is there nobody knows: nothing is said that would comfort. Its row shows that it is linked.
    expect(says(online(), { elements: null })).toBeNull();
    expect(says(online(inFolder), { elements: null })).toBe('In your folder “Hollerbach”.');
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

  it('online is read from what is here, not from how sync is: a change that isn’t there is only here, whatever keeps it', () => {
    const entry = online(), sync = getState().sync, now = Date.now();
    const line = (els: Element[], over: object = {}, e: object = {}) => {
      open(entry, els);
      patchSlice('registry', { ...defaultRegistry(), pin: '1234', worlds: [{ ...entry, ...e }], ...over } as never);
      return home()!.textContent;
    };
    const only = 'Your changes are only in this browser. ', old = made(now - 60_000), fresh = made(now);
    const there = [pulled()];
    try {
      expect(line(there)).toBe('On onlyworlds.com.');
      // As sync is idle, in error, held or waiting for an answer: with a change that waits it makes no difference.
      for (const engine of [null, { kind: 'idle', last_sync_at: null }, { kind: 'error', message: 'x' }, { kind: 'paused', reason: 'held', held_for: 'disk', pending_changes: 1 }]) {
        patchSlice('sync', { ...sync, activeSync: engine } as never);
        expect(line(there), JSON.stringify(engine)).toBe('On onlyworlds.com.');
        expect(line([...there, { ...old, id: 'c2' } as Element]), JSON.stringify(engine)).toBe(`${only}Save a copy`);
      }
      // One just made is on its way, unless nothing goes up at all.
      expect(line([fresh])).toBe('On onlyworlds.com.');
      expect(line([fresh], { sync_pause_all: true })).toBe(`${only}Save a copy`);
      expect(line([fresh], {}, { sync_paused: true })).toBe(`${only}Save a copy`);
      expect(line([fresh], { pin: undefined })).toBe(`${only}Put them online`);
      expect(line([made(now + 3_600_000)]), 'a clock that runs an hour ahead').toBe(`${only}Save a copy`);
      expect(line([{ ...fresh, local_updated_at: undefined } as unknown as Element])).toBe(`${only}Save a copy`);
      const off = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      expect(line([fresh]), 'opened with no line').toBe(`${only}Save a copy`);
      expect(line(there)).toBe('On onlyworlds.com.');
      off.mockRestore();
    } finally { patchSlice('sync', sync); }
  });

  it('the world’s own picture, where it is a file of its folder, is only here, and said once it is set', () => {
    open(online(), [pulled()]);
    expect(home()!.textContent).toBe('On onlyworlds.com.');
    patchSlice('active', { ...getState().active!, meta: { ...getState().active!.meta, image_url: 'media/shore.png' } } as never);
    expect(home()!.textContent).toBe('On onlyworlds.com, but part of it is only here. Save a copy');
  });

  it('what waits online for its keeper’s yes is there, as it was proposed, and an edit after it is not', async () => {
    const folder = { readSyncState: async () => ({ proposed }) } as never;
    const edit = made(Date.now() - 60_000), els = [edit];
    let proposed: object[] = [];
    open(online(), els);
    patchSlice('registry', { ...getState().registry, pin: '1234' });
    const only = 'Your changes are only in this browser. Save a copy';
    expect(home()!.textContent).toBe(only);
    proposed = [{ element_id: edit.id, local_updated_at: edit.local_updated_at }];
    await __test_refreshProposedSet('w1', folder);
    expect(home()!.textContent, 'the elements are the same ones').toBe('On onlyworlds.com.');
    patchSlice('data', { ...getState().data, elements: [made(Date.now() - 40_000)] });
    expect(home()!.textContent).toBe(only);
    proposed = [];
    await __test_refreshProposedSet('w1', folder);
  });

  it('a change that stays too long is said though nothing else happens, and one that got there ends the wait', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(NOW);
      open(online(), [made(NOW)]);
      patchSlice('registry', { ...getState().registry, pin: '1234' });
      const heard = vi.fn(), off = subscribe(heard);
      expect(home()!.textContent).toBe('On onlyworlds.com.');
      vi.advanceTimersByTime(ON_ITS_WAY_MS + 100);
      expect(heard).toHaveBeenCalledTimes(1);
      expect(home()!.textContent).toBe('Your changes are only in this browser. Save a copy');
      patchSlice('data', { ...getState().data, elements: [pulled()] });
      heard.mockClear();
      expect(home()!.textContent).toBe('On onlyworlds.com.');
      vi.advanceTimersByTime(ON_ITS_WAY_MS * 3);
      expect(heard).not.toHaveBeenCalled();
      off();
    } finally { vi.useRealTimers(); }
  });

  it('while a file is being written its press says so, drawn anew as well', () => {
    open(world({ kept_download_at: iso(at(2026, 12, 2)) }), [made(at(2026, 12, 1))]);
    document.body.append(home()!);
    const press = () => document.querySelector<HTMLButtonElement>('[data-keep="again"]')!;
    setSaving('w1', true);
    expect([press().textContent, press().disabled]).toEqual(['Saving…', true]);
    document.body.replaceChildren(home()!);
    expect([press().textContent, press().disabled]).toEqual(['Saving…', true]);
    setSaving('w1', false);
    expect([press().textContent, press().disabled]).toEqual(['Save a new one', false]);
    document.body.replaceChildren();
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
