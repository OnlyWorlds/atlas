/**
 * The world's picture on Home (onboarding step 2, #840's C3): the right
 * pane's Web, mounted small, centred on the world's best-linked element, for
 * a world with one worth drawing.
 *
 *   Who may be the centre is the SDK's (`worldGraph`'s nodes for the owner:
 *   the room, proposed and hidden elements, map space (Maps, Pins, Markers; a
 *   Zone is a node, as the Web draws it, since SDK 4.111.0) and the reading
 *   aids are out); how linked it is, is the Web's own count (its ring one,
 *   less the switched-off types), so a link the Web leaves undrawn
 *   (`parent_narrative`) never ranks a centre the Web then draws bare. The
 *   most linked with at least three around it is the centre, a tie to the
 *   first by id. None: no picture.
 *
 *   Ranked once per world, what its elements say, the lore's switches and the
 *   Web's switched-off types: never on an idle sync round or a loading tick.
 *
 *   Whoever is pressed is drawn in the middle, and the title and the link beside it speak of them. On a
 *   phone a strip above the circles stays free for the way back, and one below for "+N more not shown".
 *
 *   An area only drawn on a map is never in it, and is counted under it as under the grid (`zonesOffPicture`).
 *
 *   A press on the centre, or See <name>'s world, opens the Web on it.
 */

import type { Element, ElementType } from '../core/types';
import { onlyOnMapLine, zonesOffPicture } from '../core/on-map';
import { plainNodeIdsOf } from '../core/world-links';
import { getState } from '../core/state';
import { currentLore, loreSwitches } from '../core/parlor-room';
import { buildWebLinks, mountContextGraph, ringOneOf, type GraphHandle } from '../tabs/right/context-pane-graph';
import { openWebOn } from '../ui/open-web';
import { inText } from '../core/bidi';
import { nameOrUnnamed } from '../core/type-words';
import { elementHash } from '../core/router';
import { strandWord } from '../core/strand-journey';
import { possessive } from '../core/possessive';

/** How many of the best-linked are tried, and how many the Web must draw around one. */
const AROUND = 3;
/** Ring one's cap on Home: the picture is a glance, the Web is the room. */
const HOME_RING_CAP = 12;
/** Kept free of circles and names on a phone, in pixels; the picture is that much taller there (`.atlas-home-picture-graph`). */
const PHONE_STRIPS = { top: 34, bottom: 44 };

let memoKey: string | null = null;
let memoSaid: string | null = null;
let memoCentre: string | null = null;
let ranks = 0;

/** Test seam: how many times the centre was ranked (the memo's misses). */
export function homePictureRanks(): number { return ranks; }

function filtersOf(worldId: string): string[] {
  const entry = getState().registry.worlds.find(w => w.id === worldId);
  return [...(entry?.context_filters_off ?? [])].sort();
}

/**
 * The picture's centre, or null. `said` is Home's own serialisation of the
 * elements, so a fresh array that says the same thing ranks nothing again.
 */
export function homeCentre(worldId: string, said: string): string | null {
  const filters = filtersOf(worldId);
  // The world's words compared as they are, never copied into the key (the code gate's C9).
  const key = JSON.stringify([worldId, loreSwitches(), filters]);
  if (key === memoKey && said === memoSaid) return memoCentre;
  memoKey = key;
  memoSaid = said;
  ranks++;
  memoCentre = rankCentre(new Set(filters));
  return memoCentre;
}

function rankCentre(hidden: ReadonlySet<string>): string | null {
  const lore = currentLore();
  // The graph's nodes without flags, read off the build the Web's links below share (one build, not two:
  // a 20,928-element world's first paint spent 170 ms on a second); a refused world has none.
  const nodes = plainNodeIdsOf(lore);
  const byId = new Map(lore.map(e => [e.id, e] as const));
  // One build serves every candidate: none is a pin or a marker, the only centres that change it.
  const links = buildWebLinks(lore, '', !hidden.has('relation'));
  let best: string | null = null;
  let bestCount = AROUND - 1;
  // The graph's own order (by id), so a tie keeps the first and the centre never flickers.
  for (const id of nodes) {
    const el = byId.get(id);
    if (!el || hidden.has(el.type)) continue;
    const { cast, back } = ringOneOf(links, id);
    let around = 0;
    for (const other of [...cast, ...back]) {
      const t = byId.get(other)?.type;
      if (t && !hidden.has(t)) around++;
    }
    if (around > bestCount) { best = id; bestCount = around; }
  }
  return best;
}

