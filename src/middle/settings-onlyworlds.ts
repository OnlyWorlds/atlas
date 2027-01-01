/**
 * Settings → OnlyWorlds tab (workplan D11) — the hub that replaced
 * the Account tab: what OnlyWorlds is, your account credentials, the
 * waypoints, essential links, and a developers corner.
 *
 * The waypoints are the guide's memory (`core/waypoints.ts`, the guide
 * step 1 design note of 2026-10-27): what the open world can do, lit from the
 * world itself; an unlit row's arrow opens its way in. The notes' switch
 * lives here too, and beside it the open world's own: whether Atlas offers a
 * Location to somebody just made (1.129.0).
 */

import { hasFolderMode } from '../core/capabilities';
import { importHash, navigate } from '../core/router';
import { escapeText } from '../core/dom-utils';
import { ToastManager } from '../ui/toast-manager';
import type { WorldsRegistry, WorldRegistryEntry } from '../core/types';
import { renderAccountTab, wireAccountTab } from './settings-account';
import { getState } from '../core/state';
import { worldPin } from '../core/seat';
import { buildV2Adapter } from '../sync/make-online';
import { PATH_WAYPOINTS, RING_WAYPOINTS, OW_COUNCIL_URL, waypointsLit, type WaypointDef } from '../core/waypoints';
import { guideElements, loadGuideState, setNotesOff, showNotesAgain } from '../core/guide';
import { placeMemory, setPlaceOffersOff } from '../core/place-offers';
import { worldIsViewOnly } from '../core/view-only';
import { waitsOnPin } from '../core/saves-online';
import { keepSafeCard } from './home-keepsafe';
import { keepSafeStrand } from './keepsafe-strand';
import { appWords } from '../core/app-words';

const OW_SITE_URL = 'https://onlyworlds.com';
const OW_TOOLKIT_URL = 'https://docs.onlyworlds.com';
const OW_GITHUB_URL = 'https://github.com/OnlyWorlds';
const OW_SDK_URL = 'https://www.npmjs.com/package/@onlyworlds/sdk';
const OW_API_URL = 'https://www.onlyworlds.com/api/v2/docs';

export function renderOnlyWorldsTab(reg: WorldsRegistry, activeWorld: WorldRegistryEntry | undefined): string {
  return `
    <section class="atlas-settings-section atlas-ow-intro">
      <h3>OnlyWorlds</h3>
      <p class="atlas-settings-hint">
        <a href="${OW_SITE_URL}" target="_blank" rel="noopener">OnlyWorlds</a>
        is an open standard for whole worlds: 22 element types, one schema, and
        a free account that stores your worlds online. Atlas keeps your
        worlds in that format, as files other OnlyWorlds tools can read, and
        syncs with your account when you link one.
      </p>
    </section>
    ${renderAccountTab(reg)}
    ${activeWorld?.api ? '<section class="atlas-settings-section" data-role="public-page" hidden></section>' : ''}
    ${renderWaypointsSection(activeWorld)}
    <section class="atlas-settings-section">
      <h3>Links</h3>
      <div class="atlas-ow-links">
        <a href="${OW_SITE_URL}" target="_blank" rel="noopener">onlyworlds.com</a>
        <a href="${OW_TOOLKIT_URL}" target="_blank" rel="noopener">AI toolkit</a>
        <a href="${OW_COUNCIL_URL}" target="_blank" rel="noopener" data-ow-council>Council</a>
        <a href="${OW_GITHUB_URL}" target="_blank" rel="noopener">GitHub</a>
      </div>
    </section>
    <section class="atlas-settings-section">
      <h3>For developers</h3>
      <p class="atlas-settings-hint">The folder is the API: every world is plain JSON on disk, one file per element. Read the type folders and key on each file's internal id. A world kept ${import.meta.env.VITE_ATLAS_SHELL ? appWords('where.inside.frag') : 'in this browser'} is readable by Atlas only, until you ${hasFolderMode() ? 'move it to a folder or ' : ''}download it as one file (Settings, This world).</p>
      <div class="atlas-ow-links">
        <a href="${OW_SDK_URL}" target="_blank" rel="noopener">@onlyworlds/sdk</a>
        <a href="${OW_TOOLKIT_URL}" target="_blank" rel="noopener">Schema reference</a>
        <a href="${OW_API_URL}" target="_blank" rel="noopener">REST API</a>
        ${activeWorld ? `<a href="${importHash(activeWorld.id)}" data-ow-nav="${importHash(activeWorld.id)}">Example world JSON</a>` : ''}
      </div>
    </section>
  `;
}

