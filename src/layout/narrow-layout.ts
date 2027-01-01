/**
 * The narrow-window layer.
 *
 * Atlas is a three-pane desktop shell whose panes carry hard pixel floors:
 * sidebar 180 + middle 280 + right 240, plus two dividers, is a ~706px hard
 * requirement. Below that the row simply exceeded the viewport and
 * `overflow: hidden` clipped whatever fell off the right edge. There was no
 * horizontal scrollbar anywhere (html, body and .atlas-shell all hide
 * overflow), so the clipped content was not awkward, it was UNREACHABLE: at
 * 768 the map pane lost ~50px, at 640 the entire right pane was off-screen,
 * and at 390 the guided tour, which the landing page happily offers to phone
 * visitors, collapsed into unreadable overlap.
 *
 * Before this module the stylesheet held THREE media queries in ~14,800
 * lines, none of them touching the shell.
 *
 * The model: below a threshold a pane stops being a COLUMN and becomes a
 * DRAWER over the middle pane. Nothing is removed and no capability is
 * gated; the panes are reached by a toggle instead of by being permanently
 * on screen. Two thresholds, because the two panes stop fitting at different
 * widths:
 *
 *   <= 1100px   the right pane (web / maps / charts) becomes a drawer
 *   <= 820px    the sidebar also becomes a drawer
 *   <= 560px    the right drawer takes the whole width, and its row of tabs begins with the way back
 *               (right-pane.ts; outside the tour, by CSS alone)
 *
 * Everything above 1100px is untouched, which is the common desktop case and
 * every existing screenshot.
 *
 * The toggles live in the room-nav strip (see room-nav.ts) and are CSS-gated,
 * so they cost nothing at desktop widths.
 */

import { escapeOwned } from '../core/escape-mark';
import { getState } from '../core/state';
import { afterPress } from '../ui/press';

export const NARROW_RIGHT_MAX = 1100;
export const NARROW_SIDEBAR_MAX = 820;

const CLASS_NARROW = 'atlas-narrow';
const CLASS_NARROW_SIDEBAR = 'atlas-narrow-sidebar';
const CLASS_RIGHT_OPEN = 'atlas-drawer-right-open';
const CLASS_SIDEBAR_OPEN = 'atlas-drawer-sidebar-open';

/** Which drawer, if either, is currently open. */
export type DrawerName = 'right' | 'sidebar';

type Listener = () => void;
const listeners = new Set<Listener>();
const drawerEscapes = new WeakSet<Event>();

/** This Escape closed a drawer: the global deselect-to-home leaves it be. */
export function escapeClosedDrawer(e: Event): boolean {
  return drawerEscapes.has(e);
}

function width(): number {
  return typeof window === 'undefined' ? 1920 : window.innerWidth;
}

export function isNarrow(): boolean {
  return width() <= NARROW_RIGHT_MAX;
}

export function isNarrowSidebar(): boolean {
  return width() <= NARROW_SIDEBAR_MAX;
}

export function isDrawerOpen(name: DrawerName): boolean {
  const cls = name === 'right' ? CLASS_RIGHT_OPEN : CLASS_SIDEBAR_OPEN;
  return document.body.classList.contains(cls);
}

/**
 * Open one drawer, closing the other. Two overlapping drawers on a 390px
 * screen would leave no middle pane visible at all, which is the state this
 * whole module exists to prevent.
 */
export function openDrawer(name: DrawerName): void {
  document.body.classList.toggle(CLASS_RIGHT_OPEN, name === 'right');
  document.body.classList.toggle(CLASS_SIDEBAR_OPEN, name === 'sidebar');
  notify();
}

export function closeDrawers(): void {
  document.body.classList.remove(CLASS_RIGHT_OPEN, CLASS_SIDEBAR_OPEN);
  notify();
}

/** The way back from a drawer over the whole window: it closes, and the focus goes to the strip's toggle it came from. */
export function backFromRightPane(): void {
  closeDrawers();
  // The strip draws its toggle anew when the drawer closes, after a press still in flight.
  afterPress(() => document.querySelector<HTMLElement>('.atlas-room-nav-drawer-btn.is-right')?.focus({ preventScroll: true }));
}

export function toggleDrawer(name: DrawerName): void {
  if (isDrawerOpen(name)) closeDrawers();
  else openDrawer(name);
}

/** Subscribe to breakpoint / drawer changes (the room-nav re-renders on these). */
export function onNarrowChange(fn: Listener): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

function notify(): void {
  for (const fn of listeners) {
    try { fn(); } catch (err) { console.error('[narrow-layout] listener failed', err); }
  }
}

/** The address the map was asked for at: the change of address still on its way does not close it. */
let shownAt: string | null = null;

