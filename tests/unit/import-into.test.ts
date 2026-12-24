/**
 * Import with no world open offers the worlds a person has (1.129.0): who is listed, in which order, and
 * that the press opens a world and imports nothing by itself.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Element, WorldRegistryEntry, WorldsRegistry } from '../../src/core/types';

const opens = vi.hoisted(() => ({ asked: [] as string[], answer: (_id: string): Promise<boolean> => Promise.resolve(false) }));
vi.mock('../../src/sidebar/worlds-sidebar', () => ({ activateWorld: (id: string) => { opens.asked.push(id); return opens.answer(id); } }));

import { worldsToAddTo } from '../../src/middle/import-into';
import { mountImportRoom } from '../../src/middle/import-room';
import { DEMO_WORLD_ID } from '../../src/core/moppetopia';
import { getState, patchSlice } from '../../src/core/state';
import { ToastManager } from '../../src/ui/toast-manager';

const w = (id: string, opened: string | undefined, extra: Record<string, unknown> = {}): WorldRegistryEntry =>
  ({ id, name: `World ${id}`, state: 'local-only', created_at: '2026-01-01T00:00:00Z', ...(opened ? { last_opened_at: opened } : {}), ...extra }) as unknown as WorldRegistryEntry;
const reg = (...worlds: WorldRegistryEntry[]): WorldsRegistry => ({ ...getState().registry, worlds });

describe('which worlds take an import, and in which order', () => {
  it('the last opened first, one never opened last', () => {
    expect(worldsToAddTo(reg(w('a', undefined), w('b', '2026-12-01T10:00:00Z'), w('c', '2026-12-20T10:00:00Z'))).map(x => x.id)).toEqual(['c', 'b', 'a']);
  });

  it('never one only viewed, the tour\'s, Moppetopia, one the browser cleared, or somebody else\'s; an owner\'s online world is the twin', () => {
    const at = '2026-12-20T10:00:00Z';
    const online = (extra: Record<string, unknown>) => ({ state: 'api-linked', api: { world_id: 's', api_key: 'ow_w_x', ...extra } });
    expect(worldsToAddTo(reg(
      w('read', at, online({ api_key: 'ow_r_x', read_only: true })),
      w('copy', at, { copy_of: { world_id: 'x' } }),
      w('tour', at, { demo: true }),
      w('moppetopia', at, { folder: { handle_key: `world-${DEMO_WORLD_ID}` } }),
      w('cleared', at, { cleared_at: at }),
      w('theirs', at, online({ member_role: 'contributor' })),
      w('mine', at, online({ member_role: 'owner' })),
    )).map(x => x.id)).toEqual(['mine']);
  });
});

describe('the review with no world open', () => {
  let room: HTMLElement;
  let unmount: () => void = () => {};
  const mount = (): void => {
    room = document.createElement('div');
    document.body.replaceChildren(room);
    unmount = mountImportRoom(room, new ToastManager());
  };
  const load = (payload: unknown): void => {
    room.querySelector<HTMLTextAreaElement>('[data-role="paste"]')!.value = JSON.stringify(payload);
    room.querySelector<HTMLElement>('[data-action="load"]')!.click();
  };
  const offered = () => [...room.querySelectorAll('[data-action="add-into"]')].map(b => b.textContent);
  const modes = () => [...room.querySelectorAll<HTMLInputElement>('input[name="imp-mode"]')].map(i => `${i.checked ? '(x) ' : ''}${i.value}`);
  const main = () => room.querySelector<HTMLButtonElement>('[data-action="import"]')!;
  const PART_TWO = { Character: [{ name: 'Ada Reed', background: 'Ferryman.' }, { name: 'Bram Tolley' }] };
  const worlds = ['1', '2', '3', '4', '5'].map(n => w(n, `2026-12-0${n}T10:00:00Z`));

  beforeEach(() => {
    opens.asked = [];
    window.location.hash = '#/import';
    patchSlice('registry', reg(...worlds) as never);
    patchSlice('active', null as never);
    patchSlice('data', { elements: [], loading: false } as never);
  });
  afterEach(() => { window.location.hash = ''; unmount(); document.body.innerHTML = ''; patchSlice('active', null as never); patchSlice('registry', reg() as never); });

  it('three by name under a new one, which stays chosen, and how many more; none open to offer, no line', () => {
    mount();
    load(PART_TWO);
    expect(offered()).toEqual(['World 5', 'World 4', 'World 3']);
    expect(room.querySelector('[data-role="add-into"]')!.textContent).toContain('Or add it to a world you have');
    expect(room.querySelector('[data-role="add-into"]')!.textContent).toContain('and 2 more in the sidebar');
    expect(modes()).toEqual(['(x) new']);
    // A full world whose id nobody here has gets the offer too; one whose id is here has its own.
    load({ format: 'onlyworlds-world-export', world: { id: 'nobody', name: 'Elsewhere' }, elements: { character: [{ id: '00000000-0000-4000-8000-000000000009', name: 'Zed' }] } });
    expect(offered()).toHaveLength(3);
    patchSlice('registry', reg() as never);
    load(PART_TWO);
    expect(offered()).toEqual([]);
  });

  it('the press opens the world, and the import comes back as a merge into it, the name typed and nothing imported', async () => {
    let land!: (ok: boolean) => void;
    opens.answer = () => new Promise(r => { land = r; });
    mount();
    load({ World: { name: 'Another name' }, ...PART_TWO });
    const name = room.querySelector<HTMLInputElement>('[data-role="world-name"]')!;
    name.value = 'Part two';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    room.querySelector<HTMLButtonElement>('[data-world="4"]')!.click();
    expect(opens.asked).toEqual(['4']);
    // While it opens nothing else can be pressed.
    expect([...room.querySelectorAll<HTMLButtonElement>('[data-action="add-into"]')].every(b => b.disabled)).toBe(true);
    expect(main().disabled).toBe(true);
    // The switch: the address, then the room again for the world that is open now, still being read.
    window.location.hash = '#/w/4/import';
    unmount();
    patchSlice('active', { worldId: '4', meta: { id: '4', name: 'World 4' } } as never);
    patchSlice('data', { elements: [], loading: true } as never);
    mount();
    expect(modes()).toContain('(x) merge');
    expect(main().disabled).toBe(true);
    const held = [{ id: '00000000-0000-4000-8000-000000000001', type: 'character', name: 'Ada Reed', background: 'Miller.' }] as unknown as Element[];
    patchSlice('data', { elements: held, loading: false } as never);
    land(true);
    await Promise.resolve();
    expect(main().disabled).toBe(false);
    expect(main().textContent!.trim()).toBe('Merge into World 4');
    expect(getState().data.elements).toBe(held);
    room.querySelector<HTMLInputElement>('input[name="imp-mode"][value="new"]')!.click();
    expect(room.querySelector<HTMLInputElement>('[data-role="world-name"]')!.value).toBe('Part two');
  });

  it('what the press chose is forgotten when anything else is loaded: another world stays one of its own', async () => {
    let land!: (ok: boolean) => void;
    opens.answer = () => new Promise(r => { land = r; });
    const elsewhere = { format: 'onlyworlds-world-export', world: { id: 'nobody', name: 'Elsewhere' }, elements: { character: [{ id: '00000000-0000-4000-8000-000000000009', name: 'Zed' }] } };
    mount();
    load(PART_TWO);
    room.querySelector<HTMLButtonElement>('[data-world="4"]')!.click();
    window.location.hash = '#/w/4/import';
    unmount();
    patchSlice('active', { worldId: '4', meta: { id: '4', name: 'World 4' } } as never);
    mount();
    land(true);
    await Promise.resolve();
    expect(modes()).toContain('(x) merge');
    load(elsewhere);
    expect(modes()).toContain('(x) new');
    expect(main().textContent!.trim()).toBe('Create world');
  });

  it('loaded while the world still opens: forgotten too, and nothing can be pressed until it has', async () => {
    let land!: (ok: boolean) => void;
    opens.answer = () => new Promise(r => { land = r; });
    mount();
    load(PART_TWO);
    room.querySelector<HTMLButtonElement>('[data-world="4"]')!.click();
    load({ World: { name: 'Elsewhere' }, Character: [{ name: 'Zed' }] });
    expect(main().disabled).toBe(true);
    window.location.hash = '#/w/4/import';
    unmount();
    patchSlice('active', { worldId: '4', meta: { id: '4', name: 'World 4' } } as never);
    mount();
    land(true);
    await Promise.resolve();
    expect(modes()).toContain('(x) new');
    expect(main().disabled).toBe(false);
  });

  it('a world that does not open leaves the review as it was, in the room as it is by then', async () => {
    let land!: (ok: boolean) => void;
    opens.answer = () => new Promise(r => { land = r; });
    mount();
    load(PART_TWO);
    room.querySelector<HTMLButtonElement>('[data-world="5"]')!.click();
    unmount();
    mount();
    land(false);
    await new Promise(r => setTimeout(r, 0));
    expect(modes()).toEqual(['(x) new']);
    expect([...room.querySelectorAll<HTMLButtonElement>('[data-action="add-into"]')].some(b => b.disabled)).toBe(false);
    expect(main().disabled).toBe(false);
  });
});
