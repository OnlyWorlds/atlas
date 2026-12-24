/**
 * Which ticked parents have to be given up so that nothing stands under itself. Pure.
 *
 * Everybody has one parent at most, so whoever follows the parents either comes to an end or goes round.
 * One walk finds every ring. A ring gives up one tick, the first of it in the import's order; that one's own
 * parent stands again, which may close another ring, and then the next in that order after it goes (from
 * the start again where there is none). A road once walked to its end is never walked again: nobody on it
 * stands in a ring, so nobody on it is given up.
 */

type ParentOf = (id: string) => string | undefined;

/** `order`: those with a ticked parent, in the import's order. `theirs`: that parent; `mine`: the one it would replace. */
export function parentsGivenUp(order: readonly string[], theirs: ParentOf, mine: ParentOf): Set<string> {
  const at = new Map<string, number>();
  const ids: string[] = [];
  const nodeOf = (id: string): number => {
    let n = at.get(id);
    if (n === undefined) { n = ids.length; at.set(id, n); ids.push(id); }
    return n;
  };
  for (const id of order) nodeOf(id);
  const ticked = ids.length; // the nodes under it are the ticked ones, in their order
  const own: number[] = [];
  const parent: number[] = [];
  // `ids` grows as it is read: everybody a parent leads to is looked at once.
  for (let n = 0; n < ids.length; n++) {
    const id = ids[n];
    const kept = mine(id);
    own[n] = kept === undefined ? -1 : nodeOf(kept);
    const to = n < ticked ? theirs(id) : undefined;
    parent[n] = to === undefined ? own[n] : nodeOf(to);
  }

  const RING = 1;
  const ENDS = 2;
  const state = new Uint8Array(ids.length);
  const given = new Uint8Array(ticked);
  const due = new Heap();
  /** Marks the ring this one stands in, and says which of it goes next, after `last` in the order of `round`. */
  const ring = (start: number, round: number, last: number): void => {
    let next = -1;
    let first = -1;
    let n = start;
    do {
      state[n] = RING;
      if (n < ticked && !given[n]) {
        if (first < 0 || n < first) first = n;
        if (n > last && (next < 0 || n < next)) next = n;
      }
      n = parent[n];
    } while (n !== start);
    if (next >= 0) due.push(round * ticked + next);
    else if (first >= 0) due.push((round + 1) * ticked + first);
  };

  // The one walk: each is stepped on once, by the walk that met it first.
  const walk = new Int32Array(ids.length).fill(-1);
  for (let s = 0; s < ids.length; s++) {
    let n = s;
    while (n >= 0 && walk[n] < 0) { walk[n] = s; n = parent[n]; }
    if (n >= 0 && walk[n] === s) ring(n, 0, -1);
  }

  const out = new Set<string>();
  for (let key = due.pop(); key !== undefined; key = due.pop()) {
    const n = key % ticked;
    for (let r = n; state[r] === RING;) { state[r] = 0; r = parent[r]; }
    out.add(ids[n]);
    given[n] = 1;
    parent[n] = own[n];
    let to = parent[n];
    while (to >= 0 && to !== n && state[to] === 0) to = parent[to];
    if (to === n) ring(n, Math.floor(key / ticked), n);
    else if (to < 0 || state[to] === ENDS) for (let r = n; r >= 0 && state[r] === 0; r = parent[r]) state[r] = ENDS;
  }
  return out;
}

/** The smallest number first. */
class Heap {
  private readonly keys: number[] = [];
  push(key: number): void {
    const k = this.keys;
    let i = k.push(key) - 1;
    for (let up = (i - 1) >> 1; i > 0 && k[up] > k[i]; i = up, up = (i - 1) >> 1) [k[up], k[i]] = [k[i], k[up]];
  }
  pop(): number | undefined {
    const k = this.keys;
    const least = k[0];
    const last = k.pop();
    if (k.length === 0 || last === undefined) return least;
    k[0] = last;
    for (let i = 0; ;) {
      let low = i;
      for (const c of [2 * i + 1, 2 * i + 2]) if (c < k.length && k[c] < k[low]) low = c;
      if (low === i) return least;
      [k[low], k[i]] = [k[i], k[low]];
      i = low;
    }
  }
}