/**
 * The list as the memory (the guide, step 1): each row lit from the open
 * world itself, never from a stamp, so no count to chase. With no world open
 * the rows show unlit with no way in.
 */
function renderWaypointsSection(activeWorld: WorldRegistryEntry | undefined): string {
  const s = getState();
  const open = !!activeWorld && s.active?.worldId === activeWorld.id;
  const els = open ? s.data.elements : [];
  const keepSafeShowing = open && !!keepSafeCard({ entry: activeWorld, elements: guideElements(els), loading: !!s.data.loading, now: Date.now(), strand: keepSafeStrand(activeWorld.id), waitsOnPin: waitsOnPin(activeWorld, s.registry) });
  const lit = open ? waypointsLit(els, activeWorld, keepSafeShowing) : null;
  const row = (w: WaypointDef): string => {
    const met = !!lit?.[w.id];
    const link = open ? w.link(activeWorld!.id) : null;
    // Unmet cards carry a quiet arrow in the bottom-right corner that opens
    // the feature (Titus's call: an arrow reads more elegant than a text link).
    const arrow = met || !link
      ? ''
      : `<a class="atlas-ow-waypoint-arrow" href="${link}" data-ow-nav="${link}" aria-label="${escapeText(w.action)}" title="${escapeText(w.action)}"><span class="material-symbols-outlined">arrow_forward</span></a>`;
    return `
      <div class="atlas-ow-waypoint ${met ? 'is-met' : ''}" data-waypoint="${w.id}" data-lit="${met}">
        <span class="material-symbols-outlined atlas-ow-waypoint-glyph" aria-hidden="true">${met ? 'check_circle' : w.glyph}</span>
        <div class="atlas-ow-waypoint-text">
          <span class="atlas-ow-waypoint-name">${escapeText(w.name)}</span>
          <span class="atlas-ow-waypoint-concept">${escapeText(w.concept)}</span>
          ${met ? '' : `<span class="atlas-ow-waypoint-action">${escapeText(w.action)}</span>`}
        </div>
        ${arrow}
      </div>
    `;
  };
  const off = loadGuideState().off;
  // The world's own switch, only where an offer can come: a world open here that can be edited, the notes on.
  const placesOff = open && !worldIsViewOnly(activeWorld!.id) ? placeMemory(activeWorld!.id).off === true : null;
  return `
    <section class="atlas-settings-section" data-role="waypoints-section">
      <div class="atlas-ow-waypoints-head"><h3>Waypoints</h3></div>
      <p class="atlas-settings-hint">What ${open ? 'this world' : 'a world'} can do. Each one opens the place it describes.</p>
      <div class="atlas-ow-waypoint-grid">${PATH_WAYPOINTS.map(row).join('')}</div>
      <h4 class="atlas-ow-waypoints-ring">More your world can do</h4>
      <div class="atlas-ow-waypoint-grid">${RING_WAYPOINTS.map(row).join('')}</div>
      <div class="atlas-ow-waypoints-foot">
        <button type="button" class="atlas-btn-ghost" data-action="guide-notes-switch" aria-pressed="${!off}">${off ? 'Notes after what you do: Off' : 'Notes after what you do: On'}</button>
        ${placesOff === null || off ? '' : `<button type="button" class="atlas-btn-ghost" data-action="place-offers-switch" aria-pressed="${!placesOff}">${placesOff ? 'Offer Locations in this world: Off' : 'Offer Locations in this world: On'}</button>`}
        <button type="button" class="atlas-btn-ghost" data-action="guide-notes-again">Show the notes again</button>
      </div>
    </section>
  `;
}

