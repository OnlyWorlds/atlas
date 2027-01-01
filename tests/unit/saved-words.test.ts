/** Where a text is once it has landed (`src/core/saved-words.ts`): "Saved" alone only where it goes up. */
import { afterEach, expect, it } from 'vitest';
import { savedWords } from '../../src/core/saved-words';
import { getState, patchSlice } from '../../src/core/state';
import { defaultRegistry, type SyncEngineState, type WorldRegistryEntry } from '../../src/core/types';

const W = 'w-saved';
const say = (entry: Record<string, unknown>, activeSync: SyncEngineState | null = null, pin: string | undefined = '1234'): string => {
  patchSlice('registry', { ...defaultRegistry(), ...(pin ? { pin } : {}), worlds: [{ id: W, name: 'W', state: 'local-only', ...entry } as unknown as WorldRegistryEntry] });
  patchSlice('sync', { ...getState().sync, activeSync } as never);
  return savedWords(W);
};
afterEach(() => { patchSlice('registry', defaultRegistry()); patchSlice('sync', { ...getState().sync, activeSync: null } as never); });

const online = { state: 'api-linked', api: { world_id: 'x', key: 'k' } };
const YET = /^Saved in (this browser|its folder), not on onlyworlds\.com yet$/;

it('a world of this computer says where', () => expect(say({})).toMatch(/^Saved in (this browser|its folder)$/));
it('an online one that sends says Saved', () => {
  expect(say(online, { kind: 'idle', last_sync_at: null })).toBe('Saved');
  expect(say(online, { kind: 'syncing', phase: 'push' })).toBe('Saved');
  expect(say(online, { kind: 'paused', reason: 'held', pending_changes: 0, held_for: 'download' })).toBe('Saved');
});
it('one whose PIN is not here yet says that it is not online', () => expect(say(online, null, '')).toMatch(YET));
it('and so does one whose sync has stopped, is paused, or has no network', () => {
  expect(say(online, { kind: 'error', message: 'x', recoverable: false })).toMatch(YET);
  expect(say(online, { kind: 'paused', reason: 'manual', pending_changes: 1 })).toMatch(YET);
  expect(say(online, { kind: 'paused', reason: 'network', pending_changes: 1 })).toMatch(YET);
});
