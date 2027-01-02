/**
 * A picture that lies in the world's folder, through the real engine (`src/core/own-picture.ts`): nothing that happens
 * online takes the path away, except an address, and no edit here takes an address off anybody online.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { MockFolderStore } from '../fixtures/mock-folder-store';
import { FakeOwApiClient } from '../fixtures/fake-ow-client';
import { MonotonicClock } from '../fixtures/monotonic-clock';
import { SyncEngine } from '../../src/sync/sync-engine';
import { mergeLocalIntoApi } from '../../src/sync/make-online';
import type { Element } from '../../src/core/types';

const MARA = '00000000-0000-4000-8000-00000000a001';
const PATH = 'media/mara.png';
const A = 'https://example.com/a.png';

let folder: MockFolderStore;
let client: FakeOwApiClient;
let clock: MonotonicClock;
type Policy = 'local-wins' | 'pause-and-review';
const engineOf = (policy?: Policy) => new SyncEngine({ folder, client, policy });
const here = async (id = MARA) => (await folder.getElement(id))!;
const there = (id = MARA) => client.__server_get('character', id)!;
const updates = () => client.calls.filter(c => c.method === 'update') as Array<{ body: Record<string, unknown> }>;
const rows = async () => (await folder.readSyncState()).conflicts;

beforeEach(async () => {
  clock = new MonotonicClock('2026-01-01T00:00:00.000Z');
  folder = new MockFolderStore();
  folder.setClock(clock.next);
  await folder.open(null);
  client = new FakeOwApiClient();
  client.setClock(clock.next);
});

/** Mara with a path here and nothing online, the two agreeing. */
async function agreed(policy?: Policy): Promise<SyncEngine> {
  await folder.createElement('character', { id: MARA, name: 'Mara', image_url: PATH } as Partial<Element>);
  const engine = engineOf(policy);
  await engine.syncNow();
  expect((await here()).image_url).toBe(PATH);
  expect(there().image_url ?? '').toBe('');
  return engine;
}

describe('no edit here takes an address off anybody', () => {
  it('an address a colleague gave her online stands after a birthday is corrected here, and comes down with the answer', async () => {
    const engine = await agreed('local-wins');
    client.__server_mutate('character', MARA, { image_url: A });
    await folder.updateElement(MARA, { birthday: 42 } as Partial<Element>);
    await engine.pushOnce();
    expect(there()).toMatchObject({ image_url: A, birthday: 42 });
    expect(await here()).toMatchObject({ image_url: A, birthday: 42 });
  });

  it('the same where the address is given between the read and the send (keel\'s 412)', async () => {
    const engine = await agreed('local-wins');
    await folder.updateElement(MARA, { birthday: 42 } as Partial<Element>);
    const read = client.getElement.bind(client);
    let once = true;
    client.getElement = async (type, id) => {
      const r = await read(type, id);
      if (once) { once = false; client.__server_mutate('character', MARA, { image_url: A }); }
      return r;
    };
    const r = await engine.pushOnce();
    expect(there()).toMatchObject({ image_url: A, birthday: 42 });
    expect(await here()).toMatchObject({ image_url: A, birthday: 42 });
    expect(r.failures).toEqual([]);
  });

  it('linking with "mine wins": the address in the online world stands, and is here afterwards', async () => {
    await client.createElement('character', { id: MARA, name: 'Mara', image_url: A });
    await folder.createElement('character', { id: MARA, name: 'Mara', birthday: 42, image_url: PATH } as Partial<Element>);
    const r = await mergeLocalIntoApi(folder, client, 'b');
    expect(r.failures).toEqual([]);
    expect(there()).toMatchObject({ image_url: A, birthday: 42 });
    expect(await here()).toMatchObject({ image_url: A, birthday: 42 });
  });

  it('a review settled by "mine": her other words go up, the address stands and comes down', async () => {
    const engine = await agreed('pause-and-review');
    client.__server_mutate('character', MARA, { image_url: A, birthday: 1 });
    await folder.updateElement(MARA, { birthday: 42 } as Partial<Element>);
    await engine.pushOnce();
    expect((await rows()).map(c => c.fields)).toEqual([['birthday']]);
    await engine.resolveConflict(MARA, 'overwrite-mine');
    expect(there()).toMatchObject({ image_url: A, birthday: 42 });
    expect(await here()).toMatchObject({ image_url: A, birthday: 42 });
  });

  it('a path written over an address: the address stands there and comes back here', async () => {
    await client.createElement('character', { id: MARA, name: 'Mara', image_url: A });
    const engine = engineOf();
    await engine.syncNow();
    await folder.updateElement(MARA, { image_url: PATH } as Partial<Element>);
    await engine.pushOnce();
    expect(there().image_url).toBe(A);
    expect((await here()).image_url).toBe(A);
  });

  it('the field emptied here by the person does take it off', async () => {
    await client.createElement('character', { id: MARA, name: 'Mara', image_url: A });
    const engine = engineOf();
    await engine.syncNow();
    await folder.updateElement(MARA, { image_url: '' } as Partial<Element>);
    await engine.pushOnce();
    expect(there().image_url).toBe('');
  });
});

