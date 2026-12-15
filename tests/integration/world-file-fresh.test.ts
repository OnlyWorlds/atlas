/**
 * A world from a take link opens as a NEW world of the person's own
 * (`openWorldFile`'s `fresh`): a fresh id in its entry AND in the landed
 * world.json, matched to nothing here. A world whose id names a cleared
 * linked world, a held seat, a public copy or a world already here each opens
 * as its own editable world and touches none of them; a file that says it is
 * a view-only copy of X plants no copy of X; the keys that tie it elsewhere
 * go; a second take is a second world; and the take's read limits hold.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { getState, patchSlice } from '../../src/core/state';
import { defaultRegistry, type WorldRegistryEntry } from '../../src/core/types';
import { FakeDirHandle } from '../fixtures/fake-fs';
import { BROWSER_HOME, setOpfsRootForTests } from '../../src/core/browser-worlds';
import { openWorldFile } from '../../src/setup/world-file-open';
import { allLandings } from '../../src/store/land-behind';
import { findPublicCopy } from '../../src/setup/public-door';
import { heldSeat, holdSeat, settleHeldSeats, dropHeldSeat, type HeldSeat } from '../../src/core/held-seats';
import { worldAlreadyHere } from '../../src/core/browser-home';
import { TAKE_LIMITS, TAKE_TOO_BIG_LINE } from '../../src/setup/take-door';

const landedAll = () => Promise.all(allLandings().map(l => l.landed.catch(() => {})));
const take = async (bytes: Uint8Array) => { const o = await openWorldFile(bytes, { fresh: true, readLimits: TAKE_LIMITS }); await landedAll(); return o; };

const j = (v: unknown) => JSON.stringify(v, null, 2) + '\n';
const asDir = (d: FakeDirHandle) => d as unknown as FileSystemDirectoryHandle;
const WID = '0192a000-aaaa-7bbb-8ccc-000000000001';
const OTHER = '0192a000-aaaa-7bbb-8ccc-0000000000ee';
const ANA = j({ id: '0192a000-aaaa-7bbb-8ccc-0000000000a1', name: 'Ana' });
let opfs: FakeDirHandle;
let home: FakeDirHandle;

function worldZip(meta: Record<string, unknown> = { id: WID, name: 'Hollow Reach' }): Uint8Array {
  return zipSync({
    'hollow-reach/world.json': strToU8(j(meta)),
    'hollow-reach/elements/character/ana--000000a1.json': strToU8(ANA),
  });
}
const reg = () => getState().registry;
async function fileText(dir: FakeDirHandle, path: string): Promise<string> {
  const segs = path.split('/');
  let d = dir;
  for (const s of segs.slice(0, -1)) d = await d.getDirectoryHandle(s) as FakeDirHandle;
  return await (await (await d.getFileHandle(segs[segs.length - 1])).getFile()).text();
}
/** The opened world: its entry and its landed world.json. */
async function opened(out: Awaited<ReturnType<typeof take>>) {
  expect(out.kind).toBe('opened');
  const e = reg().worlds.find(w => w.id === (out as { worldId: string }).worldId)!;
  const meta = JSON.parse(await fileText(home.children.get(e.folder.folder_name) as FakeDirHandle, 'world.json')) as Record<string, unknown>;
  return { e, meta };
}
/** A new editable world of the person's own, under a fresh id that is world.json's and its handle's. */
function expectFresh(e: WorldRegistryEntry, meta: Record<string, unknown>): void {
  expect(meta.id).not.toBe(WID);
  expect(typeof meta.id).toBe('string');
  expect(e.folder.handle_key).toBe(`world-${meta.id as string}`);
  expect(e).toMatchObject({ state: 'local-only', where: 'browser' });
  expect(e.copy_of).toBeUndefined();
  expect(e.api).toBeUndefined();
  expect(e.cleared_at).toBeUndefined();
}

beforeEach(async () => {
  opfs = new FakeDirHandle('opfs');
  home = await opfs.getDirectoryHandle(BROWSER_HOME, { create: true });
  setOpfsRootForTests(async () => asDir(opfs));
  patchSlice('registry', defaultRegistry());
  localStorage.clear();
});
afterEach(() => { setOpfsRootForTests(null); });

