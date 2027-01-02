/**
 * The words on an empty map while one draws (1.176.0): a shore drawing itself in the middle, and what the hand does. An
 * empty gray field under a bar of small words said neither where to press nor that a drag draws. It is there only on a
 * map that holds nothing yet, takes no press itself, and goes at the first touch of the map.
 */
import type { Element, WorldMap } from '../../core/types';
import { spatialMapOf } from '../../core/world-links';
import { hasPicture } from './map-wood';
import type { DrawMode } from './zone-stroke';

/** Nothing stands on this map: no picture, its own or one it is laid over, and nothing drawn or placed. */
export function mapIsBare(mapId: string, elements: readonly Element[]): boolean {
  const map = elements.find(e => e?.id === mapId);
  return map?.type === 'map' && !hasPicture(map as WorldMap, elements)
    && !elements.some(e => (e?.type === 'pin' || e?.type === 'marker') && spatialMapOf(e) === mapId);
}

/** One line, open where it ends, as a hand would leave it. */
const SHORE = 'M30 74 L34 60 L46 54 L50 40 L64 36 L72 24 L88 28 L98 20 L114 24 L120 36 L112 46 L118 54 L132 50 L138 36 L154 30 L170 36 L178 50 L192 56 L190 72 L178 80 L180 92 L164 102 L148 98 L136 108 L118 104 L106 112 L88 106 L78 96 L66 100 L52 94 L46 84 L36 84';
const ROAD = 'M28 96 C48 84 52 62 76 64 C100 66 98 92 122 88 C148 84 146 46 196 36';

export interface DrawInvite { root: HTMLElement; update(mode: DrawMode, finger: boolean, trace: boolean): void }

export function buildDrawInvite(): DrawInvite {
  const root = document.createElement('div');
  root.className = 'atlas-draw-invite';
  root.setAttribute('data-role', 'draw-invite');
  // Heard as drawing begins, with the one thing a hand doesn't tell: how to leave.
  root.setAttribute('role', 'status');
  root.innerHTML = '<div><svg viewBox="0 0 220 130" aria-hidden="true"><path pathLength="1"/></svg><p data-part="what"></p><p data-part="how"></p><p class="atlas-said-quietly">Escape ends it.</p></div>';
  const path = root.querySelector('path')!;
  const part = (k: string): HTMLElement => root.querySelector<HTMLElement>(`[data-part="${k}"]`)!;
  return {
    root,
    update(mode, finger, trace) {
      const d = mode === 'polygon' ? SHORE : ROAD;
      if (path.getAttribute('d') !== d) path.setAttribute('d', d);
      const words = (k: string, t: string): void => { if (part(k).textContent !== t) part(k).textContent = t; };
      words('what', mode === 'polygon' ? 'Draw a shore here' : 'Draw a road or a river here');
      root.querySelector<HTMLElement>('.atlas-said-quietly')!.hidden = finger;
      words('how', finger ? 'Put your finger down anywhere and move it.'
        : trace ? 'Hold the mouse button anywhere and move.' : 'Press once for each point of it.');
    },
  };
}
