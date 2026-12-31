/**
 * A push names the copy it read (`sync-engine.copyRead.test.ts`): its edges. A refusal that is no move, one that comes between
 * a refusal and the second send, a stop, a pull that fails, the same words saved twice, a row that is no longer true.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { MockFolderStore } from '../fixtures/mock-folder-store';
import { FakeOwApiClient } from '../fixtures/fake-ow-client';
import { MonotonicClock } from '../fixtures/monotonic-clock';
import { CHANGED_WHILE_OPEN, SyncEngine } from '../../src/sync/sync-engine';
const ID = '00000000-0000-4000-8000-0000000000e1';
let folder: MockFolderStore, client: FakeOwApiClient, engine: SyncEngine;
const online = () => client.__server_get('character', ID) as any;
const dirty = async () => (await folder.listLocallyChangedSince(null)).map(e => e.id);
const did = () => client.calls.filter(c => c.method !== 'list').map(c => c.method);
const e412 = () => Object.assign(new Error('API Error 412: Precondition Failed'), { status: 412 });
async function edited(policy: any) {
  await client.createElement('character', { id: ID, name: 'Wren', description: 'a sailor' });
  engine = new SyncEngine({ folder, client, policy, onConflict: () => {} });
  await engine.syncNow();
  await folder.updateElement(ID, { description: 'mine' });
  client.calls.length = 0; client.ifMatchSent = [];
}
beforeEach(async () => {
  const clock = new MonotonicClock('2026-01-01T00:00:00.000Z');
  folder = new MockFolderStore(); folder.setClock(clock.next); await folder.open(null);
  client = new FakeOwApiClient(); client.setClock(clock.next); client.__enable_changes();
});
afterEach(() => { engine?.stop(); vi.useRealTimers(); });
/** Every PATCH with If-Match meets a 412 nobody's change caused. */
function proxy412() {
  const real = client.updateElement.bind(client);
  client.updateElement = async (t: any, id: any, b: any, o?: any) => { if (o?.ifMatch !== undefined) { client.calls.push({ method: 'update', type: t, id } as any); throw e412(); } return real(t, id, b, o); };
}
describe('a push that names the copy it read, at its edges', () => {
  it('a refusal nobody\'s change caused is a failure, said, and no round goes on for ever', async () => {
    await edited('local-wins'); vi.useFakeTimers(); proxy412();
    const r = await engine.pushOnce();
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    expect([r.conflicts.length, r.failures.length]).toEqual([0, 1]);
    expect(did().length).toBeLessThan(40);
    expect(await dirty()).toEqual([ID]);
  });
  it('nor is it a row about nothing under review', async () => {
    await edited('pause-and-review'); proxy412();
    const r = await engine.pushOnce();
    expect([r.conflicts.length, r.failures.length, (await engine.listConflicts()).length]).toEqual([0, 1, 0]);
  });
  for (const [kind, says] of [['503', 'theirs'], ['404', undefined], ['422', 'theirs'], ['proposal', 'theirs']] as const) it(`refused, and the second send meets ${kind}: nothing was replaced, and no conflict says so`, async () => {
    await edited('local-wins');
    const real = client.updateElement.bind(client); let n = 0;
    client.updateElement = async (...a: any[]) => {
      n++;
      if (n === 1) client.__server_mutate('character', ID, { description: 'theirs' });
      if (n === 2) {
        if (kind === '503') throw Object.assign(new Error('API Error 503: busy'), { status: 503 });
        if (kind === '404') client.__server_evict('character', ID);
        if (kind === '422') throw Object.assign(new Error('API Error 422: no'), { status: 422 });
        if (kind === 'proposal') client.__propose_writes(true);
      }
      return (real as any)(...a);
    };
    const r = await engine.pushOnce();
    expect([r.pushed.updates, r.conflicts.length, online()?.description]).toEqual([0, 0, says]);
  });
  it('nor does the pull of the same round say so', async () => {
    await edited('local-wins');
    const real = client.updateElement.bind(client); let n = 0;
    client.updateElement = async (...a: any[]) => {
      if (++n === 1) client.__server_mutate('character', ID, { description: 'theirs' });
      if (n === 2) throw Object.assign(new Error('API Error 422: no'), { status: 422 });
      return (real as any)(...a);
    };
    const r = await engine.syncNow();
    expect([r.pushed.updates, r.conflicts.length, r.failures.length, await dirty()]).toEqual([0, 0, 1, [ID]]);
  });
  it('stopped between two sends, it sends no more', async () => {
    await edited('local-wins');
    const real = client.updateElement.bind(client); let n = 0;
    client.updateElement = async (...a: any[]) => { if (++n === 1) { client.__server_mutate('character', ID, { description: 'theirs' }); engine.stop(); } return (real as any)(...a); };
    const r = await engine.pushOnce();
    expect([n, r.pushed.updates, r.conflicts.length, online().description]).toEqual([1, 0, 0, 'theirs']);
  });
  it('it kept moving and then the pull failed: the edit still goes by itself', async () => {
    await edited('local-wins'); vi.useFakeTimers();
    const real = client.updateElement.bind(client); let n = 0;
    client.updateElement = async (...a: any[]) => { if (++n <= 3) client.__server_mutate('character', ID, { description: 'theirs ' + n }); return (real as any)(...a); };
    let boom = true;
    for (const k of ['pullChanges', 'listElements'] as const) {
      const f = (client as any)[k]; if (typeof f !== 'function') continue;
      (client as any)[k] = async (...a: any[]) => { if (boom) throw new TypeError('fetch failed'); return f.apply(client, a); };
    }
    let threw = ''; await engine.syncNow().catch(e => { threw = e.message; });
    boom = false;
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(threw).not.toBe('');
    expect([online().description, await dirty()]).toEqual(['mine', []]);
  });
  it('both saved the same words: nothing to choose', async () => {
    await edited('pause-and-review');
    const real = client.updateElement.bind(client); let n = 0;
    client.updateElement = async (...a: any[]) => { if (++n === 1) client.__server_mutate('character', ID, { description: 'mine' }); return (real as any)(...a); };
    const r = await engine.pushOnce();
    expect([r.conflicts.length, r.pushed.updates]).toEqual([0, 1]);
    await engine.syncNow();
    expect(await engine.listConflicts()).toEqual([]);
  });
  it('Keep this copy, and it changed after the row was drawn: nothing is sent, the row is brought up to date, and the next press sends', async () => {
    await edited('pause-and-review');
    client.__server_mutate('character', ID, { description: 'theirs' });
    await engine.pushOnce();
    client.__server_mutate('character', ID, { name: 'Wren the elder' });
    client.calls.length = 0;
    let err = ''; await engine.resolveConflict(ID, 'overwrite-mine').catch(e => { err = e.message; });
    expect([err, online().name, did()]).toEqual([CHANGED_WHILE_OPEN, 'Wren the elder', ['get']]);
    expect((await engine.listConflicts())[0].fields.sort()).toEqual(['description', 'name']);
    await engine.resolveConflict(ID, 'overwrite-mine');
    expect([online().description, await dirty()]).toEqual(['mine', []]);
  });
});