/**
 * Bring the right pane (the Web, the maps) into view for a press that asked for something in it. Beside the
 * page it is already there; on a narrow window it is a closed drawer, and a map opened in a closed drawer
 * looks like a press that did nothing. Called after the press's own `navigate`, whose hashchange lands a tick
 * later. The tour opens its panes itself (tour-pane.ts).
 */
export function showRightPane(): void {
  if (!isNarrow() || document.body.classList.contains('atlas-touring')) return;
  openDrawer('right');
  shownAt = window.location.hash;
}

/**
 * Is the Web in sight, so that somebody shown in it is seen? Not under the map list or a map, nor in a shut drawer, nor
 * while a story is read or written alone.
 */
export function webInSight(): boolean {
  const { rightTabs, rightActiveIndex } = getState().ui;
  // The family tab is a Character's page's: beside a text the Web stands in its place (`right-pane.ts`).
  if (!['context', 'family'].includes(rightTabs[rightActiveIndex]?.kind)) return false;
  if (isNarrow()) return isDrawerOpen('right');
  return !document.querySelector('.atlas-writing-workspace:is(.is-reading-mode, .is-focus-mode)');
}

let installed = false;

/**
 * Stamp the breakpoint classes and keep them current. Idempotent; safe to
 * call from boot.
 */
export function installNarrowLayout(): void {
  if (installed) return;
  installed = true;

  let lastNarrow: boolean | null = null;
  let lastNarrowSidebar: boolean | null = null;

  const apply = (): void => {
    const narrow = isNarrow();
    const narrowSidebar = isNarrowSidebar();
    if (narrow === lastNarrow && narrowSidebar === lastNarrowSidebar) return;

    document.body.classList.toggle(CLASS_NARROW, narrow);
    document.body.classList.toggle(CLASS_NARROW_SIDEBAR, narrowSidebar);

    // Leaving a breakpoint must not strand a drawer: at desktop width the
    // panes are columns again and an open-drawer class would only confuse the
    // next narrowing.
    if (!narrow) document.body.classList.remove(CLASS_RIGHT_OPEN);
    if (!narrowSidebar) document.body.classList.remove(CLASS_SIDEBAR_OPEN);

    lastNarrow = narrow;
    lastNarrowSidebar = narrowSidebar;
    notify();
  };

  apply();
  window.addEventListener('resize', apply);

  // The scrim: dims the middle pane behind an open drawer and gives the
  // drawer a dismissal target. Without it a drawer reads as a floating slab
  // over live content with no way out but the toggle it came from, which is
  // the "modal with no backdrop" mistake.
  const shell = document.querySelector('.atlas-shell');
  if (shell && !shell.querySelector('.atlas-drawer-scrim')) {
    const scrim = document.createElement('div');
    scrim.className = 'atlas-drawer-scrim';
    scrim.setAttribute('aria-hidden', 'true');
    // Full outside click, matching the app-wide modal discipline: a
    // drag that STARTS inside the drawer and releases on the scrim must not
    // dismiss it, or a text selection eats the panel.
    let downOnScrim = false;
    scrim.addEventListener('pointerdown', (e) => { downOnScrim = e.target === scrim; });
    scrim.addEventListener('pointerup', (e) => {
      if (downOnScrim && e.target === scrim) closeDrawers();
      downOnScrim = false;
    });
    shell.appendChild(scrim);
  }

  // Escape closes a drawer, matching every other dismissible surface in the
  // app. Not capture-phase: zone edit mode captures Escape for vertex work
  // and stealing it here would revert committed drags.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!isDrawerOpen('right') && !isDrawerOpen('sidebar')) return;
    // A list inside the drawer closed itself with this Escape (the Web's lens chip).
    if (escapeOwned(e)) return;
    // A dialog opened over the drawer owns this Escape (the 1.102 code gate's C2).
    if (document.querySelector('.atlas-modal-overlay')) return;
    closeDrawers();
    // Marked, never stopped: the global deselect-to-home after it would also
    // leave the page (the drawer is already closed by the time it asks), and
    // reads the mark; every other Escape listener runs as before (the gate's C1, C3).
    drawerEscapes.add(e);
  });

  // A drawer is a view of the CURRENT room; navigating away should not leave
  // it hanging over the new one. Except during the tour, which owns the
  // drawers: each step navigates and then opens the pane it
  // points at (tour-pane.ts), and this close, landing a tick after the
  // navigation, shut the drawer the step had just opened.
  window.addEventListener('hashchange', (e) => {
    if (document.body.classList.contains('atlas-touring')) return;
    // The address `showRightPane` was called at has landed. A repeat press on the same address carries no
    // newURL (router.ts `navigate`) and closes the drawer as any other does.
    const landed = shownAt !== null && !!e.newURL && window.location.hash === shownAt;
    shownAt = null;
    if (landed) return;
    if (isDrawerOpen('right') || isDrawerOpen('sidebar')) closeDrawers();
  });
}
