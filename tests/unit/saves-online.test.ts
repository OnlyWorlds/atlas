/**
 * Not online until it saves there (1.125.0, 2026-11-22, R3): one predicate, `waitsOnPin` (linked, writes, no PIN
 * kept), read wherever a person is told their world is held by OnlyWorlds: Home's keep-safe card, the
 * guide's copy dot, the sidebar's chip and cloud. The sync controls and every Make online offer stay on
 * the linked state.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { getState, patchSlice } from '../../src/core/state';
import { defaultRegistry, type Element, type WorldRegistryEntry } from '../../src/core/types';
import { savesOnline, waitsOnPin } from '../../src/core/saves-online';
import { keepSafeCard, KEEPSAFE_THRESHOLD } from '../../src/middle/home-keepsafe';
import { guideDots } from '../../src/core/guide';
import { renderRow, PIN_WAITS_CHIP_TITLE } from '../../src/sidebar/worlds-sidebar';
import { buildKeepSafe } from '../../src/middle/world-home';
import { askWorldPin } from '../../src/ui/world-pin-modal';
import { SEAT_SECRET_MISSING_LINE } from '../../src/core/seat';
import type { ToastManager } from '../../src/ui/toast-manager';

const NOW = Date.parse('2026-11-22T12:00:00.000Z');

function linked(over: Partial<WorldRegistryEntry> = {}): WorldRegistryEntry {
  return {
    id: 'w1', name: 'Tangle ground', state: 'api-linked', where: 'browser',
    api: { world_id: 'srv-1', api_key: 'ow_w_owner' },
    folder: { handle_key: 'world-srv-1', folder_name: 'tangle-ground-srv1-1a2b' },
    created_at: '2026-11-01T00:00:00.000Z',
    ...over,
  };
}
const chars = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `c${i}`, name: `C${i}`, type: 'character', local_updated_at: new Date(NOW).toISOString() }) as unknown as Element);

afterEach(() => patchSlice('registry', defaultRegistry()));

describe('the predicate', () => {
  it('linked, writes, no PIN kept: waits; a PIN kept, a read key, a local world: does not', () => {
    const reg = defaultRegistry();
    expect(waitsOnPin(linked(), reg)).toBe(true);
    expect(savesOnline(linked(), reg)).toBe(false);
    expect(waitsOnPin(linked(), { ...reg, pin: '1234' })).toBe(false);
    expect(savesOnline(linked(), { ...reg, pin: '1234' })).toBe(true);
    expect(waitsOnPin(linked({ api: { world_id: 'srv-1', api_key: 'ow_r_x', read_only: true } }), reg)).toBe(false);
    expect(waitsOnPin(linked({ state: 'local-only', api: undefined }), reg)).toBe(false);
    // A seat waits on its own secret, never the account PIN.
    expect(waitsOnPin(linked({ api: { world_id: 'srv-1', api_key: 'ow_s_k', seat: {}, seat_secret: undefined } }), { ...reg, pin: '1234' })).toBe(true);
  });
});

describe('Home\'s keep-safe card', () => {
  /** As a pull leaves it: the server's stamp as its own. */
  const pulled = (n: number): Element[] => chars(n).map(e => ({ ...e, local_updated_at: '2026-11-20T10:00:00.000Z', server_updated_at: '2026-11-20T10:00:00.000Z' }) as Element);
  const pin = { entry: linked(), loading: false, now: NOW, waitsOnPin: true };

  it('a world brought from one\'s account asks nothing while nothing is changed here, however large; the first change does', () => {
    expect(keepSafeCard({ ...pin, elements: pulled(KEEPSAFE_THRESHOLD) })).toBeNull();
    expect(keepSafeCard({ ...pin, elements: pulled(1), strand: { story: null, whole: true } })).toBeNull();
    expect(keepSafeCard({ ...pin, elements: [...pulled(1), ...chars(1).map(e => ({ ...e, id: 'mine' }) as Element)] })).toEqual({ reduced: 'pin' });
    const edited = pulled(1).map(e => ({ ...e, local_updated_at: '2026-11-21T10:00:00.000Z' }) as Element);
    expect(keepSafeCard({ ...pin, elements: edited })).toEqual({ reduced: 'pin' });
  });

  it('notes, aliases and a picture of this computer go up with no sync: they are named as in any world online', () => {
    const clean = pulled(KEEPSAFE_THRESHOLD);
    expect(keepSafeCard({ ...pin, entry: linked({ notes: 'The mill burned twice.' }), elements: clean })).toEqual({ reduced: 'online' });
    expect(keepSafeCard({ ...pin, entry: linked({ notes: '  ' }), elements: clean })).toBeNull();
    expect(keepSafeCard({ ...pin, elements: [{ ...clean[0], atlas_aliases: ['Jon'] } as Element, ...clean.slice(1)] })).toEqual({ reduced: 'online' });
    expect(keepSafeCard({ ...pin, elements: [{ ...clean[0], atlas_aliases: [] } as Element, ...clean.slice(1)] })).toBeNull();
    // A page as the download itself leaves it, with sync's own note of what it held.
    const page = { ...clean[0], type: 'narrative', subtype: 'page', story: '# The mill', atlas_baseline_unknown: { at: '2026-11-20T10:00:00.000Z', sum: 'x' } } as unknown as Element;
    expect(keepSafeCard({ ...pin, elements: [page, ...clean.slice(1)] })).toBeNull();
  });

  it('with the PIN it is one online, and never one that lives only here', () => {
    expect(keepSafeCard({ ...pin, elements: pulled(KEEPSAFE_THRESHOLD), waitsOnPin: false })).toEqual({ reduced: 'online' });
  });

  it('says what is here alone, and Add PIN is its first press', () => {
    const own = linked();
    patchSlice('registry', { ...defaultRegistry(), worlds: [own] });
    patchSlice('active', { worldId: own.id, meta: { name: own.name } } as never);
    const card = buildKeepSafe(own.id, chars(1), {} as never)!;
    expect(card.querySelector('h2')!.textContent).toBe('This world is on onlyworlds.com');
    expect(card.querySelector('.atlas-home-onboarding-copy')!.textContent).toBe('What you change here stays in this browser for now. Add your account PIN, and the elements you change go there too. A download holds everything.');
    expect([...card.querySelectorAll('.atlas-home-keepsafe-actions button')].map(x => [x.textContent, x.className])[0]).toEqual(['Add PIN', 'atlas-btn-primary']);
    expect(card.querySelectorAll('.atlas-btn-primary')).toHaveLength(1);
    expect(buildKeepSafe(own.id, pulled(40), {} as never)).toBeNull();
    // With the PIN given, a large one begins with what is safe too, and then names what is only here.
    patchSlice('registry', { ...defaultRegistry(), pin: '1234', worlds: [own] });
    const online = buildKeepSafe(own.id, pulled(40), {} as never)!;
    expect(online.querySelector('h2')!.textContent).toBe('This world is on onlyworlds.com');
    expect(online.querySelector('.atlas-home-onboarding-copy')!.textContent).toContain('What Atlas keeps beside them is only here: how its pages are laid out, aliases, notes');
    patchSlice('active', null as never);
  });
});