export interface HomePicture {
  section: HTMLElement;
  /** Draw the Web, once the section is in the document. */
  mount(): void;
  destroy(): void;
}

/** The section and its graph, or null when the world has no centre worth drawing. */
export function buildHomePicture(worldId: string, said: string): HomePicture | null {
  const centreId = homeCentre(worldId, said);
  const centre = centreId ? getState().data.elements.find(e => e.id === centreId) : undefined;
  if (!centre) return null;
  // An unnamed centre says the unnamed form, as the guide's notes do (the code gate's C10).
  const word = strandWord(centre.type);
  const name = nameOrUnnamed(centre, { word });

  const section = document.createElement('section');
  section.className = 'atlas-home-picture';
  section.setAttribute('data-role', 'home-picture');
  const head = document.createElement('div');
  head.className = 'atlas-home-picture-head';
  const title = document.createElement('h3');
  title.className = 'atlas-home-section-title atlas-home-picture-title';
  const see = document.createElement('button');
  see.type = 'button';
  see.className = 'atlas-btn-link atlas-home-picture-see';
  see.setAttribute('data-action', 'home-picture-see');
  see.setAttribute('role', 'link');
  see.textContent = `See ${possessive(name)} world`;
  see.addEventListener('click', () => openWebOn(worldId, centre.id));
  // Who was pressed in the picture: the way to their page, in the place of the centre's own link, so nothing
  // under the finger moves and one link's target never lies over the other's.
  const open = document.createElement('a');
  open.className = 'atlas-btn-link atlas-home-picture-open';
  open.setAttribute('data-action', 'home-picture-open');
  open.hidden = true;
  /** The title, and the link beside it, say whose picture is drawn. */
  const speakOf = (id: string): void => {
    const el = id !== centre.id ? getState().data.elements.find(e => e.id === id) : undefined;
    const said = el ?? centre;
    title.textContent = `${inText(nameOrUnnamed(said, { start: true, word: strandWord(said.type) }))} and what it touches`;
    open.textContent = el ? `Open ${nameOrUnnamed(el)}` : '';
    if (el) open.href = elementHash(worldId, el.id); else open.removeAttribute('href');
    open.hidden = !el;
    see.hidden = !!el;
  };
  speakOf(centre.id);
  head.append(title, see, open);
  const host = document.createElement('div');
  host.className = 'atlas-context-pane-graph atlas-home-picture-graph';
  section.append(head, host);
  const nodes = new Set(plainNodeIdsOf(currentLore()));
  const line = onlyOnMapLine(zonesOffPicture(getState().data.elements, nodes).alone.filter(z => nodes.has(z.id)));
  if (line) {
    const p = document.createElement('p');
    p.className = 'atlas-home-grow-recap';
    p.setAttribute('data-role', 'grow-only-on-map');
    p.textContent = line;
    section.appendChild(p);
  }

  let handle: GraphHandle | null = null;
  return {
    section,
    mount(): void {
      if (handle || !section.isConnected) return;
      handle = mountContextGraph({
        host,
        subject: centre,
        onSelect: () => {},
        onCenter: speakOf,
        strips: PHONE_STRIPS,
        hiddenTypes: new Set(filtersOf(worldId)) as ReadonlySet<ElementType>,
        hopDepth: 1,
        onCenterPress: id => openWebOn(worldId, id),
        wheelZoom: false,
        ringCap: HOME_RING_CAP,
        contextMenu: false,
      });
    },
    destroy(): void {
      handle?.destroy();
      handle = null;
    },
  };
}

/** Test seam: forget the ranked centre. */
export function resetHomePictureForTests(): void {
  memoKey = null;
  memoSaid = null;
  memoCentre = null;
  ranks = 0;
}
