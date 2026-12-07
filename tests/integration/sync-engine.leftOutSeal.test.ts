/**
 * keel's seal (`left_out_seal`, folder spec §5 v0.3.29): a seal and the values it came with are
 * one copy. On the real FsFolderStore over the in-memory FS and the real SyncEngine, against
 * FakeOwApiClient: the pull lands it whole with its values, a write of those values sends it
 * back byte for byte, a write's answer never replaces it, a copy adopted as keel's takes keel's
 * (or none), and no review row names it. The wire's rules (an update carries it, a create
 * none) are the adapter's: `tests/unit/left-out-seal.test.ts`.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { FakeDirHandle } from '../fixtures/fake-fs';
import { FakeOwApiClient } from '../fixtures/fake-ow-client';
import { FsFolderStore } from '../../src/store/folder-store-fs';
import { SyncEngine } from '../../src/sync/sync-engine';
import type { Element } from '../../src/core/types';

const j = (v: unknown) => JSON.stringify(v, null, 2) + '\n';
let now = 0;
const tick = () => new Date(++now).toISOString();
const A = '00000000-0000-4000-8000-0000000a0001';
const DIR = 'elements/character';
const SEAL = 'v1.c2VhbGVkIGlkcw.Zm9v';
const SEAL_2 = 'v1.YW5vdGhlciByZWFk.YmFy';

let root: FakeDirHandle;
let store: FsFolderStore;
let client: FakeOwApiClient;

beforeEach(async () => {
  now = Date.parse('2026-12-07T10:00:00.000Z');
  root = new FakeDirHandle('w');
  root.put('world.json', j({ id: 'w1', name: 'W' }));
  root.put(`${DIR}/.keep`, '');
  store = new FsFolderStore({ clock: tick, tabId: `t${now}`, disableHeartbeat: true, forceTakeLock: true });
  await store.open(root as unknown as FileSystemDirectoryHandle);
  await store.listElements();
  await store.awaitTidies();
  client = new FakeOwApiClient();
  client.setClock(tick);
});

const stamp = () => new Date(now += 1000).toISOString();
const pathOf = (id: string): string =>
  root.list().find(p => p.endsWith('.json') && p.startsWith('elements/') && (() => { try { return JSON.parse(root.get(p)!).id === id; } catch { return false; } })())
  ?? `${DIR}/x--${id.slice(-8)}.json`;
async function put(id: string, body: Record<string, unknown>): Promise<void> {
  root.put(pathOf(id), j({ id, type: 'character', ...body }));
  await store.rescanDisk();
}
const file = (id: string) => JSON.parse(root.get(pathOf(id))!) as Record<string, unknown>;
const onKeel = (id: string) => client.__server_get('character', id) as Record<string, unknown>;
const rows = async () => (await store.readSyncState()).conflicts;
const updates = () => client.calls.filter(c => c.method === 'update') as { body: Record<string, unknown> }[];
const engineFor = (policy: 'local-wins' | 'pause-and-review' = 'pause-and-review') => new SyncEngine({ folder: store, client, policy });

/** A is online and this copy holds keel's read of it, sealed. */
async function sealedCopy(): Promise<SyncEngine> {
  const engine = engineFor();
  await store.createElement('character', { id: A, name: 'Ada', description: 'v1' } as Partial<Element>);
  await engine.syncNow();
  client.__server_mutate('character', A, { description: 'v2', left_out_seal: SEAL });
  await engine.syncNow();
  return engine;
}

describe('the seal rides with its values', () => {
  it('a pull lands it with the values it came with', async () => {
    await sealedCopy();
    expect(file(A).description).toBe('v2');
    expect(file(A).left_out_seal).toBe(SEAL);
  });

  it('a write of those values sends it back byte for byte, and the answer\'s seal never replaces it', async () => {
    const engine = await sealedCopy();
    const real = client.updateElement.bind(client);
    client.updateElement = async (type, id, body, opts) => ({ ...(await real(type, id, body, opts)), left_out_seal: SEAL_2 });
    client.calls = [];
    await store.updateElement(A, { description: 'mine' });
    await engine.syncNow();
    expect(updates()).toHaveLength(1);
    expect(updates()[0].body.left_out_seal).toBe(SEAL);
    expect(file(A).description).toBe('mine');
    expect(file(A).left_out_seal).toBe(SEAL);
  });

  it('a newer read lands a new seal with its values; one served with none leaves none', async () => {
    const engine = await sealedCopy();
    client.__server_mutate('character', A, { description: 'v3', left_out_seal: SEAL_2 });
    await engine.syncNow();
    expect(file(A).left_out_seal).toBe(SEAL_2);
    client.__server_mutate('character', A, { description: 'v4', left_out_seal: undefined });
    await engine.syncNow();
    expect(file(A).description).toBe('v4');
    expect('left_out_seal' in file(A)).toBe(false);
  });

  it('a seal that moved under unchanged values is never a review row', async () => {
    const engine = await sealedCopy();
    await store.updateElement(A, { description: 'mine' });
    client.__server_mutate('character', A, { left_out_seal: SEAL_2 });
    await engine.syncNow();
    for (const r of await rows()) expect(r.fields).not.toContain('left_out_seal');
  });
});