describe('a take opens a new world, matched to nothing here', () => {
  it('a world already here: a new editable world beside it, the one here untouched', async () => {
    const here: WorldRegistryEntry = {
      id: 'w1', name: 'Hollow Reach', state: 'api-linked', created_at: '2026-10-05T00:00:00.000Z',
      api: { world_id: WID, api_key: 'k' }, folder: { handle_key: `world-${WID}`, folder_name: 'hollow-reach-0192a000' },
    };
    patchSlice('registry', { ...defaultRegistry(), worlds: [here] });
    const before = JSON.stringify(here);
    const { e, meta } = await opened(await take(worldZip()));
    expectFresh(e, meta);
    expect(e.name).toBe('Hollow Reach');
    expect(JSON.stringify(reg().worlds.find(w => w.id === 'w1'))).toBe(before);
    expect(reg().worlds).toHaveLength(2);
    expect(await fileText(home.children.get(e.folder.folder_name) as FakeDirHandle, 'elements/character/ana--000000a1.json')).toBe(ANA);
  });

  it('a cleared linked world of the same id: never restored, its row left cleared and unlinked from the new one', async () => {
    const cleared: WorldRegistryEntry = {
      id: 'w1', name: 'Hollow Reach', state: 'api-linked', where: 'browser', cleared_at: '2026-10-05T09:00:00.000Z',
      created_at: '2026-10-05T00:00:00.000Z', api: { world_id: WID, api_key: 'ow_w_secretkey' },
      folder: { handle_key: `world-${WID}`, folder_name: 'hollow-reach-0192a000-dead' },
    };
    patchSlice('registry', { ...defaultRegistry(), worlds: [cleared] });
    const { e, meta } = await opened(await take(worldZip()));
    expectFresh(e, meta);
    expect(e.id).not.toBe('w1');
    expect(reg().worlds.find(w => w.id === 'w1')).toEqual(cleared);
    expect(meta.api).toBeUndefined();
  });

  it('a held seat for the same id: the record stays, and no world here settles it', async () => {
    const rec: HeldSeat = {
      v: 1, world_id: WID, world_name: 'Hollow Reach', kind: 'agent', key: 'ow_w_held', secret: 'ow_s_' + 'S'.repeat(32),
      role: 'contributor', held_at: '2026-10-25T03:00:00.000Z', code_tail: 'QQQQQQ',
    };
    expect(holdSeat(rec).held).toBe(true);
    const { e, meta } = await opened(await take(worldZip()));
    expectFresh(e, meta);
    expect(worldAlreadyHere(reg(), WID)).toBeFalsy();
    const settled = settleHeldSeats(reg());
    expect(settled).toEqual({ next: null, handedOver: [], spare: [] });
    expect(heldSeat(WID)).toEqual(rec);
    dropHeldSeat(WID);
  });

  it('a public copy of the same world: the copy stays the one its link finds, the take is no copy', async () => {
    const copy: WorldRegistryEntry = {
      id: 'c1', name: 'Hollow Reach', state: 'local-only', where: 'browser', created_at: '2026-10-05T00:00:00.000Z',
      copy_of: { world_id: WID, at: '2026-10-24T03:30:00+00:00' }, folder: { handle_key: 'world-copy-1', folder_name: 'hollow-reach-copy' },
    };
    patchSlice('registry', { ...defaultRegistry(), worlds: [copy] });
    const { e, meta } = await opened(await take(worldZip({ id: WID, name: 'Hollow Reach', snapshot_of: WID, snapshot_at: '2026-12-01T00:00:00+00:00', writable: false })));
    expectFresh(e, meta);
    expect(findPublicCopy(reg(), WID)?.id).toBe('c1');
    expect(reg().worlds.find(w => w.id === 'c1')).toEqual(copy);
  });

  it('a file that says it is a view-only copy of X plants no copy of X, and its world.json keeps no tie elsewhere', async () => {
    const strand = { lines: [{ id: 'l1', element: '0192a000-aaaa-7bbb-8ccc-0000000000a1' }] };
    const fileMeta = {
      id: WID, name: 'Hollow Reach', snapshot_of: OTHER, snapshot_at: '2026-12-01T00:00:00+00:00', writable: false,
      source: { server: 'https://www.onlyworlds.com', world: OTHER, at: '2026-12-01T00:00:00+00:00' },
      exported_as: { kind: 'public', role: null, character: null },
      producer: { tool: 'front', version: '1' }, x_strand: strand, time_format_names: ['Year'],
    };
    const { e, meta } = await opened(await take(worldZip(fileMeta)));
    expectFresh(e, meta);
    expect(findPublicCopy(reg(), OTHER)).toBeNull();
    expect(findPublicCopy(reg(), WID)).toBeNull();
    expect(meta).toEqual({
      id: meta.id, name: 'Hollow Reach',
      exported_as: { kind: 'public', role: null, character: null },
      producer: { tool: 'front', version: '1' }, x_strand: strand, time_format_names: ['Year'],
    });
  });

  it('a second take of the same world is a second world, each under its own fresh id', async () => {
    const a = await opened(await take(worldZip()));
    const b = await opened(await take(worldZip()));
    expectFresh(a.e, a.meta);
    expectFresh(b.e, b.meta);
    expect(a.meta.id).not.toBe(b.meta.id);
    expect(a.e.folder.folder_name).not.toBe(b.e.folder.folder_name);
    expect(reg().worlds).toHaveLength(2);
  });

  it('two takes of the same world at once both land: neither is refused as "already opening"', async () => {
    const [a, b] = await Promise.all([openWorldFile(worldZip(), { fresh: true }), openWorldFile(worldZip(), { fresh: true })]);
    await landedAll();
    expect([a.kind, b.kind]).toEqual(['opened', 'opened']);
    expect(reg().worlds).toHaveLength(2);
  });

  it('the take\'s read limits hold in the open: a 1004:1 zip is refused with nothing written', async () => {
    const bomb = zipSync({
      'w/world.json': strToU8(j({ id: WID, name: 'Bomb' })),
      'w/elements/character/a--00000001.json': new Uint8Array(17 * 1024 * 1024).fill(0x61),
    }, { level: 9 });
    expect(bomb.length).toBeLessThan(40_000);
    await expect(openWorldFile(bomb, { fresh: true, readLimits: TAKE_LIMITS })).rejects.toThrow();
    expect(reg().worlds).toHaveLength(0);
    expect([...home.children.keys()]).toEqual([]);
    // The take door's own sentence is not the reader's: the door says it before the question (take-door tests).
    expect(TAKE_TOO_BIG_LINE).toMatch(/link/);
  });
});
