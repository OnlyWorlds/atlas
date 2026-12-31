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
 *     a cancel affordance. While Locations are laid out one after another it says
 *     "Tap where a Location stands", or names the one alone left (`oneToPut`), with
 *     "Another one" beside Done; it follows the world as it changes
 *   - Esc cancels placement (the panic key)
 *
 * The +pin button's own lit state is CSS (`[data-action="pin-element"].active`,
 * applied by element-detail-header when armed) — this module owns the map side.
 */

import { darkenEdge } from './map-edge';
import { oneToPut } from './map-left-to-put';
import { isNarrow, openDrawer } from '../../layout/narrow-layout';
import { getState, patchSlice, subscribe } from '../../core/state';
import { worldIsViewOnly } from '../../core/view-only';
import { missingWords, nameOrUnnamed } from '../../core/type-words';
import { inText } from '../../core/bidi';
import { lastWasFinger } from '../../core/last-pointer';

const BANNER_CLASS = 'atlas-map-placement-hint';
/** Done or Cancel; the press that makes a map larger (map-edge.ts) stands beside it in the same dress. */
const END = '.atlas-map-placement-hint-acts > .atlas-map-placement-hint-cancel';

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

/** "Another one": the press after it asks which Location, though one alone is left. */
function askForAnother(): void {
  const { ui } = getState();
  if (ui.pinPlacement?.elementId === null) patchSlice('ui', { ...ui, pinPlacement: { ...ui.pinPlacement, another: true } });
}

/** The line while Locations are laid out. `verb`: the hand that armed the map, "Tap" or "Click". */
function renderPutting(verb: string): void {
  const one = oneToPut();
  renderBanner(one ? [`${verb} where `, inText(nameOrUnnamed(one)), ' stands'] : `${verb} where a Location stands`, true);
}

/** `words`: the line, or what stands before a name, the name, and what stands after it, so that the name alone is cut. */
function renderBanner(words: string | [string, string, string], putting: boolean): void {
  const container = activeMapContainer();
  if (!container) return;
  let banner = container.querySelector<HTMLElement>(`.${BANNER_CLASS}`);
  if (!banner) {
    banner = document.createElement('div');
    banner.className = BANNER_CLASS;
    banner.innerHTML =
      `<span class="material-symbols-outlined">ads_click</span>` +
      `<span class="atlas-map-placement-hint-text"></span>` +
      `<span class="atlas-map-placement-hint-acts">` +
      `<button type="button" class="atlas-map-placement-hint-another" data-action="another-one">Another one</button>` +
      `<button type="button" class="atlas-map-placement-hint-cancel" title="Cancel (Esc)">Cancel</button></span>`;
    banner.querySelector(END)?.addEventListener('click', clearPlacement);
    banner.querySelector('[data-action="another-one"]')?.addEventListener('click', askForAnother);
    // A press on the line is not a press on the map under it.
    for (const ev of ['pointerdown', 'mousedown', 'click', 'dblclick'] as const) banner.addEventListener(ev, e => e.stopPropagation());
    container.appendChild(banner);
    made.add(banner);
  }
  const named = Array.isArray(words);
  const text = banner.querySelector('.atlas-map-placement-hint-text');
  if (text && text.textContent !== (named ? words.join('') : words)) {
    if (named) {
      const name = document.createElement('span');
      name.className = 'atlas-map-placement-hint-name';
      name.textContent = name.title = words[1];
      text.replaceChildren(words[0], name, words[2]);
    } else text.textContent = words;
  }
  banner.classList.toggle('has-one', named);
  banner.querySelector<HTMLElement>('[data-action="another-one"]')!.hidden = !named;
  const end = banner.querySelector<HTMLElement>(END)!;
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
  let verb = 'Click';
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
    if (placement === lastPlacement && !(placement && activeMapContainer() && !document.querySelector(`.${BANNER_CLASS}`))) {
      // The line of a map that waits for Locations follows the world: what is left to put may have changed.
      if (placement?.elementId === null) renderPutting(verb);
      return;
    }
    lastPlacement = placement;
    const hadFocus = document.activeElement?.closest(`.${BANNER_CLASS}`) != null;
    removeBanners();
    document.querySelectorAll('[data-action="put-location"]').forEach(b => {
      b.classList.toggle('is-active', placement?.elementId === null);
      b.setAttribute('aria-pressed', String(placement?.elementId === null));
    });
    if (placement) {
      document.body.classList.add('atlas-placing');
      const name = armedElementName();
      const finger = lastWasFinger();
      verb = finger ? 'Tap' : 'Click';
      if (placement.elementId === null) renderPutting(verb);
      // The tour's own steps quote the line as it has always been.
      else if (name && finger && !document.body.classList.contains('atlas-touring')) renderBanner(`Tap where ${inText(name)} is`, false);
      else if (name) renderBanner(`${verb} the map to place ${inText(name)}`, false);
      // "Another one" was pressed by a key, and its line is a new one.
      if (hadFocus) document.querySelector<HTMLElement>(`.${BANNER_CLASS} ${END}`)?.focus({ preventScroll: true });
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
