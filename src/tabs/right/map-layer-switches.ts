/**
 * What a map's toolbar offers for its pins and zones, by what is on the map:
 *
 *   - no pin yet: "Put a Location here", in the place where the pins' switch comes to stand (somebody with an
 *     empty map pressed the one pin she saw, and it hid pins there were none of);
 *   - pins, or zones: a switch for each, an eye with its word, and only once there is something to hide;
 *   - hidden: a line on the map that says so, with the press that brings them back.
 *
 * Hidden is for this look at the map only, never kept.
 */
import { getState, patchSlice } from '../../core/state';
import { worldIsViewOnly } from '../../core/view-only';
import { ALL_ELEMENT_TYPES } from '../../core/types';
import { loreFor } from '../../core/parlor-room';
import { nameOrUnnamed } from '../../core/type-words';
import { pickElement } from '../../ui/element-picker-modal';
import type { ToastManager } from '../../ui/toast-manager';
import type { MapTabCacheEntry } from './map-tab-cache';

type Layer = 'pins' | 'zones';
const WORDS: Record<Layer, { word: string; glyph: string }> = {
  pins: { word: 'Pins', glyph: 'location_on' },
  zones: { word: 'Zones', glyph: 'pentagon' },
};

/** A switch: an eye, its word, and where the pane is too narrow for words the small sign of what it shows. */
export function buildLayerSwitch(layer: Layer): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `atlas-map-toolbar-btn atlas-icon-btn-sm atlas-map-switch atlas-map-toolbar-${layer}-btn`;
  btn.setAttribute('data-action', `toggle-${layer}-visibility`);
  btn.innerHTML = `<span class="material-symbols-outlined" data-role="eye"></span><span class="atlas-map-switch-word">${WORDS[layer].word}</span><span class="material-symbols-outlined atlas-map-switch-sign">${WORDS[layer].glyph}</span>`;
  btn.hidden = true; // until there is something to hide
  say(btn, layer, false);
  return btn;
}

function say(btn: HTMLElement, layer: Layer, hidden: boolean): void {
  btn.classList.toggle('is-active', hidden);
  btn.querySelector('[data-role="eye"]')!.textContent = hidden ? 'visibility_off' : 'visibility';
  const words = `${hidden ? 'Show' : 'Hide'} ${layer}`;
  btn.title = words;
  btn.setAttribute('aria-label', words);
}

export function buildPutLocation(): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'atlas-map-toolbar-btn atlas-map-put';
  btn.setAttribute('data-action', 'put-location');
  btn.innerHTML = '<span class="material-symbols-outlined" aria-hidden="true">add_location</span><span>Put a Location<span class="atlas-map-put-here"> here</span></span>';
  btn.hidden = true;
  return btn;
}

const switchOf = (entry: MapTabCacheEntry, layer: Layer): HTMLElement | null =>
  entry.toolbar.querySelector<HTMLElement>(`[data-action="toggle-${layer}-visibility"]`);

export const layerHidden = (entry: MapTabCacheEntry, layer: Layer): boolean => switchOf(entry, layer)?.classList.contains('is-active') ?? false;

export function setLayerHidden(entry: MapTabCacheEntry, layer: Layer, hidden: boolean): void {
  const btn = switchOf(entry, layer);
  if (!btn || layerHidden(entry, layer) === hidden) return;
  if (layer === 'pins') entry.manager.setPinsLayerVisible(!hidden);
  else entry.zoneOverlay?.setLayerVisible(!hidden);
  say(btn, layer, hidden);
  drawHiddenLine(entry);
}

/** Beside every sync of the pins or the zones: how many of them this map holds. */
export function noteLayer(entry: MapTabCacheEntry, layer: Layer, count: number): void {
  const btn = switchOf(entry, layer);
  if (btn) btn.hidden = count === 0;
  // The last one went while they were hidden: what comes next is seen.
  if (count === 0) setLayerHidden(entry, layer, false);
  if (layer === 'pins') {
    const put = entry.toolbar.querySelector<HTMLElement>('[data-action="put-location"]');
    if (put) put.hidden = count > 0 || worldIsViewOnly();
  }
}

/** "Pins are hidden. Show them", at the foot of the map, a press for each layer that is. */
function drawHiddenLine(entry: MapTabCacheEntry): void {
  const hidden = (['pins', 'zones'] as const).filter(l => layerHidden(entry, l));
  const old = entry.container.querySelector<HTMLElement>('.atlas-map-hidden-line');
  if (hidden.length === 0) { old?.remove(); return; }
  const line = old ?? document.createElement('div');
  line.className = 'atlas-map-hidden-line';
  line.setAttribute('role', 'status');
  const words = document.createElement('span');
  words.textContent = `${hidden.map(l => WORDS[l].word).join(' and ').replace(' Z', ' z')} are hidden.`;
  const show = document.createElement('button');
  show.type = 'button';
  show.className = 'atlas-map-hidden-show';
  show.setAttribute('data-action', 'show-hidden');
  show.textContent = 'Show them';
  show.addEventListener('click', () => {
    for (const l of hidden) setLayerHidden(entry, l, false);
    // The line goes with its press: the focus stays on the map's own switch.
    switchOf(entry, hidden[0])?.focus({ preventScroll: true });
  });
  line.replaceChildren(words, show);
  // The map under it takes no press and no turn of the wheel meant for the line.
  if (!old) {
    for (const ev of ['pointerdown', 'mousedown', 'click', 'dblclick'] as const) line.addEventListener(ev, e => e.stopPropagation());
    entry.container.appendChild(line);
  }
}

/** Pick a Location or make one, then the map waits for the press that places it (map-placement-hint.ts says so). */
export async function putLocation(entry: MapTabCacheEntry, toasts: ToastManager): Promise<void> {
  if (worldIsViewOnly()) return;
  const arm = (id: string): void => {
    if (getState().active?.worldId !== entry.worldId) return;
    patchSlice('ui', { ...getState().ui, pinPlacement: { elementId: id } });
  };
  const map = getState().data.elements.find(e => e.id === entry.mapId);
  const title = map ? `Which Location goes on ${nameOrUnnamed(map)}?` : 'Which Location goes here?';
  const makeNew = (name: string): void => {
    void import('../../ui/element-create-modal').then(({ ElementCreateModal, isCreatableType }) => new ElementCreateModal(toasts, {
      initialType: 'location',
      initialName: name,
      excludeTypes: ALL_ELEMENT_TYPES.filter(t => t !== 'location' && isCreatableType(t)),
      suppressNavigate: true,
      title: 'New Location',
      afterCreate: arm,
    }).open());
  };
  if (!loreFor(null).some(e => e.type === 'location')) { makeNew(''); return; }
  const picked = await pickElement({ restrictToType: 'location', title, create: { label: 'New Location', run: makeNew } });
  if (picked) arm(picked.id);
}
