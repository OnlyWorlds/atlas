/**
 * A read-only file met by a real sync round (#2969): the real folder store on
 * the disk (`onDisk: true`), the real engine, keel on MSW. The failure keeps
 * its name, the busy timer never arms for it, the element stays waiting and
 * goes up once the file is writable again. Browser storage (`onDisk: false`)
 * reads the same refusal as busy, as before. A guard for the timer: if
 * `armBusyRetry` read `isFileHeldOrReadOnly` again, the first case reds.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mswServer } from '../setup';
import { statefulV2Handlers } from '../msw-handlers';
import { FakeDirHandle, FakeFileHandle } from '../fixtures/fake-fs';
import { FsFolderStore } from '../../src/store/folder-store-fs';
import { setBusyRetryDelaysForTests } from '../../src/store/fs-utils';
import { OwV2ClientAdapter } from '../../src/sync/ow-v2-client-adapter';
import { SyncEngine } from '../../src/sync/sync-engine';
import { classifyFailure, __resetFailureToasts } from '../../src/sync/sync-failure-copy';

const V2 = 'https://test-ow.local/api/v2';
const j = (v: unknown) => JSON.stringify(v, null, 2) + '\n';
let t = 0;
const clock = () => new Date(Date.UTC(2026, 9, 4, 0, 0, t++)).toISOString();
let adapter: OwV2ClientAdapter;
const engines: SyncEngine[] = [];

// A file set read-only: its open for writing refuses with NoModificationAllowedError, as Chrome's does.
const readOnly = new Set<FakeFileHandle>();
const createWritable = FakeFileHandle.prototype.createWritable;
beforeEach(() => {
  mswServer.use(...statefulV2Handlers({ baseUrl: V2, clock }).handlers);
  adapter = new OwV2ClientAdapter({ apiKey: 'k', apiPin: '1234', baseUrl: V2 });
  __resetFailureToasts();
  setBusyRetryDelaysForTests([0, 0, 0, 0]);
  FakeFileHandle.prototype.createWritable = async function (this: FakeFileHandle, o?: { keepExistingData?: boolean }) {
    if (readOnly.has(this)) {
      const e = new Error('Cannot write to a read-only file.');
      e.name = 'NoModificationAllowedError';
      throw e;
    }
    return createWritable.call(this, o);
  } as typeof createWritable;
});
afterEach(() => {
  FakeFileHandle.prototype.createWritable = createWritable;
  setBusyRetryDelaysForTests(null);
  for (const e of engines.splice(0)) e.stop?.();
  readOnly.clear();
});

function fileAt(root: FakeDirHandle, path: string): FakeFileHandle {
  let cur: unknown = root;
  for (const s of path.split('/')) cur = (cur as { children: Map<string, unknown> }).children.get(s);
  return cur as FakeFileHandle;
}

async function world(onDisk: boolean) {
  const root = new FakeDirHandle('w');
  root.put('world.json', j({ id: 'w1', name: 'W' }));
  root.put('elements/character/.keep', '');
  const store = new FsFolderStore({ clock, tabId: 't', disableHeartbeat: true, forceTakeLock: true, onDisk });
  await store.open(root as unknown as FileSystemDirectoryHandle);
  await store.listElements();
  await store.awaitTidies();
  const engine = new SyncEngine({ folder: store, client: adapter });
  engines.push(engine);
  return { root, store, engine };
}
const charFile = (root: FakeDirHandle) => root.list().find(p => p.startsWith('elements/character/') && !p.endsWith('.keep'))!;
const timerOf = (engine: SyncEngine) => (engine as unknown as { transientRetryTimer: ReturnType<typeof setTimeout> | null }).transientRetryTimer;

describe('a read-only file met by a real sync round', () => {
  it('on the disk: read-only, no timer armed, sent again once writable', async () => {
    const { root, store, engine } = await world(true);
    const el = await store.createElement('character', { name: 'Mira' });
    readOnly.add(fileAt(root, charFile(root)));
    const r = await engine.pushOnce();
    const f = r.failures.find(x => x.element_id === el.id)!;
    expect(f.error_name).toBe('FileReadOnlyError');
    expect(classifyFailure(f)).toBe('file_read_only');
    expect(f.retry_armed).toBeUndefined();
    expect(timerOf(engine)).toBeNull();
    readOnly.clear();
    await engine.pushOnce();
    expect((await store.getElement(el.id))?.server_updated_at).toBeTruthy();
  });

  it('in browser storage: the same refusal stays busy, and the timer arms', async () => {
    const { root, store, engine } = await world(false);
    const el = await store.createElement('character', { name: 'Mira' });
    readOnly.add(fileAt(root, charFile(root)));
    const r = await engine.pushOnce();
    const f = r.failures.find(x => x.element_id === el.id)!;
    expect(classifyFailure(f)).toBe('file_busy');
    expect(f.retry_armed).toBe(true);
  });
});
