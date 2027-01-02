/** Coming back by the bare address (Atlas 1.182.0): where it leads, and what is no place to come back to. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isBareAddress, lastPlace, markOpening, neverEnded, noteAgain, noteLastPlace, noteOpened, placeIsGone, placeOf, placeToReturnTo, resetLastPlaceForTests, returnToLastPlace,
} from '../../src/core/last-place';
import { captureOpenWorld, takePendingOpen } from '../../src/core/open-capture';
import { REGISTRY_STORAGE_KEY } from '../../src/core/constants';
import { parseHash } from '../../src/core/router';
import type { WorldRegistryEntry, WorldsRegistry } from '../../src/core/types';

const row = (id: string, more: Partial<WorldRegistryEntry> = {}): WorldRegistryEntry =>
  ({ id, name: id, state: 'local-only', where: 'browser', folder: { handle_key: '', folder_name: id }, ...more }) as WorldRegistryEntry;
const reg = (worlds: WorldRegistryEntry[], open?: string): WorldsRegistry => ({ worlds, active_world_id: open }) as unknown as WorldsRegistry;
const at = (worldId: string, rest = ''): { worldId: string; hash: string } => ({ worldId, hash: `#/w/${worldId}${rest}` });

/** The list as this browser keeps it: a world that is not on it has no place. */
const listed = (): void => localStorage.setItem(REGISTRY_STORAGE_KEY, JSON.stringify({ worlds: [row('a'), row('b'), row('t')] }));

beforeEach(() => { localStorage.clear(); listed(); resetLastPlaceForTests(); history.replaceState(null, '', '#/'); takePendingOpen(); });

describe('where the bare address leads', () => {
  it('goes to the page somebody left off on', () => {
    expect(placeToReturnTo(reg([row('a'), row('b')], 'b'), at('b', '/element/e1'))).toBe('#/w/b/element/e1');
  });
  it('goes to Home where a question was left for next time, for that is where it stands', () => {
    const b = row('b', { find_out: { text: 'Who is the fourth?', at: '' } } as Partial<WorldRegistryEntry>);
    expect(placeToReturnTo(reg([b]), at('b', '/element/e1'))).toBe('#/w/b');
  });
  it('takes the list\'s own last world where no place was kept, from its Home', () => {
    expect(placeToReturnTo(reg([row('a'), row('b')], 'a'), null)).toBe('#/w/a');
    expect(placeToReturnTo(reg([row('a')], 'a'), at('taken-off', '/element/e1'))).toBe('#/w/a');
  });
  it('leaves the list where there is nothing to go on with', () => {
    expect(placeToReturnTo(reg([]), null)).toBeNull();
    expect(placeToReturnTo(reg([row('a')]), null)).toBeNull();
    expect(placeToReturnTo(reg([row('a', { cleared_at: '2027-01-01' })], 'a'), at('a'))).toBeNull();
    expect(placeToReturnTo(reg([row('tour', { demo: true })], 'tour'), at('tour'))).toBeNull();
  });
});

describe('what is kept', () => {
  const place = (hash: string): string | null => placeOf(parseHash(hash), 'a');
  it('is every page of the world, and never Settings, the Data room or another world', () => {
    for (const h of ['#/w/a', '#/w/a/element/e', '#/w/a/map/m', '#/w/a/map/m/element/e', '#/w/a/writing/n', '#/w/a/timeline/e', '#/w/a/knowledge/k', '#/w/a/knowledge/knower/c', '#/w/a/share/p']) expect(place(h)).toBe(h);
    for (const h of ['#/w/a/settings/world', '#/settings', '#/w/a/import', '#/w/b/element/e']) expect(place(h)).toBeNull();
    expect(place('#/')).toBe('#/w/a');
    expect(place('#/w/a/knowledge/new')).toBe('#/w/a/knowledge');
  });
  it('keeps the page before Settings, and nothing for the tour', () => {
    noteLastPlace(row('a'), '#/w/a/element/e');
    noteLastPlace(row('a'), '#/w/a/settings/world');
    expect(lastPlace()).toEqual(at('a', '/element/e'));
    noteLastPlace(row('b'), '#/w/b/settings/world');
    expect(lastPlace()).toEqual(at('b'));
    noteLastPlace(row('t', { demo: true }), '#/w/t');
    expect(lastPlace()).toEqual(at('b'));
  });
  it('reads anything else as none', () => {
    for (const s of ['{', '7', '{"worldId":"a","hash":"#/settings"}', '{"worldId":"a","hash":"#/w/b"}']) {
      localStorage.setItem('atlas_last_place_v1', s);
      expect(lastPlace()).toBeNull();
    }
  });
});

