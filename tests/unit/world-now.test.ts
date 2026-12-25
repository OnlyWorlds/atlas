/** The world's now has one reader, and a 0 there is no date (the standard's calendar page). */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { patchSlice } from '../../src/core/state';
import { setActiveStore } from '../../src/core/active-store';
import { lensWorld } from '../../src/core/web-lens';
import { NOW_AT_ZERO, worldNowOf } from '../../src/core/world-now';
import { worldNow } from '../../src/tabs/right/map-date-bar';
import { WorldClockModal } from '../../src/ui/world-clock-modal';

const open = (meta: Record<string, unknown>) => patchSlice('active', { worldId: 'w', meta: { id: 'w', name: 'Hollin', ...meta } } as never);
afterEach(() => { document.body.innerHTML = ''; setActiveStore(null as never); patchSlice('active', null as never); });

describe("the world's now", () => {
  it('a whole number other than 0 is one, either side of it; 0, nothing and anything else is none', () => {
    expect([1, -400, 1200].map((n) => worldNowOf({ time_current: n }))).toEqual([1, -400, 1200]);
    expect([0, null, undefined, 2.5, '7', NaN].map((n) => worldNowOf({ time_current: n }))).toEqual([null, null, null, null, null, null]);
    expect([undefined, null, 'x'].map(worldNowOf)).toEqual([null, null, null]);
  });
  it('the map and the lens read it so', () => {
    open({ time_current: 0 }); expect(worldNow()).toBeNull(); expect(lensWorld([]).now).toBeNull();
    open({ time_current: 12 }); expect(worldNow()).toBe(12); expect(lensWorld([]).now).toBe(12);
  });
  it('nobody reads the raw setting as a date: only who writes, carries or compares it names it', () => {
    const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : e.name.endsWith('.ts') ? [join(d, e.name)] : []));
    const named = files('src').filter((f) => /\bmeta\??\.time_current\b/.test(readFileSync(f, 'utf8').replace(/^\s*(\/\/|\*).*$/gm, ''))).map((f) => f.replace(/\\/g, '/')).sort();
    // The export carries it, the map compares it with the last one, the clock window keeps a stored 0.
    expect(named).toEqual(['src/import/export-world.ts', 'src/tabs/right/map-tab.ts', 'src/ui/world-clock-modal.ts']);
  });
});

describe('the clock window over a stored 0', () => {
  const toasts = () => ({ info: vi.fn(), success: vi.fn(), error: vi.fn() });
  const show = (meta: Record<string, unknown>) => {
    open(meta); const wrote: Array<Record<string, unknown>> = []; setActiveStore({ writeWorldMeta: async (p: Record<string, unknown>) => { wrote.push(p); } } as never);
    const t = toasts(); new WorldClockModal(t as never).open(); const field = (n: string) => document.querySelector<HTMLInputElement>(`[data-modal="world-clock"] [name="${n}"]`)!;
    return { t, wrote, field, save: async () => { document.querySelector<HTMLFormElement>('.atlas-worldclock-form')!.dispatchEvent(new Event('submit', { cancelable: true })); await new Promise((r) => setTimeout(r, 0)); } };
  };
  it('shows no now, and saving the unit leaves the 0 as it is', async () => {
    const w = show({ time_current: 0, time_basic_unit: 'year' }); expect(w.field('now').value).toBe('');
    w.field('unit').value = 'day'; await w.save(); expect(w.wrote).toHaveLength(1); expect(w.wrote[0].time_basic_unit).toBe('day'); expect('time_current' in w.wrote[0]).toBe(false);
  });
  it('a now that was there and is emptied is cleared', async () => {
    const w = show({ time_current: 40, time_basic_unit: 'year' }); expect(w.field('now').value).toBe('40');
    w.field('now').value = ''; await w.save(); expect('time_current' in w.wrote[0]).toBe(true); expect(w.wrote[0].time_current).toBeUndefined();
  });
  it('0 typed there is said and not written', async () => {
    const w = show({ time_current: 40, time_basic_unit: 'year' }); w.field('now').value = '0'; await w.save();
    expect(w.wrote).toEqual([]); expect(w.t.info).toHaveBeenCalledWith(NOW_AT_ZERO);
  });
});
