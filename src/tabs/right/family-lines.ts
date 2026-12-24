/**
 * Where the family tree's lines run, from where its cards stand. Pure: boxes
 * in, SVG paths out (`family-tab.ts` measures the cards and draws the paths).
 */

export interface Box { l: number; t: number; r: number; b: number; }
/** A card's box; `odd` when it stands in the ring of someone who is their own ancestor. */
export interface CardBox extends Box { odd?: boolean; }

export interface FamilyBoxes {
  me: Box;
  parents: CardBox[];
  /** Left of the line: the same parents. */
  full: Box[];
  /** Right of it: a parent shared. Dashed only for a half brother or sister, plain where the other parent is not written yet. */
  rest: (Box & { half: boolean })[];
  unions: { partner: Box; children: CardBox[] }[];
  /** The marriages stand side by side. */
  side: boolean;
}

export interface FamilyLine { d: string; kind: '' | 'half' | 'odd'; }

/** The pane's width from which marriages stand side by side. */
export const SIDE_BY_SIDE_FROM = 600;
/** The gap between two marriages side by side, and the narrowest column a name and its children read in. */
const COLUMN_GAP = 20;
const COLUMN_MIN = 160;
/** The tree's own padding, left and right together. */
const TREE_PADDING = 24;

/**
 * Marriages stand side by side in a wide pane, as long as each keeps a column
 * its children can be read in; five in a pane of 700 stand under each other.
 */
export function standSideBySide(paneWidth: number, marriages: number): boolean {
  if (paneWidth < SIDE_BY_SIDE_FROM || marriages < 2) return false;
  return (paneWidth - TREE_PADDING - COLUMN_GAP * (marriages - 1)) / marriages >= COLUMN_MIN;
}

/** How far left of its marriages the line they hang from runs, when they stand under each other. */
const GUTTER = 17;

const midX = (b: Box): number => (b.l + b.r) / 2;
const midY = (b: Box): number => (b.t + b.b) / 2;

export function familyLines(x: FamilyBoxes): FamilyLine[] {
  const out: FamilyLine[] = [];
  const line = (d: string, kind: FamilyLine['kind'] = ''): void => { out.push({ d, kind }); };
  const { me } = x;
  const spine = midX(me);

  if (x.parents.length) {
    const y = Math.max(...x.parents.map(p => p.b)) + 12;
    for (const p of x.parents) line(`M${midX(p)} ${p.b}V${y}H${spine}`, p.odd ? 'odd' : '');
    line(`M${spine} ${y}V${me.t}`);
  }
  // Brothers and sisters are read through a parent, so the line they hang from is always there.
  for (const s of x.full) line(`M${s.r} ${midY(s)}H${spine}`);
  for (const s of x.rest) line(`M${s.l} ${midY(s)}H${spine}`, s.half ? 'half' : '');

  const y = me.b + 13;
  for (const u of x.unions) {
    const p = u.partner;
    if (x.side) line(`M${spine} ${me.b}V${y}H${midX(p)}V${p.t}`);
    else line(`M${spine} ${me.b}V${y}H${p.l - GUTTER}V${midY(p)}H${p.l}`);
    for (const c of u.children) line(`M${p.l + 13} ${p.b}V${midY(c)}H${c.l}`, c.odd ? 'odd' : '');
  }
  return out;
}
