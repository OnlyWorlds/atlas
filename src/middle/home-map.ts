/**
 * The world's map, small, on a phone's Home (1.178.0). On a wide window the map stands beside Home; on a narrow one it is
 * in a drawer nobody opens unasked, so whoever drew a coast and went back to Home had lost sight of it. A sketch, not a
 * second map: the picture under it, the areas and the lines in their colours and a dot for each Pin, cut to the land. A
 * Pin far out falls outside: for it alone the island would be small. The whole card is the one thing to press, so its
 * Pins don't look like presses; it opens the map.
 *
 * It shows what the map would at its date, and the same way up: stored points count from the bottom left
 * (`CoordinateUtils.ts`), a drawing from the top.
 */
import { getActiveStore } from '../core/active-store';
import { escapeAttr, escapeText, hexColourOr } from '../core/dom-utils';
import { kindTreatment, mapStyleOf, overPicture, PLAIN_ZONE_LAYER, type InkTreatment } from '../core/map-ink';
import { getState } from '../core/state';
import type { Element, Marker, Pin, WorldMap, Zone } from '../core/types';
import { nameOrUnnamed } from '../core/type-words';
import { resolveStyle } from '../core/world-styles';
import { effectiveZoneDate, elementSpan, spanShownAt, zoneShownAt } from '../core/zone-dates';
import { isNarrow } from '../layout/narrow-layout';
import { frontTab } from '../tabs/right/front-tab';
import { mapZoneDate, worldNow } from '../tabs/right/map-date-bar';
import { drawnFrame, measuredPictureSize, writtenFrame } from '../tabs/right/map-frame';
import { pickMapImageSource } from '../tabs/right/map-image-source';
import { showMapTab } from '../tabs/right/map-index-tab';
import { hasIslands, isChosen, isPlainArea, ISLAND, SEA_COLOUR } from '../tabs/right/map-sea';
import { mapTabCache } from '../tabs/right/map-tab-cache';
import { drawsWoods, isWood, WOOD } from '../tabs/right/map-wood';
import { getZoneShape } from '../tabs/right/zone-derived';
import { isTourFlagActive } from '../tour/tour-flag';
import { polygonArea } from '../visualization/leaflet-2d/ZoneGeometry';

/** An outline of this many points looks like one of ten thousand here. */
const POINTS_EACH = 400;
const MOST_ZONES = 200;
const MOST_PINS = 300;
/** The card's shape, wide to high: what is there is cut to it. */
const SHAPE = 2.4;
/** Further out than any map, and what it would do to the numbers of a drawing. */
const FAR = 1e7;

const at = (e: { x?: unknown; y?: unknown }): boolean => [e.x, e.y].every(v => typeof v === 'number' && Math.abs(v) < FAR);
const num = (v: number): string => String(Number(v.toPrecision(7)));

export interface Sketch { map: WorldMap; pins: Pin[]; zones: Array<{ zone: Zone; line: boolean; points: Marker[] }> }

/** The maps open in this world, the one in front last: the order a person left them in. */
export function openMaps(): string[] {
  const s = getState();
  const ids = s.ui.rightTabs.flatMap(t => (t.kind === 'map' ? [t.mapId] : []));
  const front = frontTab(s);
  return front?.kind === 'map' ? [...ids.filter(id => id !== front.mapId), front.mapId] : ids;
}

/** The Map to show: of those with something to see, the last of `open`, else the one that holds most. `dateOf`: the date a map is seen at; null, all of it. */
export function mapForHome(elements: readonly Element[], open: readonly string[], dateOf: (mapId: string) => number | null = () => null): Sketch | null {
  const byId = new Map(elements.map(e => [e.id, e] as const));
  const on = new Map<string, { pins: Pin[]; markers: Map<string, Marker[]> }>();
  const of = (id: string) => { let m = on.get(id); if (!m) on.set(id, m = { pins: [], markers: new Map() }); return m; };
  for (const e of elements) {
    if (e.type === 'pin' && at(e as Pin)) of((e as Pin).map_id).pins.push(e as Pin);
    else if (e.type === 'marker' && at(e as Marker)) {
      const { map_id, zone_id } = e as Marker;
      if (!zone_id) continue;
      const markers = of(map_id).markers, its = markers.get(zone_id);
      if (its) its.push(e as Marker); else markers.set(zone_id, [e as Marker]);
    }
  }
  const sketchOf = (map: WorldMap): Sketch => {
    const held = on.get(map.id), date = dateOf(map.id);
    const pins = (held?.pins ?? []).filter(p => spanShownAt(elementSpan(p.element_id ? byId.get(p.element_id) : undefined), date));
    const zones = [...(held?.markers ?? [])].flatMap(([id, points]) => {
      const zone = byId.get(id);
      if (zone?.type !== 'zone' || !zoneShownAt(zone, date)) return [];
      const line = getZoneShape(zone as Zone) === 'line';
      return points.length < (line ? 2 : 3) ? [] : [{ zone: zone as Zone, line, points: points.sort((a, b) => (a.order ?? 0) - (b.order ?? 0)) }];
    });
    return { map, pins, zones };
  };
  const all = elements.filter((e): e is WorldMap => e.type === 'map').map(sketchOf)
    .filter(s => s.pins.length + s.zones.length > 0 || pickMapImageSource(s.map).kind !== 'flat');
  if (all.length === 0) return null;
  const weight = (s: Sketch): number => s.pins.length + s.zones.reduce((n, z) => n + z.points.length, 0);
  return [...open].reverse().map(id => all.find(s => s.map.id === id)).find(s => !!s) ?? all.reduce((a, b) => (weight(b) > weight(a) ? b : a));
}

