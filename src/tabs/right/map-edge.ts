/**
 * A press beside the map. Atlas used to put the pin on the nearest edge without a word: somebody short of room
 * at the top of her valley laid four houses there in a row, and saw it at the fourth. Now nothing is put down,
 * and the line on the map says that it ends here. A map with no picture can be made larger from that line:
 * upwards and to the right, where its pins and zones keep their places (they are counted from the bottom left,
 * conv. 97). A map's picture sets its own size.
 */
import L from 'leaflet';
import { getActiveStore } from '../../core/active-store';
import { mayChange } from '../../core/may-change';
import { getState } from '../../core/state';
import type { WorldMap } from '../../core/types';
import { worldIsViewOnly } from '../../core/view-only';
import { refreshElementsAfterWrite, requestPushIfLinked } from '../../sync/sync-attach';
import { showProblem } from '../../ui/problem-fixes';
import { sayQuietly } from '../../ui/say-quietly';
import type { ToastManager } from '../../ui/toast-manager';
import { storageToLeaflet } from '../../visualization/leaflet-2d/CoordinateUtils';
import { getZoneSvgRendererForMap } from '../../visualization/leaflet-2d/ZoneOverlay';
import { pickMapImageSource } from './map-image-source';
import type { MapTabCacheEntry } from './map-tab-cache';

interface Point { x: number; y: number }
interface Size { width: number; height: number }

/** A press this near the edge is meant for the edge: a hundredth of the side. */
const NEAR = 0.01;

/** The sides a point lies beyond, or null for one on the map. */
export function beyondMap(p: Point, s: Size): { up: boolean; right: boolean; other: boolean } | null {
  const [dx, dy] = [s.width * NEAR, s.height * NEAR];
  const at = { up: p.y > s.height + dy, right: p.x > s.width + dx, other: p.x < -dx || p.y < -dy };
  return at.up || at.right || at.other ? at : null;
}

/** A side made longer: by a quarter, or as far as the press and a little more; a round number. */
export const longer = (side: number, pressed: number): number => Math.ceil(Math.max(side * 1.25, pressed * 1.1) / 50) * 50;

const HINT = '.atlas-map-placement-hint';

/** The sides pressed beside, lit while the line says that the map ends here. */
let lit: L.Polyline | null = null;
export function darkenEdge(): void {
  lit?.remove();
  lit = null;
}
function lightEdge(entry: MapTabCacheEntry, p: Point, { width: w, height: h }: Size): void {
  const map = entry.manager?.getMap();
  if (!map) return;
  const line = (a: Point, b: Point) => [storageToLeaflet(a, h), storageToLeaflet(b, h)];
  const [dx, dy] = [w * NEAR, h * NEAR];
  const sides = [
    ...(p.y > h + dy ? [line({ x: 0, y: h }, { x: w, y: h })] : []), ...(p.y < -dy ? [line({ x: 0, y: 0 }, { x: w, y: 0 })] : []),
    ...(p.x > w + dx ? [line({ x: w, y: 0 }, { x: w, y: h })] : []), ...(p.x < -dx ? [line({ x: 0, y: 0 }, { x: 0, y: h })] : []),
  ];
  lit = L.polyline(sides, { color: '#22d3ee', weight: 2, interactive: false, renderer: getZoneSvgRendererForMap(map), className: 'atlas-map-edge-lit' }).addTo(map);
}

/** True when the press lies beside the map: nothing is to be put there, and the person has been told. */
export function pressedBesideMap(entry: MapTabCacheEntry, p: Point, s: Size, toasts: ToastManager): boolean {
  const hint = entry.container.querySelector<HTMLElement>(HINT);
  hint?.classList.remove('is-edge');
  hint?.querySelectorAll('[data-role="map-edge"], [data-action="grow-map"]').forEach(n => n.remove());
  darkenEdge();
  const at = beyondMap(p, s);
  if (!at) return false;
  if (!hint) { toasts.info('The map ends here, so nothing was put there.'); return true; }
  hint.classList.add('is-edge');
  lightEdge(entry, p, s);
  const words = document.createElement('span');
  words.setAttribute('data-role', 'map-edge');
  words.setAttribute('role', 'status');
  // Below and to the left nothing can be offered: the places count from that corner, and every one of them would move.
  words.textContent = at.other && mayGrow(entry) ? 'The map ends here. It can grow above and to the right.' : 'The map ends here.';
  const said = hint.querySelector('.atlas-map-placement-hint-text');
  if (said) said.after(words); else hint.append(words);
  if (!at.other && mayGrow(entry)) {
    const grow = document.createElement('button');
    grow.type = 'button';
    grow.className = 'atlas-map-placement-hint-cancel';
    grow.setAttribute('data-action', 'grow-map');
    grow.textContent = at.up && at.right ? 'Make it larger' : at.up ? 'Make it taller' : 'Make it wider';
    grow.addEventListener('click', () => {
      grow.disabled = true;
      void growMap(entry, { ...(at.right ? { width: longer(s.width, p.x) } : {}), ...(at.up ? { height: longer(s.height, p.y) } : {}) }, toasts)
        .finally(() => { grow.disabled = false; });
    });
    words.after(grow);
  }
  return true;
}

const mapOf = (entry: MapTabCacheEntry): WorldMap | undefined =>
  getState().data.elements.find((e): e is WorldMap => e.type === 'map' && e.id === entry.mapId);

function mayGrow(entry: MapTabCacheEntry): boolean {
  if (worldIsViewOnly()) return false;
  const map = mapOf(entry);
  const s = getState();
  return !!map && pickMapImageSource(map).kind === 'flat' && mayChange(s.registry.worlds.find(w => w.id === s.active?.worldId), map);
}

/** The new size is written; the map is drawn anew by it, and waits for the press as before. */
async function growMap(entry: MapTabCacheEntry, to: Partial<Size>, toasts: ToastManager): Promise<void> {
  const store = getActiveStore();
  if (!store || !mayGrow(entry)) return;
  try {
    // Only ever larger than the file says now: another program may have grown the map since it was drawn.
    await store.updateElementWith(entry.mapId, now => {
      const sides = Object.entries(to).filter(([side, n]) => !((now as unknown as Record<string, unknown>)[side] as number >= n));
      return sides.length ? Object.fromEntries(sides) as never : null;
    });
    if (!(await refreshElementsAfterWrite(store))) return;
    requestPushIfLinked();
    // The size as it stands, which another program may have made larger still.
    const now = mapOf(entry);
    const said = [to.width && now?.width ? `${Number(now.width).toLocaleString('en')} wide` : '', to.height && now?.height ? `${Number(now.height).toLocaleString('en')} high` : ''].filter(Boolean);
    if (said.length) sayQuietly(`The map is ${said.join(' and ')} now`);
  } catch (err) {
    showProblem(err, { doing: 'making the map larger', toasts });
  }
}