describe('the guide\'s copy dot', () => {
  it('dark for a browser world waiting on the PIN once something is changed here; lit before, and once a PIN is kept', () => {
    patchSlice('registry', { ...defaultRegistry(), worlds: [linked()] });
    expect(guideDots(chars(1), linked()).copy).toBe(false);
    expect(guideDots([], linked()).copy).toBe(true);
    patchSlice('registry', { ...defaultRegistry(), pin: '1234', worlds: [linked()] });
    expect(guideDots([], linked()).copy).toBe(true);
  });
});

describe('the sidebar\'s row', () => {
  it('waiting on the PIN: its place for an icon and a chip that says it does not save yet; its sync controls stay', () => {
    patchSlice('registry', { ...defaultRegistry(), worlds: [linked()] });
    const waiting = renderRow(linked(), false, false, false);
    expect(waiting).toContain('>no PIN<');
    expect(waiting).toContain(PIN_WAITS_CHIP_TITLE.replace(/'/g, '&#39;').slice(0, 20));
    expect(waiting).not.toContain('>online<');
    expect(waiting).toMatch(/data-role="refresh-world"[^>]*>\s*<span class="material-symbols-outlined">web<\/span>/);
    expect(waiting).toContain('data-role="toggle-paused"');
    patchSlice('registry', { ...getState().registry, pin: '1234' });
    const saving = renderRow(linked(), false, false, false);
    expect(saving).toContain('>online<');
    expect(saving).toMatch(/<span class="material-symbols-outlined">cloud<\/span>/);
  });
});

describe('a seat that lost its secret waits on its secret, never the account PIN (1.125.0 round 2)', () => {
  const seat = () => linked({ api: { world_id: 'srv-1', api_key: 'ow_w_seatkey', seat: { role: 'narrator' } } });

  it('the chip says not syncing in a seat\'s words, and offers no account PIN', () => {
    patchSlice('registry', { ...defaultRegistry(), pin: '1234', worlds: [seat()] });
    const row = renderRow(seat(), false, false, false);
    expect(row).toContain('>not syncing<');
    expect(row).not.toContain('>no PIN<');
    expect(row).not.toContain('Account PIN');
    expect(row).toContain(SEAT_SECRET_MISSING_LINE.slice(0, 30));
  });

  it('Home\'s card offers no Add PIN, and the dialog never opens for it', async () => {
    const entry = seat();
    patchSlice('registry', { ...defaultRegistry(), pin: '1234', worlds: [entry] });
    patchSlice('active', { worldId: entry.id, meta: { name: entry.name } } as never);
    const said: string[] = [];
    const toasts = { info: (m: string) => { said.push(m); }, error() {}, success() {}, show() {} } as unknown as ToastManager;
    const card = buildKeepSafe(entry.id, chars(KEEPSAFE_THRESHOLD), toasts);
    expect(card).not.toBeNull();
    expect(card!.querySelector('[data-action="keepsafe-add-pin"]')).toBeNull();
    askWorldPin(toasts);
    expect(document.querySelector('[data-modal="world-pin"]')).toBeNull();
    expect(said).toEqual([SEAT_SECRET_MISSING_LINE]);
    // Control: the same world as an owner's offers it.
    const own = linked();
    patchSlice('registry', { ...defaultRegistry(), worlds: [own] });
    expect(buildKeepSafe(own.id, chars(KEEPSAFE_THRESHOLD), toasts)!.querySelector('[data-action="keepsafe-add-pin"]')).not.toBeNull();
    patchSlice('active', null as never);
  });
});