interface Box { x: number; y: number; w: number; h: number }

/** The areas and a little air, in the card's shape; with none, the lines and the Pins. A map with a picture is shown from its middle. `up`: a stored height, from the top. */
function cut({ pins, zones }: Sketch, frame: { w: number; h: number }, picture: boolean, up: (y: number) => number): Box {
  const land = zones.filter(z => !z.line).flatMap(z => z.points);
  const points = picture ? [] : land.length > 0 ? land : [...pins, ...zones.flatMap(z => z.points)];
  let [x0, y0, x1, y1] = [0, 0, frame.w, frame.h];
  if (points.length > 0) {
    [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const p of points) { const y = up(p.y); x0 = Math.min(x0, p.x); y0 = Math.min(y0, y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, y); }
    const air = Math.max(x1 - x0, y1 - y0, frame.w / 8) * 0.12;
    [x0, y0, x1, y1] = [x0 - air, y0 - air, x1 + air, y1 + air];
  }
  let [w, h] = [x1 - x0, y1 - y0];
  const [cx, cy] = [x0 + w / 2, y0 + h / 2];
  if (picture) h = Math.min(h, w / SHAPE); else if (w / h < SHAPE) w = h * SHAPE; else h = w / SHAPE;
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}

/** As they lie on each other: the larger area under the smaller, and the lines over them. Of very many the smallest areas and the last lines are left out, never the land. */
function inOrder(zones: Sketch['zones']): Sketch['zones'] {
  const areas = zones.filter(z => !z.line).map(z => ({ z, size: polygonArea(z.points) })).sort((a, b) => b.size - a.size).map(a => a.z);
  return [...areas, ...zones.filter(z => z.line)].slice(0, MOST_ZONES);
}

/** Every so many points of a long outline, its last one with them. */
const thinned = <T>(points: readonly T[]): readonly T[] => {
  const step = Math.ceil(points.length / POINTS_EACH);
  return step < 2 ? points : points.filter((_, i) => i % step === 0 || i === points.length - 1);
};

/** The card as it was last drawn. Home draws itself anew often: the same card goes back in, so its picture is not read again and doesn't blink. */
let last: { key: string; card: HTMLElement; letGo: () => void } | null = null;

