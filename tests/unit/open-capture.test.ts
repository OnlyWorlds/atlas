/**
 * The `#/open/<world id>` door's capture (#104): the id leaves the
 * address bar at once, a malformed one is held as '' (the door says so), and
 * any other route is left alone.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { captureOpenWorld, captureSitePress, hasPendingOpen, takePendingOpen, takePendingOpenElements, takePendingOpenType, takeSitePress } from '../../src/core/open-capture';

const ID = '33333333-4444-4555-8666-777777777777';

function fakeHistory() {
  const calls: string[] = [];
  return { calls, hist: { state: null, replaceState: (_s: unknown, _t: string, url?: string | URL | null) => { calls.push(String(url)); } } };
}

describe('captureOpenWorld', () => {
  beforeEach(() => { takePendingOpen(); });

  it('takes a world id out of the address bar and holds it once', () => {
    const { calls, hist } = fakeHistory();
    expect(captureOpenWorld({ hash: `#/open/${ID}` }, hist)).toBe(true);
    expect(calls).toEqual(['#/']);
    expect(hasPendingOpen()).toBe(true);
    expect(takePendingOpen()).toBe(ID);
    expect(takePendingOpen()).toBeNull();
  });

  it('reads an id in capitals as keel writes it, in lower case', () => {
    const { hist } = fakeHistory();
    captureOpenWorld({ hash: `#/open/${ID.toUpperCase()}` }, hist);
    expect(takePendingOpen()).toBe(ID);
  });

  it('holds a truncated or foreign id as malformed, still taken from the bar', () => {
    for (const hash of ['#/open/', '#/open', `#/open/${ID.slice(0, 20)}`, '#/open/ow_j_AAAAAAAAAAAAAAAAAAAA', `#/open/${ID}x`]) {
      const { calls, hist } = fakeHistory();
      expect(captureOpenWorld({ hash }, hist)).toBe(true);
      expect(calls).toEqual(['#/']);
      expect(takePendingOpen()).toBe('');
    }
  });

  it('leaves every other route alone', () => {
    for (const hash of ['', '#/', `#/w/${ID}`, `#/join/ow_j_${'E'.repeat(32)}`, `#/opening/${ID}`, `#/settings/onlyworlds`]) {
      const { calls, hist } = fakeHistory();
      expect(captureOpenWorld({ hash }, hist)).toBe(false);
      expect(calls).toEqual([]);
      expect(hasPendingOpen()).toBe(false);
    }
  });

  it('one element\'s type is read from the link, only when it is one, from an address bar emptied as it is taken', () => {
    const EL = '69d67eae-6d2e-45b0-96f5-bed416fc4254';
    // As the browser's: `replaceState` changes the very `hash` being read.
    const typed = (hash: string) => {
      const loc = { hash };
      captureOpenWorld(loc, { state: null, replaceState: (_s: unknown, _t: string, url?: string | URL | null) => { loc.hash = String(url); } } as Pick<History, 'replaceState' | 'state'>);
      const got = { world: takePendingOpen(), ids: takePendingOpenElements(), type: takePendingOpenType() };
      return got;
    };
    expect(typed(`#/open/${ID}/element/${EL}?type=location`)).toEqual({ world: ID, ids: [EL], type: 'location' });
    expect(typed(`#/open/${ID}/element/${EL}?from=x&type=Character`).type).toBe('character');
    for (const rest of ['', '?type=', '?type=planet', '?type=../world', '?type=location,pin']) {
      expect(typed(`#/open/${ID}/element/${EL}${rest}`)).toEqual({ world: ID, ids: [EL], type: null });
    }
    // A packet has no one type, and a type never outlives its link.
    expect(typed(`#/open/${ID}/elements/${EL}?type=location`).type).toBeNull();
    expect(typed(`#/open/${ID}`).type).toBeNull();
  });
});

describe('the owner\'s press on onlyworlds.com', () => {
  const SITE = 'https://www.onlyworlds.com/';
  const load = (referrer: string, how: string | undefined, hash = `#/open/${ID}`): void => captureSitePress(captureOpenWorld({ hash }, fakeHistory().hist), referrer, how);
  beforeEach(() => { takePendingOpen(); takeSitePress(''); });

  it('counts for the link the page was loaded with, once, and for no other world', () => {
    load(SITE, 'navigate');
    expect([takePendingOpen(), takeSitePress(ID), takeSitePress(ID)]).toEqual([ID, true, false]);
    load(SITE, 'navigate');
    expect([takeSitePress('33333333-4444-4555-8666-000000000000'), takeSitePress(ID)]).toEqual([false, false]);
  });

  it('only from that very address', () => {
    for (const from of ['', 'https://www.onlyworlds.com', 'http://www.onlyworlds.com/', 'https://onlyworlds.com/', 'https://www.onlyworlds.com/worlds/', 'https://www.onlyworlds.com.example.org/', 'https://atlas.onlyworlds.com/', 'https://www.onlyworlds.com/?x']) {
      load(from, 'navigate');
      expect(takeSitePress(ID), from).toBe(false);
    }
  });

  it('not in a reload, by Back, or where the browser doesn\'t say how', () => {
    for (const how of ['reload', 'back_forward', 'prerender', undefined]) { load(SITE, how); expect(takeSitePress(ID), String(how)).toBe(false); }
  });

  it('not for a page loaded without a link, a broken one, or a link opened into the tab later', () => {
    load(SITE, 'navigate', '#/w/abc');
    captureOpenWorld({ hash: `#/open/${ID}` }, fakeHistory().hist);
    expect(takeSitePress(ID)).toBe(false);
    load(SITE, 'navigate', '#/open/33333333');
    expect([takeSitePress(''), takeSitePress(ID)]).toEqual([false, false]);
  });
});