describe('no answer takes a path away, unless it holds an address', () => {
  it.each([true, false])('a pull of her other fields leaves it (the change feed: %s)', async (feed) => {
    const engine = await agreed();
    client.__enable_changes(feed);
    client.__server_mutate('character', MARA, { birthday: 7 });
    await engine.pullNow();
    expect(await here()).toMatchObject({ image_url: PATH, birthday: 7 });
  });

  it.each([true, false])('a path served from there (an older Atlas sent it up) is as good as nothing (the change feed: %s)', async (feed) => {
    const engine = await agreed();
    client.__enable_changes(feed);
    client.__server_mutate('character', MARA, { image_url: 'media/theirs.png' });
    await engine.pullNow();
    expect((await here()).image_url).toBe(PATH);
  });

  it.each([true, false])('an address lands (the change feed: %s)', async (feed) => {
    const engine = await agreed();
    client.__enable_changes(feed);
    client.__server_mutate('character', MARA, { image_url: A });
    await engine.pullNow();
    expect((await here()).image_url).toBe(A);
  });

  it('"Keep the OnlyWorlds copy" leaves it too', async () => {
    const engine = await agreed('pause-and-review');
    client.__server_mutate('character', MARA, { birthday: 1 });
    await folder.updateElement(MARA, { birthday: 42 } as Partial<Element>);
    await engine.pushOnce();
    await engine.resolveConflict(MARA, 'pull-theirs');
    expect(await here()).toMatchObject({ image_url: PATH, birthday: 1 });
  });

  it('an address taken off online leaves a path that has taken its place here', async () => {
    await client.createElement('character', { id: MARA, name: 'Mara', image_url: A });
    const engine = engineOf();
    await engine.syncNow();
    await folder.updateElement(MARA, { image_url: PATH } as Partial<Element>);
    client.__server_mutate('character', MARA, { image_url: '' });
    await engine.pullNow();
    expect((await here()).image_url).toBe(PATH);
    await engine.pushOnce();
    expect((await here()).image_url).toBe(PATH);
    expect(there().image_url).toBe('');
  });
});

describe('never a row in a review', () => {
  it.each([true, false])('the path put here and an address given there since: the address lands on a pull, nothing is asked (the change feed: %s)', async (feed) => {
    await client.createElement('character', { id: MARA, name: 'Mara' });
    const engine = engineOf('pause-and-review');
    await engine.syncNow();
    client.__enable_changes(feed);
    await folder.updateElement(MARA, { image_url: PATH } as Partial<Element>);
    client.__server_mutate('character', MARA, { image_url: A });
    const r = await engine.pullNow();
    expect(r.conflicts).toEqual([]);
    expect(await rows()).toEqual([]);
    expect((await here()).image_url).toBe(A);
  });

  it('the same met by the push: nothing is asked, and the answer brings the address', async () => {
    await client.createElement('character', { id: MARA, name: 'Mara' });
    const engine = engineOf('pause-and-review');
    await engine.syncNow();
    await folder.updateElement(MARA, { image_url: PATH } as Partial<Element>);
    client.__server_mutate('character', MARA, { image_url: A });
    const r = await engine.pushOnce();
    expect(r.conflicts).toEqual([]);
    expect(await rows()).toEqual([]);
    expect(there().image_url).toBe(A);
    expect((await here()).image_url).toBe(A);
  });

  it('a copy with no record of what OnlyWorlds held is adopted, and the address lands with the stamp', async () => {
    await client.createElement('character', { id: MARA, name: 'Mara', image_url: A });
    await folder.createElement('character', { id: MARA, name: 'Mara', image_url: PATH } as Partial<Element>);
    await engineOf().pushOnce();
    expect(await rows()).toEqual([]);
    expect((await here()).image_url).toBe(A);
    expect((await here()).server_updated_at).toBe(there().updated_at);
  });
});

it('an idle world with a path sends nothing, round after round', async () => {
  const engine = await agreed();
  const before = updates().length;
  await engine.syncNow();
  await engine.syncNow();
  expect(updates().length).toBe(before);
});

