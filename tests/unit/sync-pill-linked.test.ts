/**
 * 2026-12-05, R5: the pill says Synced only after a round answered. An idle engine
 * with nothing answered in this window reads Linked; a round in flight reads
 * as before; an answered round reads Synced with its time.
 */
import { describe, it, expect } from 'vitest';
import { mapEngineStateToPill, NO_ROUND_YET_TITLE } from '../../src/tabs/right/right-pane';

describe('the pill before a round answered', () => {
  it('a new engine (idle, nothing answered) reads Linked, never Synced', () => {
    const p = mapEngineStateToPill({ kind: 'idle', last_sync_at: null });
    expect(p.label).toBe('Linked');
    expect(p.title).toBe(NO_ROUND_YET_TITLE);
    expect(p.title).toBe('OnlyWorlds has not answered yet in this window');
    expect(p.dataState).toBe('api');
  });

  it('a round in flight reads as before', () => {
    expect(mapEngineStateToPill({ kind: 'syncing', phase: 'push' }).label).toBe('Saving…');
    expect(mapEngineStateToPill({ kind: 'syncing', phase: 'pull' }).label).toBe('Fetching…');
  });

  it('an answered round reads Synced, with its time', () => {
    const p = mapEngineStateToPill({ kind: 'idle', last_sync_at: new Date().toISOString() });
    expect(p.dataState).toBe('synced');
    expect(p.label).toMatch(/^Synced /);
    expect(p.title).toMatch(/^Last synced /);
  });
});