describe('at the start', () => {
  const r = reg([row('a')], 'a');
  it('puts the place where the bare address stood', () => {
    noteLastPlace(row('a'), '#/w/a/element/e');
    expect(returnToLastPlace(r)).toBe('a');
    expect(window.location.hash).toBe('#/w/a/element/e');
  });
  it('leaves every address that says something, and a link already taken out of it', () => {
    for (const h of ['#/settings', '#/start', '#/demo', '#/w/b']) {
      history.replaceState(null, '', h);
      expect(returnToLastPlace(r)).toBeNull();
      expect(window.location.hash).toBe(h);
    }
    history.replaceState(null, '', '#/open/0695db52-5433-7332-8000-db7fe10da375');
    captureOpenWorld();
    expect(isBareAddress(window.location.hash)).toBe(true);
    expect(returnToLastPlace(r)).toBeNull();
  });
  it('leaves the tour where it was', () => {
    localStorage.setItem('atlas_tour_v1', '{"active":true}');
    expect(returnToLastPlace(r)).toBeNull();
  });
});

it('a page whose element is gone is told from one that is there', () => {
  const have = [{ id: 'e' }, { id: 'm' }];
  expect(placeIsGone(parseHash('#/w/a/map/m/element/e'), have)).toBe(false);
  expect(placeIsGone(parseHash('#/w/a/map/m/element/x'), have)).toBe(true);
  expect(placeIsGone(parseHash('#/w/a'), [])).toBe(false);
});

describe('after the start', () => {
  const r = reg([row('a')], 'a');
  it('a page gone since gives way to Home where one came back to it, and stays where somebody asked for it', () => {
    noteLastPlace(row('a'), '#/w/a/element/gone');
    returnToLastPlace(r);
    noteOpened('a', []);
    expect(window.location.hash).toBe('#/w/a');
    history.replaceState(null, '', '#/w/a/element/asked');
    returnToLastPlace(r);
    noteOpened('a', []);
    expect(window.location.hash).toBe('#/w/a/element/asked');
  });
  it('an open that never ended is not begun again by itself, and a tab soon closed is no such open', () => {
    markOpening('a');
    expect([neverEnded('b'), neverEnded('a'), neverEnded('a')]).toEqual([false, true, true]);
    noteOpened('b', []);
    expect(neverEnded('a')).toBe(true);
    noteOpened('a', []);
    expect(neverEnded('a')).toBe(false);
    markOpening('a')();
    expect(neverEnded('a')).toBe(false);
    markOpening('a');
    window.dispatchEvent(new Event('pagehide'));
    expect(neverEnded('a')).toBe(false);
    vi.useFakeTimers({ toFake: ['Date'] });
    markOpening('a');
    vi.setSystemTime(Date.now() + 11_000);
    window.dispatchEvent(new Event('pagehide'));
    expect(neverEnded('a')).toBe(true);
    vi.useRealTimers();
  });
  it('of two tabs the one left last says where one was', () => {
    noteLastPlace(row('a'), '#/w/a');
    localStorage.setItem('atlas_last_place_v1', JSON.stringify(at('b')));
    history.replaceState(null, '', '#/w/a');
    noteLastPlace(row('a'));
    expect(lastPlace()).toEqual(at('b'));
    noteAgain(row('a'));
    expect(lastPlace()).toEqual(at('a'));
  });
  it('a world forgotten meanwhile is not written back by the tab it stood in', () => {
    noteLastPlace(row('a'), '#/w/a');
    localStorage.clear();
    noteAgain(row('a'));
    expect(localStorage.length).toBe(0);
  });
});
