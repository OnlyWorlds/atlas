/**
 * A map keeps its middle and its zoom when its pane gets wider or narrower: a phone turned, a window dragged across the
 * width where the drawer takes all of it, the divider moved. Leaflet keeps the middle by itself only as far as the
 * map's own bounds let it: in a wider pane they push the view, and in the narrow one again it stays pushed. So what the
 * person last looked at is remembered, and every width shows it as nearly as the bounds allow.
 *
 * A pane that only gets lower is a keyboard's (map-keyboard-fit.ts), and left to it.
 */
import type L from 'leaflet';

export function keepView(map: L.Map): void {
  if (typeof ResizeObserver === 'undefined') return;
  const box = map.getContainer();
  const viewNow = (): { center: L.LatLng; zoom: number } => ({ center: map.getCenter(), zoom: map.getZoom() });
  let width = box.clientWidth;
  let looked = viewNow();
  let shown = looked;
  map.on('moveend', () => {
    const now = viewNow();
    // The view this put there, said once more; and one the new width alone moved, which never changes the zoom.
    if (now.zoom === shown.zoom && (now.center.equals(shown.center) || box.clientWidth !== width)) return;
    looked = shown = now;
  });
  const watch = new ResizeObserver(() => {
    // Nothing wide: its tab is out of sight, and comes back at some width.
    if (box.clientWidth === 0 || box.clientWidth === width) return;
    map.invalidateSize({ animate: false, pan: false });
    // The width stays the old one until the view stands, so what is said meanwhile is no look of the person's.
    map.setView(looked.center, looked.zoom, { animate: false });
    width = box.clientWidth;
    shown = viewNow();
  });
  watch.observe(box);
  map.on('unload', () => watch.disconnect());
}