describe('a copy with no record of what OnlyWorlds held (conv. 192)', () => {
  it('the same content: adopted with keel\'s stamp and keel\'s seal, no row', async () => {
    const engine = await sealedCopy();
    const keel = onKeel(A);
    await put(A, { name: 'Ada', description: keel.description, local_updated_at: stamp() });
    client.calls = [];
    await engine.syncNow();
    expect(await rows()).toEqual([]);
    expect(file(A).server_updated_at).toBe(keel.updated_at);
    expect(file(A).left_out_seal).toBe(SEAL);
    expect(updates()).toEqual([]);
  });

  it('the same content with a seal keel no longer serves: adopted with none, and its next write sends none', async () => {
    const engine = await sealedCopy();
    client.__server_mutate('character', A, { left_out_seal: undefined });
    const keel = onKeel(A);
    await put(A, { name: 'Ada', description: keel.description, left_out_seal: 'v1.c3RhbGU.eA', local_updated_at: stamp() });
    await engine.syncNow();
    expect(await rows()).toEqual([]);
    expect('left_out_seal' in file(A)).toBe(false);
    client.calls = [];
    await store.updateElement(A, { description: 'mine' });
    await engine.syncNow();
    expect(updates()).toHaveLength(1);
    expect('left_out_seal' in updates()[0].body).toBe(false);
  });
});

describe('the roads the gate ran (GATE-seal, M1, M3, F1 to F3)', () => {
  it('F1: the full-list pull lands a new seal with its values', async () => {
    const engine = await sealedCopy();
    (client as unknown as { pullChanges?: unknown }).pullChanges = undefined;
    client.__server_mutate('character', A, { description: 'v3', left_out_seal: SEAL_2 });
    await engine.syncNow();
    expect(file(A).description).toBe('v3');
    expect(file(A).left_out_seal).toBe(SEAL_2);
  });

  it('F2: Keep the OnlyWorlds copy lands keel\'s seal with keel\'s values', async () => {
    const engine = await sealedCopy();
    await store.updateElement(A, { description: 'mine' });
    client.__server_mutate('character', A, { description: 'theirs', left_out_seal: SEAL_2 });
    await engine.syncNow();
    expect((await rows()).map(r => r.element_id)).toEqual([A]);
    await engine.resolveConflict(A, 'pull-theirs');
    expect(file(A).description).toBe('theirs');
    expect(file(A).left_out_seal).toBe(SEAL_2);
  });

  it('F3: Keep this copy sends the file\'s seal with the file\'s values and keeps it, whatever the answer holds', async () => {
    const engine = await sealedCopy();
    await store.updateElement(A, { description: 'mine' });
    client.__server_mutate('character', A, { description: 'theirs', left_out_seal: SEAL_2 });
    await engine.syncNow();
    client.calls = [];
    await engine.resolveConflict(A, 'overwrite-mine');
    expect(updates()[updates().length - 1].body.left_out_seal).toBe(SEAL);
    expect(onKeel(A).left_out_seal).toBe(SEAL_2); // keel's own, never the one sent
    expect(file(A).description).toBe('mine');
    expect(file(A).left_out_seal).toBe(SEAL);
  });

  it('M1: Keep after a server delete makes a new row, which holds no seal of the old one and sends none', async () => {
    const engine = await sealedCopy();
    await client.deleteElement('character', A);
    await engine.syncNow();
    await engine.resolveServerDelete(A, 'keep');
    await engine.syncNow();
    expect(onKeel(A)).toBeTruthy();
    expect('left_out_seal' in file(A)).toBe(false);
    client.calls = [];
    await store.updateElement(A, { description: 'mine' });
    await engine.syncNow();
    expect(updates()).toHaveLength(1);
    expect('left_out_seal' in updates()[0].body).toBe(false);
  });

  it('M3: a held row whose keel copy now holds the same content is adopted with keel\'s seal (the 412 refresh)', async () => {
    const engine = await sealedCopy();
    client.__server_mutate('character', A, { left_out_seal: undefined });
    await put(A, { name: 'Ada', description: 'mine', local_updated_at: stamp() });
    await engine.syncNow();
    expect((await rows()).map(r => r.element_id)).toEqual([A]);
    client.__server_mutate('character', A, { description: 'mine', left_out_seal: SEAL_2 });
    await engine.resolveConflict(A, 'overwrite-mine');
    expect(await rows()).toEqual([]);
    expect(file(A).left_out_seal).toBe(SEAL_2);
  });
});