export function wireOnlyWorldsTab(toasts: ToastManager, activeWorld: WorldRegistryEntry | undefined): void {
  wireAccountTab(toasts);
  const root = document.querySelector<HTMLElement>('.atlas-settings');
  if (!root) return;

  // (The replay control moved to the settings NAV chip — see
  // `wireReplayChip` in settings-panel.ts. It is not an OnlyWorlds feature.)

  function refreshSection(): void {
    const section = root!.querySelector<HTMLElement>('[data-role="waypoints-section"]');
    if (!section) return;
    const tmp = document.createElement('div');
    tmp.innerHTML = renderWaypointsSection(activeWorld);
    const fresh = tmp.firstElementChild as HTMLElement | null;
    if (fresh) {
      section.replaceWith(fresh);
      wireWaypointControls();
    }
  }

  function wireWaypointControls(): void {
    root!.querySelector<HTMLButtonElement>('[data-action="guide-notes-switch"]')?.addEventListener('click', () => {
      setNotesOff(!loadGuideState().off);
      refreshSection();
    });
    root!.querySelector<HTMLButtonElement>('[data-action="place-offers-switch"]')?.addEventListener('click', () => {
      if (!activeWorld) return;
      setPlaceOffersOff(activeWorld.id, placeMemory(activeWorld.id).off !== true);
      refreshSection();
      root!.querySelector<HTMLButtonElement>('[data-action="place-offers-switch"]')?.focus({ preventScroll: true });
    });
    root!.querySelector<HTMLButtonElement>('[data-action="guide-notes-again"]')?.addEventListener('click', () => {
      showNotesAgain();
      toasts.info('The notes will show again, once each');
      refreshSection();
    });
    // Internal deep links go through the router (plain href would still work,
    // but navigate keeps history behavior consistent with the rest of atlas).
    root!.querySelectorAll<HTMLAnchorElement>('[data-ow-nav]').forEach((a) => {
      a.addEventListener('click', (e) => {
        e.preventDefault();
        navigate(a.dataset.owNav!);
      });
    });
  }

  wireWaypointControls();
  void showPublicPage(root, activeWorld);
}

/**
 * A linked world whose owner turned its public page on says so, with the
 * address (2026-10-23; `core/public-page.ts`). Read live each time the
 * tab opens, never kept: the switch is keel's. Off, unreachable or refused,
 * the section stays hidden: it is a pointer, not a status.
 */
async function showPublicPage(root: HTMLElement, world: WorldRegistryEntry | undefined): Promise<void> {
  const section = root.querySelector<HTMLElement>('[data-role="public-page"]');
  if (!section || !world?.api) return;
  let url: string | null = null;
  try {
    // A prefixed key reads bare; a ten-digit key's read takes the PIN (1.79.0).
    url = await buildV2Adapter(world.api.api_key, worldPin(world, getState().registry) ?? '').publicPage();
  } catch {
    return;
  }
  // The tab may have been redrawn (its new section asks for itself), or another world opened.
  if (!url || !section.isConnected || getState().active?.worldId !== world.id) return;
  section.innerHTML = `
    <h3>Public page</h3>
    <p class="atlas-settings-hint">This world has a public page on onlyworlds.com: anyone with its address can read it. Its owner turns it on or off on the world's page there.</p>
    <div class="atlas-ow-links"><a href="${escapeText(url)}" target="_blank" rel="noopener" data-public-page>View its public page</a></div>
  `;
  section.hidden = false;
}