/** The card, or null: a wide window has the map beside Home, and one with nothing on it shows nothing. */
export function buildHomeMap(worldId: string): HTMLElement | null {
  const s = getState();
  const { data: { elements }, styles, active } = s;
  if (!isNarrow() || active?.worldId !== worldId || isTourFlagActive()) return null;
  const dateOf = (id: string): number | null => { const tab = mapTabCache.get(id); return tab ? mapZoneDate(tab) : effectiveZoneDate({ kind: 'now' }, worldNow()); };
  const sketch = mapForHome(elements, openMaps(), dateOf);
  if (!sketch) return null;
  const { map } = sketch;
  const source = pickMapImageSource(map), picture = source.kind !== 'flat';
  const frame = drawnFrame(map);
  const up = (y: number): number => frame.h - y;
  const box = cut(sketch, frame, picture, up);
  const sea = hasIslands(map, elements), woods = drawsWoods(map, elements);
  // A map with a style of its own has its paper and its ink here too, and its order: the land under what lies on it.
  const style = mapStyleOf(map), preset = style && picture ? overPicture(style) : style;
  const drawn = inOrder(sketch.zones).map(({ zone, line, points }) => {
    const own = (zone as { atlas_color?: string }).atlas_color, rule = resolveStyle(styles.rules, zone);
    const colour = hexColourOr(own ?? rule.color, '#22d3ee');
    const ink: InkTreatment | null = preset ? kindTreatment(preset, zone) ?? null : sea && !line && isPlainArea('polygon', own, rule.color, zone.subtype) ? ISLAND : null;
    const wood = !preset && woods && isWood(line ? 'line' : 'polygon', own) ? WOOD.wood!.steps[0] : null;
    const d = thinned(points).map((p, i) => `${i === 0 ? 'M' : 'L'}${num(p.x)} ${num(up(p.y))}`).join('');
    const stroke = wood?.hem ?? (ink ? (ink.weight > 0 || line ? ink.stroke : 'none') : colour);
    const layer = ink?.layer ?? PLAIN_ZONE_LAYER;
    if (line) return { layer, path: `<path d="${d}" fill="none" stroke="${stroke}"/>` };
    const [fill, opacity] = wood ? [wood.ground, 1] : !ink ? [colour, 0.35] : ink.fill ? [ink.fill, 1] : ink.patternBg ? [ink.patternBg, 1] : ink.pattern ? [ink.patternColor ?? ink.stroke, 0.3] : ['none', 1];
    return { layer, path: `<path d="${d}Z" fill="${fill}" fill-opacity="${opacity}" stroke="${stroke}"/>` };
  });
  if (preset) drawn.sort((a, b) => a.layer - b.layer);
  const shapes = drawn.map(z => z.path).join('');
  const dots = sketch.pins.slice(0, MOST_PINS).map(p => `<circle cx="${num(p.x)}" cy="${num(up(p.y))}" r="${num(box.w / 170)}"/>`).join('');
  // Land with nothing chosen round it lies in a quiet sea here: on black it was an island in a box.
  const bare = !picture && !isChosen(map.background_color) && !style && !isChosen((map as { x_layout?: unknown }).x_layout) && sketch.zones.some(z => !z.line);
  const ground = bare ? SEA_COLOUR : hexColourOr(map.background_color, style?.sea ?? 'var(--atlas-bg-panel)');
  // A picture whose size nobody knows yet keeps its own shape.
  const fit = writtenFrame(map) ?? measuredPictureSize(map) ? 'none' : 'xMidYMid slice';
  const html = `<svg viewBox="${[box.x, box.y, box.w, box.h].map(num).join(' ')}" preserveAspectRatio="xMidYMid slice" aria-hidden="true" style="--map-ground: ${ground}">`
    + (picture ? `<image width="${num(frame.w)}" height="${num(frame.h)}" preserveAspectRatio="${fit}"${source.kind === 'url' ? ` href="${escapeAttr(source.url)}"` : ''}/>` : '')
    + `<g class="atlas-home-map-areas">${shapes}</g><g class="atlas-home-map-pins"${style ? ` style="--map-pin: ${style.ink}"` : ''}>${dots}</g></svg>`
    + `<span class="atlas-home-map-name"><span class="material-symbols-outlined" aria-hidden="true">map</span><bdi>${escapeText(nameOrUnnamed(map, { start: true }))}</bdi></span>`;
  const key = [worldId, map.id, source.kind === 'local' ? source.mediaId : '', html].join('\n');
  if (last?.key === key) return last.card;
  last?.letGo();
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'atlas-home-map';
  card.setAttribute('data-role', 'home-map');
  card.setAttribute('aria-label', `Open ${nameOrUnnamed(map)}`);
  card.innerHTML = html;
  let url: string | null = null, gone = false;
  const letGo = (): void => { gone = true; if (url !== null) URL.revokeObjectURL(url); url = null; };
  /** Its picture didn't come: the areas stand without it, and the next draw asks for it again. */
  const ask = (): void => { if (last?.card === card) { letGo(); last = null; } };
  if (source.kind === 'local') {
    void getActiveStore()?.getMediaBlob(source.mediaId).then(blob => {
      if (gone) return;
      if (!blob) { ask(); return; }
      url = URL.createObjectURL(blob);
      card.querySelector('image')!.setAttribute('href', url);
    }).catch(ask);
  }
  card.querySelector('image')?.addEventListener('error', ask);
  card.addEventListener('click', () => {
    const now = getState().data.elements.find((e): e is WorldMap => e.type === 'map' && e.id === map.id);
    if (now) showMapTab(now);
  });
  last = { key, card, letGo };
  return card;
}
