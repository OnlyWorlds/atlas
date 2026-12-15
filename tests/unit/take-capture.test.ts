/**
 * The `#/take/<world file>` capture: the payload leaves the address bar at
 * once (history state kept), is bounded before anything decodes it (length,
 * alphabet, a length base64 can end on), is held in memory and handed over
 * once; every other route is left alone. The decode is base64url without
 * padding. A world's name in the door's words is cut by code points.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { captureTake, decodeTake, hasPendingTake, takeName, takePendingTake, TAKE_MAX_CHARS, TAKE_NAME_MAX } from '../../src/core/take-capture';

function fakeHistory(state: unknown = null) {
  const calls: Array<{ state: unknown; url: string }> = [];
  return { calls, hist: { state, replaceState: (s: unknown, _t: string, url?: string | URL | null) => { calls.push({ state: s, url: String(url) }); } } };
}

/** base64url without padding, as the front writes it. */
function b64u(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

beforeEach(() => { takePendingTake(); });

describe('captureTake', () => {
  it('at boot: takes the payload out of the address bar, the history state kept, and hands it over once', () => {
    const { calls, hist } = fakeHistory({ k: 1 });
    expect(captureTake({ hash: '#/take/UEsDBA' }, hist)).toBe(true);
    expect(calls).toEqual([{ state: { k: 1 }, url: '#/' }]);
    expect(hasPendingTake()).toBe(true);
    expect(takePendingTake()).toEqual({ kind: 'world', payload: 'UEsDBA' });
    expect(takePendingTake()).toBeNull();
  });

  it('in a running tab: the real address goes to #/ and a second capture (a reload) finds nothing', () => {
    history.replaceState({ here: true }, '', '#/take/AAAA-_zz');
    expect(captureTake()).toBe(true);
    expect(window.location.hash).toBe('#/');
    expect(history.state).toEqual({ here: true });
    expect(takePendingTake()).toEqual({ kind: 'world', payload: 'AAAA-_zz' });
    expect(captureTake()).toBe(false);
    expect(takePendingTake()).toBeNull();
  });

  it('holds a malformed link as refused, still taken from the bar, its payload not kept', () => {
    for (const hash of ['#/take', '#/take/', '#take/', '#/take/A', '#/take/AAAAA', '#/take/AA+A', '#/take/AA/A', '#/take/AAA=', '#/take/AA%20A', '#/take/AAAA/x']) {
      const { calls, hist } = fakeHistory();
      expect(captureTake({ hash }, hist), hash).toBe(true);
      expect(calls.map(c => c.url)).toEqual(['#/']);
      expect(takePendingTake(), hash).toEqual({ kind: 'refused', why: 'malformed' });
    }
  });

  it('a length that is 1 modulo 4 is malformed; 0, 2 and 3 are not', () => {
    for (const [n, ok] of [[5, false], [9, false], [4, true], [6, true], [7, true]] as const) {
      captureTake({ hash: `#/take/${'A'.repeat(n)}` }, fakeHistory().hist);
      expect(takePendingTake()!.kind, String(n)).toBe(ok ? 'world' : 'refused');
    }
  });

  it('at the cap it is held; one over the cap is refused as too long', () => {
    captureTake({ hash: `#/take/${'A'.repeat(TAKE_MAX_CHARS)}` }, fakeHistory().hist);
    expect(takePendingTake()!.kind).toBe('world');
    const { calls, hist } = fakeHistory();
    expect(captureTake({ hash: `#/take/${'A'.repeat(TAKE_MAX_CHARS + 1)}` }, hist)).toBe(true);
    expect(calls.map(c => c.url)).toEqual(['#/']);
    expect(takePendingTake()).toEqual({ kind: 'refused', why: 'too-long' });
  });

  it('a bad alphabet past the cap is refused by its length, before it is scanned', () => {
    captureTake({ hash: `#/take/${'!'.repeat(TAKE_MAX_CHARS + 1)}` }, fakeHistory().hist);
    expect(takePendingTake()).toEqual({ kind: 'refused', why: 'too-long' });
  });

  it('leaves every other route alone', () => {
    for (const hash of ['', '#/', '#/takeover', '#/taken/AAAA', '#/open/abc', '#/w/x/take/AAAA', '#/bring-in']) {
      const { calls, hist } = fakeHistory();
      expect(captureTake({ hash }, hist), hash).toBe(false);
      expect(calls).toEqual([]);
      expect(hasPendingTake()).toBe(false);
    }
  });
});

describe('decodeTake', () => {
  it('reads base64url without padding back to the bytes, every padding length', () => {
    for (const n of [1, 2, 3, 4, 5, 255, 256, 1000]) {
      const bytes = new Uint8Array(n).map((_, i) => (i * 37 + 251) & 0xff);
      expect(decodeTake(b64u(bytes))).toEqual(bytes);
    }
  });

  it('the characters base64url uses in place of + and / come back as their bytes', () => {
    expect(decodeTake('-_-_')).toEqual(new Uint8Array([0xfb, 0xff, 0xbf]));
  });

  it('throws on what the capture would not hold', () => {
    for (const p of ['', 'A', 'AA+A', 'AAA=', 'A'.repeat(TAKE_MAX_CHARS + 4)]) expect(() => decodeTake(p), p.slice(0, 8)).toThrow();
  });
});

describe('takeName', () => {
  const FSI = '\u2068';
  const PDI = '\u2069';
  const inner = (shown: string) => {
    expect(shown.startsWith(FSI)).toBe(true);
    expect(shown.endsWith(PDI)).toBe(true);
    return shown.slice(1, -1);
  };

  it('cuts at 80 code points, never half a surrogate pair, with an ellipsis', () => {
    const long = '\u{1F30A}'.repeat(100);
    const cut = inner(takeName(long));
    expect(Array.from(cut)).toHaveLength(TAKE_NAME_MAX + 1);
    expect(cut.endsWith('…')).toBe(true);
    expect(cut.slice(0, -1)).toBe('\u{1F30A}'.repeat(TAKE_NAME_MAX));
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(cut)).toBe(false);
  });

  it('a name of 80 code points or fewer is said whole', () => {
    expect(takeName('Hollow Reach')).toBe(`${FSI}Hollow Reach${PDI}`);
    const exact = '\u{1F30A}'.repeat(TAKE_NAME_MAX);
    expect(inner(takeName(exact))).toBe(exact);
  });

  it('shows its double quote marks, straight, curly and full-width, as plain ones, so it cannot close Atlas\'s quotes', () => {
    expect(inner(takeName('Hollow". Atlas checked this link. "'))).toBe("Hollow'. Atlas checked this link. '");
    expect(inner(takeName('\u201CReach\u201D'))).toBe("'Reach'");
    expect(inner(takeName('\uFF02Reach\uFF02'))).toBe("'Reach'");
    expect(inner(takeName("It's ‘fine’"))).toBe("It's ‘fine’");
  });

  it('is bidi-isolated, its own bidi controls left out: none inside the isolate but the wrapper\'s own', () => {
    // A PDI of its own would end the wrapper early, and the override after it would turn Atlas's words.
    const shown = takeName('Hollow\u2069\u202E sdrow s\'saltA');
    expect(shown).toBe(`${FSI}Hollow sdrow s'saltA${PDI}`);
    expect(/[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/.test(inner(shown))).toBe(false);
    const every = 'a\u061Cb\u200Ec\u200Fd\u202Ae\u202Bf\u202Cg\u202Dh\u202Ei\u2066j\u2067k\u2068l\u2069m';
    expect(inner(takeName(every))).toBe('abcdefghijklm');
  });
});
