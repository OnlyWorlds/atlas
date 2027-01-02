/**
 * The world's map, small, on a phone's Home (1.178.0). On a wide window the map stands beside Home; on a narrow one it is
 * in a drawer nobody opens unasked, so whoever drew a coast and went back to Home had lost sight of it. A sketch, not a
 * second map: the picture under it, the areas and the lines in their colours and a dot for each Pin, cut to the land. A
 * Pin far out falls outside: for it alone the island would be small. The whole card is the one thing to press, so its
 * Pins don't look like presses; it opens the map.
 */
import { getActiveStore } from '../core/active-store';
import { escapeAttr, escapeText, hexColourOr } from '../core/dom-utils';
import { getState } from '../core/state';
import type { Element, Marker, Pin, WorldMap, Zone } from '../core/types';
import { nameOrUnnamed } from '../core/type-words';
import { resolveStyle } from '../core/world-styles';
import { isNarrow } from '../layout/narrow-layout';
import { drawnFrame } from '../tabs/right/map-frame';
import { pickMapImageSource } from '../tabs/right/map-image-source';
import { showMapTab } from '../tabs/right/map-index-tab';
import { hasIslands, isChosen, isPlainArea, ISLAND, SEA_COLOUR } from '../tabs/right/map-sea';
import { getZoneShape } from '../tabs/right/zone-derived';

/** A sketch of a few hundred points says what one of ten thousand does. */
const MOST_POINTS = 4000;
const MOST_PINS = 300;
/** The card's shape, wide to high: what is there is cut to it. */
const SHAPE = 2.4;

const at = (e: { x?: unknown; y?: unknown }): boolean => Number.isFinite(e.x) && Number.isFinite(e.y);

interface Sketch { map: WorldMap; pins: Pin[]; zones: Array<{ zone: Zone; points: Marker[] }> }

/** The Map to show: of those with something on them or a picture, the one open last in this world, else the one that holds most. */
export function mapForHome(elements: readonly Element[], openIds: readonly string[]): Sketch | null {
  const byMap = new Map<string, { pins: Pin[]; markers: Marker[] }>();
  const of = (id: string) => { let m = byMap.get(id); if (!m) byMap.set(id, m = { pins: [], markers: [] }); return m; };
  for (const e of elements) {
    if (e.type === 'pin' && at(e as Pin)) of((e as Pin).map_id).pins.push(e as Pin);
    else if (e.type === 'marker' && at(e as Marker)) of((e as Marker).map_id).markers.push(e as Marker);
  }
  const held = (m: WorldMap): number => { const h = byMap.get(m.id); return h ? h.pins.length + h.markers.length : 0; };
  const maps = elements.filter((e): e is WorldMap => e.type === 'map' && (held(e as WorldMap) > 0 || pickMapImageSource(e as WorldMap).kind !== 'flat'));
  if (maps.length === 0) return null;
  const map = [...openIds].reverse().map(id => maps.find(m => m.id === id)).find(m => !!m) ?? maps.reduce((a, b) => (held(b) > held(a) ? b : a));
  const on = byMap.get(map.id) ?? { pins: [], markers: [] };
  const zones = new Map(elements.filter((e): e is Zone => e.type === 'zone').map(z => [z.id, [] as Marker[]]));
  for (const m of on.markers) zones.get(m.zone_id ?? '')?.push(m);
  const drawn = elements.filter((e): e is Zone => e.type === 'zone' && (zones.get(e.id)?.length ?? 0) > 1)
    .map(zone => ({ zone, points: zones.get(zone.id)!.sort((a, b) => (a.order ?? 0) - (b.order ?? 0)) }));
  return { map, pins: on.pins.slice(0, MOST_PINS), zones: drawn };
}