describe('the world\'s own picture', () => {
  const B = 'https://example.com/b.png';
  const metaHere = async () => (await folder.readWorldMeta()) as unknown as Record<string, unknown>;
  const metaThere = () => client.__get_world_meta_state();
  const patches = () => client.calls.filter(c => c.method === 'patchWorldMeta') as unknown as Array<{ body: Record<string, unknown> }>;
  const reads = () => client.calls.filter(c => c.method === 'getWorldMeta').length;

  it('is never sent, and an idle world sends nothing: no round finds it changed', async () => {
    await folder.writeWorldMeta({ image_url: PATH });
    const engine = engineOf();
    await engine.syncNow();
    await engine.syncNow();
    expect(patches()).toEqual([]);
    // A push round asks only when something here is to be sent.
    const before = reads();
    await folder.createElement('character', { name: 'Oda' });
    await engine.pushOnce();
    expect(reads()).toBe(before);
    expect((await metaHere()).image_url).toBe(PATH);
  });

  it('an address given online stands after another setting is changed here, and comes down', async () => {
    await folder.writeWorldMeta({ image_url: PATH });
    const engine = engineOf('local-wins');
    await engine.syncNow();
    client.__server_mutate_world_meta({ image_url: A });
    await folder.writeWorldMeta({ description: 'The shore' });
    await engine.pushOnce();
    expect(patches().map(p => p.body)).toEqual([{ description: 'The shore' }]);
    expect(metaThere()).toMatchObject({ image_url: A, description: 'The shore' });
    expect(await metaHere()).toMatchObject({ image_url: A, description: 'The shore' });
  });

  it.each(['local-wins', 'pause-and-review'] as const)('a path here over an address, and another address there since: theirs stands and lands, nothing is asked (%s)', async (policy) => {
    client.__server_mutate_world_meta({ image_url: A });
    const engine = engineOf(policy);
    await engine.syncNow();
    await folder.writeWorldMeta({ image_url: PATH });
    client.__server_mutate_world_meta({ image_url: B });
    await engine.syncNow();
    expect(patches()).toEqual([]);
    expect(metaThere().image_url).toBe(B);
    expect((await metaHere()).image_url).toBe(B);
    expect((await folder.readSyncState()).meta_conflicts ?? []).toEqual([]);
  });

  it('a path written over the address both agreed on: the address comes back', async () => {
    client.__server_mutate_world_meta({ image_url: A });
    const engine = engineOf();
    await engine.syncNow();
    await folder.writeWorldMeta({ image_url: PATH });
    await engine.pushOnce();
    expect(patches()).toEqual([]);
    expect(metaThere().image_url).toBe(A);
    expect((await metaHere()).image_url).toBe(A);
  });

  it('an address taken off online leaves the path', async () => {
    client.__server_mutate_world_meta({ image_url: A });
    const engine = engineOf();
    await engine.syncNow();
    await folder.writeWorldMeta({ image_url: PATH });
    client.__server_mutate_world_meta({ image_url: '' });
    await engine.syncNow();
    await engine.syncNow();
    expect(patches()).toEqual([]);
    expect((await metaHere()).image_url).toBe(PATH);
  });

  it('a path served from there is as good as nothing', async () => {
    await folder.writeWorldMeta({ image_url: PATH });
    const engine = engineOf();
    await engine.syncNow();
    client.__server_mutate_world_meta({ image_url: 'media/theirs.png' });
    await engine.syncNow();
    expect((await metaHere()).image_url).toBe(PATH);
    expect(patches()).toEqual([]);
  });

  it('left unsettled at a link, and made a path since: no policy sends it, and the address lands', async () => {
    client.__server_mutate_world_meta({ image_url: A });
    await folder.writeWorldMeta({ image_url: B });
    const engine = engineOf('local-wins');
    await engine.syncNow();
    expect((await folder.readSyncState()).meta_unsettled).toContain('image_url');
    await folder.writeWorldMeta({ image_url: PATH });
    await engine.syncNow();
    expect(patches()).toEqual([]);
    expect(metaThere().image_url).toBe(A);
    expect((await metaHere()).image_url).toBe(A);
    expect((await folder.readSyncState()).meta_unsettled ?? []).toEqual([]);
  });

  it.each(['mine', 'theirs'] as const)('a row from before settled by "%s": nothing is sent, an address lands, and no answer clears the path', async (choice) => {
    const engine = engineOf('pause-and-review');
    await engine.syncNow();
    await folder.writeWorldMeta({ image_url: PATH });
    await folder.updateSyncState(() => ({ meta_conflicts: ['image_url'] }));
    await engine.resolveMetaConflict('image_url', choice);
    expect((await metaHere()).image_url).toBe(PATH);
    expect((await folder.readSyncState()).meta_conflicts).toEqual([]);
    client.__server_mutate_world_meta({ image_url: A });
    await engine.resolveMetaConflict('image_url', choice);
    expect((await metaHere()).image_url).toBe(A);
    expect(patches()).toEqual([]);
    expect(metaThere().image_url).toBe(A);
  });

  it('an address emptied here by the person is taken off online', async () => {
    client.__server_mutate_world_meta({ image_url: A });
    const engine = engineOf();
    await engine.syncNow();
    await folder.writeWorldMeta({ image_url: '' });
    await engine.syncNow();
    expect(patches().map(p => p.body)).toEqual([{ image_url: '' }]);
    expect(metaThere().image_url).toBe('');
  });

  it('a description that begins with the same letters is a description', async () => {
    const engine = engineOf();
    await engine.syncNow();
    await folder.writeWorldMeta({ description: 'media/ is where I keep the drawings' });
    await engine.syncNow();
    expect(metaThere().description).toBe('media/ is where I keep the drawings');
    client.__server_mutate_world_meta({ description: 'media/ has them all' });
    await engine.syncNow();
    expect((await metaHere()).description).toBe('media/ has them all');
  });
});
