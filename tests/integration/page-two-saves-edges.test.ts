/**
 * Where two rules of one push meet: a page both changed is laid together (`page-two-saves.test.ts`), and a refused send
 * that then fails tells no conflict (`sync-engine.copyRead-edges.test.ts`).
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { MockFolderStore } from '../fixtures/mock-folder-store';
import { FakeOwApiClient } from '../fixtures/fake-ow-client';
import { MonotonicClock } from '../fixtures/monotonic-clock';
import { CHANGED_WHILE_OPEN, SyncEngine } from '../../src/sync/sync-engine';
import type { Element } from '../../src/core/types';

const ID = '00000000-0000-4000-8000-0000000000e2';
const page = (...paragraphs: string[]): string => paragraphs.join('\n\n');
const [A, B] = ['The inn stands.', 'The road is wet.'];
type Policy = 'local-wins' | 'pause-and-review';
const POLICIES: Policy[] = ['local-wins', 'pause-and-review'];
const refusal = (status: number): Error => Object.assign(new Error(`API Error ${status}: no`), { status });

let folder: MockFolderStore;
let client: FakeOwApiClient;
let engine: SyncEngine;
const online = (): string => client.__server_get('narrative', ID)!.story as string;
const theirs = (story: string): void => client.__server_mutate('narrative', ID, { story });
const file = async (): Promise<Element & { story?: string }> => (await folder.getElement(ID))!;
const dirty = async (): Promise<string[]> => (await folder.listLocallyChangedSince(null)).map(e => e.id);

/** The page on both sides; then they add a line there and I change the first paragraph here. */
async function bothChanged(policy: Policy): Promise<void> {
  await client.createElement('narrative', { id: ID, name: 'The inn', subtype: 'page', story: page(A, B) });
  engine = new SyncEngine({ folder, client, policy });
  await engine.syncNow();
  theirs(page(A, B, 'Theirs.'));
  await folder.updateElement(ID, { story: page(`${A} Mine.`, B) } as Partial<Element>);
}
/** Before each send, by its number: what somebody else does, or what is thrown instead. */
function beforeSend(act: (n: number) => void): () => number {
  const real = client.updateElement.bind(client);
  let n = 0;
  client.updateElement = async (...args) => { act(++n); return real(...args); };
  return () => n;
}

beforeEach(async () => {
  const clock = new MonotonicClock('2026-01-01T00:00:00.000Z');
  folder = new MockFolderStore();
  folder.setClock(clock.next);
  await folder.open(null);
  client = new FakeOwApiClient();
  client.setClock(clock.next);
  client.__enable_changes();
});
afterEach(() => { engine?.stop(); });

for (const policy of POLICIES) describe(`a page laid together, and its send (${policy})`, () => {
  it('refused, laid again, and then it fails: no conflict in the push or the pull of the round, and nobody\'s words are gone', async () => {
    await bothChanged(policy);
    const sends = beforeSend(n => {
      if (n === 1) theirs(page(A, `${B} Again.`, 'Theirs.'));
      if (n === 2) throw refusal(422);
    });
    const r = await engine.syncNow();
    const whole = page(`${A} Mine.`, `${B} Again.`, 'Theirs.');
    expect([sends(), r.pushed.updates, r.conflicts, r.failures.length]).toEqual([2, 0, [], 1]);
    expect([(await file()).story, await dirty(), await engine.listConflicts()]).toEqual([whole, [ID], []]);
    await engine.syncNow();
    expect([online(), await dirty()]).toEqual([whole, []]);
  });

  it('refused at the very counter it sent: a failure, with both texts here, and the next push sends them once', async () => {
    await bothChanged(policy);
    beforeSend(n => { if (n === 1) throw refusal(412); });
    const r = await engine.pushOnce();
    const whole = page(`${A} Mine.`, B, 'Theirs.');
    expect([r.conflicts, r.failures.length, (await file()).story]).toEqual([[], 1, whole]);
    expect((await engine.pushOnce()).both_texts_ids).toBeUndefined();
    expect([online(), await dirty()]).toEqual([whole, []]);
  });

  it('it lands, and what somebody saves before the pull of the same round still comes down', async () => {
    await bothChanged(policy);
    const pull = client.pullChanges!.bind(client);
    let once = true;
    client.pullChanges = async (...args) => { if (once) { once = false; theirs(`${online()}\n\nLater.`); } return pull(...args); };
    const r = await engine.syncNow();
    expect([r.pushed.updates, r.pulled.updates, r.conflicts]).toEqual([1, 1, []]);
    expect((await file()).story).toBe(page(`${A} Mine.`, B, 'Theirs.', 'Later.'));
  });

  it('a sync stopped as it reads their copy lays nothing', async () => {
    await bothChanged(policy);
    const before = await file();
    const read = client.getElement.bind(client);
    client.getElement = async (...args) => { const r = await read(...args); engine.stop(); return r; };
    const sends = beforeSend(() => undefined);
    const r = await engine.pushOnce();
    expect([await file(), sends(), r.conflicts]).toEqual([before, 0, []]);
  });
});

describe('under review', () => {
  it('Keep this copy on a page that changed since its row was drawn sends nothing; the next push lays it together and the row goes', async () => {
    await bothChanged('pause-and-review');
    client.__server_mutate('narrative', ID, { name: 'The old inn' });
    await engine.pushOnce();
    expect(await engine.listConflicts()).toHaveLength(1);
    client.__server_mutate('narrative', ID, { name: 'The inn' });
    await expect(engine.resolveConflict(ID, 'overwrite-mine')).rejects.toThrow(CHANGED_WHILE_OPEN);
    expect(online()).toBe(page(A, B, 'Theirs.'));
    await engine.pushOnce();
    expect([online(), await engine.listConflicts()]).toEqual([page(`${A} Mine.`, B, 'Theirs.'), []]);
  });

  it('what is no page, refused three times by somebody saving the same words, gets no row about nothing', async () => {
    await client.createElement('narrative', { id: ID, name: 'The inn', subtype: 'scene', story: page(A, B) });
    engine = new SyncEngine({ folder, client, policy: 'pause-and-review' });
    await engine.syncNow();
    const mine = page(A, B, 'The same.');
    await folder.updateElement(ID, { story: mine } as Partial<Element>);
    const sends = beforeSend(n => { if (n <= 3) theirs(mine); });
    const r = await engine.pushOnce();
    expect([sends(), r.conflicts, r.failures, await engine.listConflicts()]).toEqual([3, [], [], []]);
    expect(await dirty()).toEqual([ID]);
  });
});
