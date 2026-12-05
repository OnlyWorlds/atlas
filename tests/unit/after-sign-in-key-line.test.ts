/**
 * 2026-12-05, R4's after-sign-in line: a sign-in that returns to a page whose open
 * world stopped on a revoked key (the desktop app keeps its page) mends
 * nothing by itself; it says "{World}'s sync is still paused: make it a new
 * key." after its own "Signed in as", with Make a new key, the same press as
 * Settings, This world. A world paused by the person, a seat world, a world
 * not on OnlyWorlds, or an engine that met no refusal (the web's fresh page):
 * no line.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  engine: null as null | { authRefusal(): string | null },
  worldId: null as string | null,
  pressed: [] as string[],
}));

vi.mock('../../src/sync/sync-attach', () => ({
  getCurrentSyncEngine: () => h.engine,
  getCurrentSyncWorldId: () => h.worldId,
}));
vi.mock('../../src/ui/make-key-press', () => ({
  pressMakeNewKey: async (id: string) => { h.pressed.push(id); },
}));
vi.mock('../../src/ui/person-join-modal', () => ({ resumeJoinAfterSignIn: async () => true }));
vi.mock('../../src/setup/open-door', () => ({ dropHeldOpen: () => {}, resumeOpenAfterSignIn: async () => false }));

import { getState, patchSlice } from '../../src/core/state';
import { defaultRegistry, type WorldRegistryEntry } from '../../src/core/types';
import { keepSignIn } from '../../src/sync/after-sign-in';
import type { ToastManager } from '../../src/ui/toast-manager';

const TOKEN = 'ow_a_' + 'N'.repeat(40);

function world(extra: Partial<WorldRegistryEntry> = {}): WorldRegistryEntry {
  return {
    id: 'local-1', name: 'Kessel', state: 'api-linked',
    api: { world_id: 'srv-1', api_key: 'ow_w_' + 'a'.repeat(32) },
    folder: { handle_key: 'k', folder_name: 'kessel' }, created_at: 'x', ...extra,
  } as WorldRegistryEntry;
}

function fakeToasts() {
  const calls: Array<{ kind: string; line: string; actions?: Array<{ label: string; run: () => unknown }> }> = [];
  return {
    calls,
    t: {
      show: (line: string, _type: string, _d: number, o?: { actions?: Array<{ label: string; run: () => unknown }> }) => calls.push({ kind: 'show', line, actions: o?.actions }),
      success: (line: string) => calls.push({ kind: 'success', line }),
      info: (line: string) => calls.push({ kind: 'info', line }),
      error: (line: string) => calls.push({ kind: 'error', line }),
      dismiss: () => {},
    } as unknown as ToastManager,
  };
}

function open(w: WorldRegistryEntry, refusal: string | null): void {
  localStorage.clear();
  patchSlice('registry', { ...defaultRegistry(), account_username: 'wren', worlds: [w] });
  patchSlice('active', { worldId: w.id, meta: { id: 'srv-1', name: w.name }, opened: true } as never);
  h.worldId = w.id;
  h.engine = { authRefusal: () => refusal };
}

beforeEach(() => { h.pressed.length = 0; });
afterEach(() => { patchSlice('active', null as never); h.engine = null; h.worldId = null; });

describe('after a sign-in, a world still paused for its revoked key', () => {
  it('the line comes after "Signed in as", with Make a new key, the Settings press', async () => {
    open(world(), 'key_revoked');
    const { calls, t } = fakeToasts();
    await keepSignIn(TOKEN, 'wren', t, null);
    expect(calls[0]).toEqual({ kind: 'success', line: 'Signed in as wren' });
    expect(calls[1].line).toBe('Kessel\'s sync is still paused: make a new key for it.');
    expect(calls[1].actions?.map(a => a.label)).toEqual(['Make a new key']);
    await calls[1].actions![0].run();
    expect(h.pressed).toEqual(['local-1']);
    // Nothing was mended by itself.
    expect(getState().registry.worlds[0].api!.api_key).toBe('ow_w_' + 'a'.repeat(32));
  });

  it('the web\'s fresh page (an engine that met no refusal): no line', async () => {
    open(world(), null);
    const { calls, t } = fakeToasts();
    await keepSignIn(TOKEN, 'wren', t, null);
    expect(calls.map(c => c.line)).toEqual(['Signed in as wren']);
  });

  it('a world paused by the person, a seat world, a world not on OnlyWorlds: no line', async () => {
    for (const w of [
      world({ sync_paused: true }),
      world({ api: { world_id: 'srv-1', api_key: 'ow_w_' + 'a'.repeat(32), seat: { id: 's', role: 'contributor' } } as never }),
      world({ state: 'local-only', api: undefined }),
    ]) {
      open(w, 'key_revoked');
      const { calls, t } = fakeToasts();
      await keepSignIn(TOKEN, 'wren', t, null);
      expect(calls.map(c => c.line)).toEqual(['Signed in as wren']);
    }
  });

  it('a PIN or unknown-key refusal: no line (a new key is not what a sign-in brings)', async () => {
    for (const r of ['pin', 'key_unknown']) {
      open(world(), r);
      const { calls, t } = fakeToasts();
      await keepSignIn(TOKEN, 'wren', t, null);
      expect(calls.map(c => c.line)).toEqual(['Signed in as wren']);
    }
  });
});
