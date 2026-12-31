/**
 * A view as it is asked for, not at the nearest quarter of a zoom (`zoomSnap`): a fit then uses the whole pane, and a
 * view that was fitted so is given back as it was. The next zoom by hand snaps as ever.
 */
import type L from 'leaflet';

export function withoutSnap(map: L.Map, run: () => void): void {
  const snap = map.options.zoomSnap;
  map.options.zoomSnap = 0;
  try { run(); } finally { map.options.zoomSnap = snap; }
}
