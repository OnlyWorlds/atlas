/**
 * The shape being drawn, as the map shows it: a dashed outline, and a numbered disc for each tapped point that can be
 * dragged. A stroke's points are its outline alone: thirty discs on one island hid the island, and the next stroke
 * began on one of them and dragged it.
 */
import L from 'leaflet';
import { storageToLeaflet, leafletToStorage } from '../../visualization/leaflet-2d/CoordinateUtils';
import { clampToCanvas } from './map-tab-pin-drag';
import type { DraftPoint, DrawMode, MapSize } from './zone-stroke';

/** The shape's colour while it is drawn, over any map: the accent as the canvas has it, in both themes. */
export const DRAFT_COLOR = '#22d3ee';

// One SVG renderer for every draft: Leaflet's canvas one, the map's default, loses the dashes of a polygon's outline.
let renderer: L.Renderer | null = null;
const svg = (): L.Renderer => (renderer ??= L.svg({ pane: 'overlayPane' }));

export interface PreviewHost {
  layer: L.LayerGroup;
  size(): MapSize;
  mode(): DrawMode;
  points(): DraftPoint[];
}

export interface DraftPreview {
  /** Everything drawn anew. */
  draw(): void;
}

export function buildPreview(host: PreviewHost): DraftPreview {
  let path: L.Layer | null = null;

  /** The outline alone: a disc being dragged stays in the hand (drawn anew, its drag would end). */
  function drawPath(): void {
    if (path) host.layer.removeLayer(path);
    path = null;
    const points = host.points();
    if (points.length < 2) return;
    const at = points.map(p => storageToLeaflet(p));
    const look = { color: DRAFT_COLOR, weight: 2, opacity: 0.9, dashArray: '5, 5', renderer: svg() };
    path = host.mode() === 'polygon' && points.length >= 3
      ? L.polygon(at, { ...look, fillColor: DRAFT_COLOR, fillOpacity: 0.12 }) : L.polyline(at, look);
    path.addTo(host.layer);
  }

  function draw(): void {
    host.layer.clearLayers();
    path = null;
    const { width, height } = host.size();
    host.points().forEach((p, i) => {
      if (p.traced) return;
      const disc = L.marker(storageToLeaflet(p), {
        icon: L.divIcon({
          className: 'atlas-zone-draft-marker',
          html: `<span class="atlas-zone-draft-marker-num">${i + 1}</span>`,
          iconSize: [18, 18],
          iconAnchor: [9, 9],
        }),
        draggable: true,
        keyboard: false,
      }).addTo(host.layer);
      const put = (at: { x: number; y: number }): void => { const q = host.points()[i]; if (q) Object.assign(q, at); };
      // The outline follows the disc; let go, the point is whole numbers on the map. No snapping: a correction is by eye.
      disc.on('drag', () => { put(leafletToStorage(disc.getLatLng())); drawPath(); });
      disc.on('dragend', () => {
        const to = leafletToStorage(disc.getLatLng());
        put({ x: clampToCanvas(to.x, width), y: clampToCanvas(to.y, height) });
        draw();
      });
    });
    drawPath();
  }

  return { draw };
}
