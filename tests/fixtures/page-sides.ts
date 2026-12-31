/** People who each have a folder and an engine, and one OnlyWorlds: the real store on a fake disk (two or more on one page). */
import { FakeDirHandle } from './fake-fs';
import { FakeOwApiClient } from './fake-ow-client';
import { FsFolderStore } from '../../src/store/folder-store-fs';
import { SyncEngine } from '../../src/sync/sync-engine';
import { PAGE_BASE, type PageBase } from '../../src/core/page-base';
import { toV2WireShape } from '../../src/sync/ow-v2-client-adapter';
import type { Element, ElementType } from '../../src/core/types';

export const ID = '00000000-0000-4000-8000-0000000000f1';
export const page = (...paragraphs: string[]): string => paragraphs.join('\n\n');
export type Policy = 'local-wins' | 'pause-and-review';

let now = 0;
export const tick = (): string => new Date(++now).toISOString();
export let server: FakeOwApiClient;
export let open: Side[] = [];
export const online = (): string => (server.__server_get('narrative', ID) as Record<string, unknown>).story as string;

/** A new OnlyWorlds with nobody on it. */
export function anew(): void {
  for (const side of open) side.engine.stop();
  now = Date.parse('2026-12-31T10:00:00.000Z');
  server = new FakeOwApiClient();
  server.setClock(tick);
  open = [];
}

/** One person's folder, engine and way to OnlyWorlds, which can lose an answer. */
export class Side {
  root = new FakeDirHandle('w');
  store!: FsFolderStore;
  engine!: SyncEngine;
  /** Before the next update reaches OnlyWorlds; its answer is lost where this says so. */
  between: (() => Promise<void> | void) | null = null;
  lose = false;
  updates = 0;
  /** Holds words another tool left with no stamp: they count, and go up, from the next change made here. */
  loose = false;
  constructor(readonly who: string, readonly policy: Policy) {
    this.root.put('world.json', JSON.stringify({ id: who, name: 'W' }));
    this.root.put('elements/narrative/.keep', '');
  }
  async start(): Promise<this> {
    this.engine?.stop();
    this.store = new FsFolderStore({ clock: tick, tabId: `${this.who}${now}`, disableHeartbeat: true, forceTakeLock: true });
    await this.store.open(this.root as unknown as FileSystemDirectoryHandle);
    await this.store.listElements();
    await this.store.awaitTidies();
    const client = new Proxy(server, {
      get: (of, key) => {
        const value = Reflect.get(of, key, of) as unknown;
        if (typeof value !== 'function') return value;
        if (key !== 'updateElement') return (value as (...a: unknown[]) => unknown).bind(of);
        return async (type: ElementType, id: string, body: Record<string, unknown>, opts?: { ifMatch?: number }) => {
          const act = this.between;
          this.between = null;
          await act?.();
          this.updates++;
          const answer = await of.updateElement(type, id, toV2WireShape(body, type, 'update'), opts);
          if (this.lose) { this.lose = false; throw new TypeError('Failed to fetch'); }
          return answer;
        };
      },
    });
    this.engine = new SyncEngine({ folder: this.store, client, policy: this.policy });
    return this;
  }
  path(): string { return this.root.list().find(p => p.startsWith('elements/narrative/') && p.endsWith(`${ID.slice(-8)}.json`))!; }
  file(): Record<string, unknown> { return JSON.parse(this.root.get(this.path())!) as Record<string, unknown>; }
  get story(): string { return this.file().story as string; }
  get base(): PageBase | undefined { return this.file()[PAGE_BASE] as PageBase | undefined; }
  write(story: string, more: Record<string, unknown> = {}): Promise<Element> { this.loose = false; return this.store.updateElement(ID, { story, ...more } as Partial<Element>); }
  /** Another tool writes the file: with the stamp the folder's rule asks for, or without. */
  async outside(story: string, stamped: boolean): Promise<void> {
    this.root.put(this.path(), JSON.stringify({ ...this.file(), story, ...(stamped ? { local_updated_at: tick() } : {}) }));
    this.loose = !stamped;
    await this.store.rescanDisk();
  }
  rows = async () => (await this.store.readSyncState()).conflicts;
}

/** The page on OnlyWorlds and in everybody's folder. */
export async function everybody(story: string, policy: Policy, names: string[]): Promise<Side[]> {
  await server.createElement('narrative', { id: ID, name: 'The inn', subtype: 'page', story });
  open = names.map(who => new Side(who, policy));
  for (const side of open) { await side.start(); await side.engine.syncNow(); }
  return open;
}