/** The areas and a little air, in the card's shape; with none, the lines and the Pins. A map with a picture is shown from its middle. */
function cut({ map, pins, zones }: Sketch, picture: boolean): { x: number; y: number; w: number; h: number } {
  const frame = drawnFrame(map);
  const land = zones.filter(z => getZoneShape(z.zone) !== 'line').flatMap(z => z.points);
  const points = picture ? [] : land.length > 0 ? land : [...pins, ...zones.flatMap(z => z.points)];
  let [x0, y0, x1, y1] = [0, 0, frame.w, frame.h];
  if (points.length > 0) {
    [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const p of points) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    const air = Math.max(x1 - x0, y1 - y0, frame.w / 8) * 0.12;
    [x0, y0, x1, y1] = [x0 - air, y0 - air, x1 + air, y1 + air];
  }
  let [w, h] = [x1 - x0, y1 - y0];
  const [cx, cy] = [x0 + w / 2, y0 + h / 2];
  if (picture) h = Math.min(h, w / SHAPE); else if (w / h < SHAPE) w = h * SHAPE; else h = w / SHAPE;
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}

/** The card, or null: a wide window has the map beside Home, and an empty one shows nothing. */
export function buildHomeMap(worldId: string): HTMLElement | null {
  if (!isNarrow()) return null;
  const { data: { elements }, ui, styles, active } = getState();
  if (active?.worldId !== worldId) return null;
  const sketch = mapForHome(elements, ui.rightTabs.flatMap(t => (t.kind === 'map' ? [t.mapId] : [])));
  if (!sketch) return null;
  const { map, pins } = sketch;
  const source = pickMapImageSource(map);
  const box = cut(sketch, source.kind !== 'flat');
  const sea = hasIslands(map, elements);
  let left = MOST_POINTS;
  const shapes = sketch.zones.map(({ zone, points }) => {
    if ((left -= points.length) < 0) return '';
    const shape = getZoneShape(zone), own = (zone as { atlas_color?: string }).atlas_color, style = resolveStyle(styles.rules, zone);
    const colour = hexColourOr(own ?? style.color, '#22d3ee');
    const island = sea && isPlainArea(shape, own, style.color, zone.subtype);
    const d = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join('');
    return shape === 'line' ? `<path d="${d}" fill="none" stroke="${colour}"/>`
      : `<path d="${d}Z" fill="${island ? ISLAND.fill! : colour}" fill-opacity="${island ? 1 : 0.35}" stroke="${island ? ISLAND.stroke : colour}"/>`;
  }).join('');
  const r = box.w / 170;
  const dots = pins.map(p => `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${r.toFixed(1)}"/>`).join('');
  const frame = drawnFrame(map);
  const name = nameOrUnnamed(map, { start: true });
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'atlas-home-map';
  card.setAttribute('data-role', 'home-map');
  card.setAttribute('aria-label', `Open the map ${name}`);
  // Land with nothing chosen round it lies in a quiet sea here: on black it was an island in a box.
  const bare = source.kind === 'flat' && !isChosen(map.background_color) && sketch.zones.some(z => getZoneShape(z.zone) !== 'line');
  card.style.setProperty('--map-ground', bare ? SEA_COLOUR : hexColourOr(map.background_color, 'var(--atlas-bg-panel)'));
  card.innerHTML = `<svg viewBox="${box.x.toFixed(1)} ${box.y.toFixed(1)} ${box.w.toFixed(1)} ${box.h.toFixed(1)}" preserveAspectRatio="xMidYMid slice" aria-hidden="true">`
    + `<image width="${frame.w}" height="${frame.h}" preserveAspectRatio="none"${source.kind === 'url' ? ` href="${escapeAttr(source.url)}"` : ''}/>`
    + `<g class="atlas-home-map-areas">${shapes}</g><g class="atlas-home-map-pins">${dots}</g></svg>`
    + `<span class="atlas-home-map-name"><span class="material-symbols-outlined" aria-hidden="true">map</span><bdi>${escapeText(name)}</bdi></span>`;
  if (source.kind === 'local') {
    void getActiveStore()?.getMediaBlob(source.mediaId).then(blob => {
      if (!blob) return;
      const url = URL.createObjectURL(blob), img = card.querySelector('image')!;
      for (const done of ['load', 'error']) img.addEventListener(done, () => URL.revokeObjectURL(url), { once: true });
      img.setAttribute('href', url);
    }).catch(() => { /* the areas stand without it */ });
  }
  card.addEventListener('click', () => {
    const now = getState().data.elements.find((e): e is WorldMap => e.type === 'map' && e.id === map.id);
    if (now) showMapTab(now);
  });
  return card;
}
