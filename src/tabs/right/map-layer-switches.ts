/**
 * What a map's toolbar offers for its pins and zones, by what is on the map:
 *
 *   - always: "Put a Location here" (map-put-location.ts), for the first and for every next one; a sign alone
 *     where the switches leave no room for the words (somebody with an empty map pressed the one pin she saw,
 *     and it hid pins there were none of);
 *   - pins, or zones: a switch for each, an eye with its word, and only once there is something to hide;
 *   - hidden: a line on the map that says so, with the press that brings them back.
 *
 * Hidden is for this look at the map only, never kept.
 */
import { worldIsViewOnly } from '../../core/view-only';
import { scheduleLabelDensity } from './map-label-density';
import type { MapTabCacheEntry } from './map-tab-cache';
import { refreshPinsByName } from './map-pins-by-name';
import { standWithZones } from './standing-pins';

type Layer = 'pins' | 'zones';
/** `sign`: what the eye shows, small and filled over its corner; round 0,0, one unit a pixel. */
const WORDS: Record<Layer, { word: string; sign: string }> = {
  pins: { word: 'Pins', sign: '<path fill-rule="evenodd" d="M0 5.2C-1.8 2.8-3.7.9-3.7-1.3A3.7 3.7 0 1 1 3.7-1.3C3.7.9 1.8 2.8 0 5.2ZM0-2.5A1.2 1.2 0 1 0 0-.1A1.2 1.2 0 1 0 0-2.5Z"/>' },
  zones: { word: 'Zones', sign: '<polygon points="0.0,-5.0 4.8,-1.5 2.9,4.0 -2.9,4.0 -4.8,-1.5"/>' },
};

/** A switch: an eye, its word, and where the pane is too narrow for words the small sign of what it shows. */
export function buildLayerSwitch(layer: Layer): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `atlas-map-toolbar-btn atlas-icon-btn-sm atlas-map-switch atlas-map-toolbar-${layer}-btn`;
  btn.setAttribute('data-action', `toggle-${layer}-visibility`);
  btn.innerHTML = `<span class="material-symbols-outlined" data-role="eye"></span><span class="atlas-map-switch-word">${WORDS[layer].word}</span><svg class="atlas-map-switch-sign" viewBox="-6 -6 12 12" aria-hidden="true">${WORDS[layer].sign}</svg>`;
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
  btn.title = 'Put a Location here';
  btn.setAttribute('aria-label', 'Put a Location here');
  btn.setAttribute('aria-pressed', 'false');
  btn.innerHTML = '<span class="material-symbols-outlined" aria-hidden="true">add_location</span><span class="atlas-map-put-words">Put a Location<span class="atlas-map-put-here"> here</span></span>';
  btn.hidden = true;
  return btn;
}

const switchOf = (entry: MapTabCacheEntry, layer: Layer): HTMLElement | null =>
  entry.toolbar.querySelector<HTMLElement>(`[data-action="toggle-${layer}-visibility"]`);

export const layerHidden = (entry: MapTabCacheEntry, layer: Layer): boolean => switchOf(entry, layer)?.classList.contains('is-active') ?? false;

export function setLayerHidden(entry: MapTabCacheEntry, layer: Layer, hidden: boolean): void {
  const btn = switchOf(entry, layer);
  if (!btn || layerHidden(entry, layer) === hidden) return;
  if (layer === 'pins') {
    entry.manager.setPinsLayerVisible(!hidden);
    entry.container.classList.toggle('atlas-map-pins-hidden', hidden); // and who stands at them
    if (!hidden && entry.afterLabels) scheduleLabelDensity(entry); // the names are drawn anew: each finds its room again
  }
  else {
    entry.zoneOverlay?.setLayerVisible(!hidden);
    entry.container.classList.toggle('atlas-map-zones-hidden', hidden);
    refreshPinsByName(entry); // a Pin in an area nobody sees has its sign
    standWithZones(entry); // a change while they were hidden took whoever stands in one away
  }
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
    if (put) put.hidden = worldIsViewOnly();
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
  words.textContent = `${hidden.map(l => WORDS[l].word).join(' and ')} are hidden.`;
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
