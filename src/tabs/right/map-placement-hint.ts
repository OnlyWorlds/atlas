/**
 * Pin-placement feedback (Titus: "if I click that pinplace icon it
 * doesn't light up... visual feedback for that state").
 *
 * When `ui.pinPlacement` is armed the app is waiting for a map click. Three
 * cues, installed once at boot and driven purely by state:
 *   - the map cursor becomes a crosshair (wires the previously-dead
 *     `.atlas-placing` rule — the class was defined but never applied)
 *   - a clear-but-quiet banner floats over the active map: "Click the map to
 *     place <name>", or "Tap where <name> is" where a finger pressed last, with
 *     a cancel affordance
 *   - Esc cancels placement (the panic key)
 *
 * The +pin button's own lit state is CSS (`[data-action="pin-element"].active`,
 * applied by element-detail-header when armed) — this module owns the map side.
 */

import { darkenEdge } from './map-edge';
import { isNarrow, openDrawer } from '../../layout/narrow-layout';
import { getState, patchSlice, subscribe } from '../../core/state';
import { worldIsViewOnly } from '../../core/view-only';
import { missingWords, nameOrUnnamed } from '../../core/type-words';
import { inText } from '../../core/bidi';
import { lastWasFinger } from '../../core/last-pointer';

const BANNER_CLASS = 'atlas-map-placement-hint';

function armedElementName(): string | null {
  const placement = getState().ui.pinPlacement;
  if (!placement || placement.elementId === null) return null;
  const el = getState().data.elements.find(e => e.id === placement.elementId);
  // Mid-line ("Click the map to place the unnamed character"); one not in the world says it is missing.
  return el ? nameOrUnnamed(el) : missingWords('element');
}

/** The active (in-document) map container, or null when no map is shown. */
function activeMapContainer(): HTMLElement | null {
  return document.querySelector('.atlas-map-canvas-container');
}

function clearPlacement(): void {
  if (getState().ui.pinPlacement) {
    patchSlice('ui', { ...getState().ui, pinPlacement: null });
  }
}

function renderBanner(words: string, putting: boolean): void {
  const container = activeMapContainer();
  if (!container) return;
  let banner = container.querySelector<HTMLElement>(`.${BANNER_CLASS}`);
  if (!banner) {
    banner = document.createElement('div');
    banner.className = BANNER_CLASS;
    banner.innerHTML =
      `<span class="material-symbols-outlined">ads_click</span>` +
      `<span class="atlas-map-placement-hint-text"></span>` +
      `<button type="button" class="atlas-map-placement-hint-cancel" title="Cancel (Esc)">Cancel</button>`;
    banner.querySelector('.atlas-map-placement-hint-cancel')
      ?.addEventListener('click', clearPlacement);
    // A press on the line is not a press on the map under it.
    for (const ev of ['pointerdown', 'mousedown', 'click', 'dblclick'] as const) banner.addEventListener(ev, e => e.stopPropagation());
    container.appendChild(banner);
    made.add(banner);
  }
  const text = banner.querySelector('.atlas-map-placement-hint-text');
  if (text) text.textContent = words;
  const end = banner.querySelector<HTMLElement>('.atlas-map-placement-hint-cancel')!;
  end.textContent = putting ? 'Done' : 'Cancel';
  end.title = putting ? 'Done (Esc)' : 'Cancel (Esc)';
}

/** Every line made: one on a map kept off the page while another tab shows is out of `document`'s sight. */
const made = new Set<HTMLElement>();
function removeBanners(): void {
  made.forEach(n => n.remove());
  made.clear();
  darkenEdge();
}

/** Install once at boot. Idempotent-safe if called again (adds one subscriber). */
export function installPlacementHintWatcher(): void {
  let lastPlacement: unknown = null;
  subscribe(() => {
    // A view-only world places no pin, so it shows no crosshair or
    // "Click the map" banner either (conv. 149).
    const { ui, data, active } = getState();
    const placement = worldIsViewOnly() ? null : ui.pinPlacement;
    // Laying out belongs to one map of one world a person may change: with another tab, another world, the map
    // gone or the world only read, it is over.
    const tab = ui.rightTabs[ui.rightActiveIndex];
    const out = ui.pinPlacement?.elementId === null ? ui.pinPlacement : null;
    if (out && !(placement && active?.worldId === out.worldId && tab?.kind === 'map' && tab.mapId === out.mapId
      && (data.loading || data.elements.some(e => e.id === out.mapId)))) { clearPlacement(); return; }
    // The same state again, unless its map was built anew (its picture or size changed) and lost the line.
    if (placement === lastPlacement && !(placement && activeMapContainer() && !document.querySelector(`.${BANNER_CLASS}`))) return;
    lastPlacement = placement;
    removeBanners();
    document.querySelectorAll('[data-action="put-location"]').forEach(b => {
      b.classList.toggle('is-active', placement?.elementId === null);
      b.setAttribute('aria-pressed', String(placement?.elementId === null));
    });
    if (placement) {
      document.body.classList.add('atlas-placing');
      const name = armedElementName();
      const finger = lastWasFinger();
      if (placement.elementId === null) renderBanner(`${finger ? 'Tap' : 'Click'} where a Location stands`, true);
      // The tour's own steps quote the line as it has always been.
      else if (name && finger && !document.body.classList.contains('atlas-touring')) renderBanner(`Tap where ${inText(name)} is`, false);
      else if (name) renderBanner(`${finger ? 'Tap' : 'Click'} the map to place ${inText(name)}`, false);
      // The next click belongs on the map, and below 1100px the map is in
      // the right drawer: open it, or the armed pin has nowhere to go.
      if (isNarrow()) openDrawer('right');
    } else {
      document.body.classList.remove('atlas-placing');
      removeBanners();
    }
  });

  // Esc cancels placement — the panic key, matching the tour's rule.
  document.addEventListener('keydown', (e) => {
    // While a pressed map asks its question, Escape is the question's.
    if (e.key === 'Escape' && getState().ui.pinPlacement && !(getState().ui.pinPlacement!.elementId === null && document.querySelector('[data-modal]'))) {
      e.preventDefault();
      clearPlacement();
    }
  });
}
