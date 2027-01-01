/**
 * The small dark rounds the Pins' signs stand on, on a map with no picture (DESIGN_MAPS.md §3.13): each a marker of its
 * own that goes along with its Pin, all of them in a pane under all the signs, so a round neither cuts its own sign nor
 * darkens its neighbour's. It takes no press.
 */
import L from 'leaflet';

const PANE = 'atlasPinRounds';

export class PinRounds {
  private rounds = new Map<L.Marker, { marker: L.Marker; el: HTMLElement; off: () => void }>();

  constructor(private map: L.Map) {
    // Under whoever stands at a Pin (590) and the signs and names (600).
    if (!map.getPane(PANE)) map.createPane(PANE).style.zIndex = '585';
  }

  /** Puts a round of this size under the sign, or gives the one it has the size. */
  give(sign: L.Marker, size: number): void {
    const has = this.rounds.get(sign);
    if (has) { fit(has.el, size); return; }
    const el = document.createElement('div');
    el.className = 'atlas-pin-round';
    fit(el, size);
    const icon = Object.assign(new L.Icon({ iconUrl: '' }), { createIcon: () => el, createShadow: () => null as unknown as HTMLElement });
    const marker = L.marker(sign.getLatLng(), { icon, pane: PANE, interactive: false, keyboard: false });
    const along: L.LeafletEventHandlerFnMap = {
      add: () => { marker.setLatLng(sign.getLatLng()).addTo(this.map); },
      remove: () => { marker.remove(); },
      // In somebody's hand too.
      move: () => { marker.setLatLng(sign.getLatLng()); },
    };
    sign.on(along);
    if (this.map.hasLayer(sign)) marker.addTo(this.map);
    this.rounds.set(sign, { marker, el, off: () => sign.off(along) });
  }

  /** The round under this sign, to be drawn beside its spot with it. */
  under(sign: L.Marker): HTMLElement | undefined { return this.rounds.get(sign)?.el; }

  take(sign: L.Marker): void {
    const has = this.rounds.get(sign);
    has?.off();
    has?.marker.remove();
    this.rounds.delete(sign);
  }

  clear(): void {
    for (const sign of [...this.rounds.keys()]) this.take(sign);
  }
}

function fit(el: HTMLElement, size: number): void {
  el.style.width = el.style.height = `${size}px`;
  el.style.marginLeft = el.style.marginTop = `${-size / 2}px`;
}
