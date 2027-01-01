/**
 * The line a browser world's home shows while its files land behind it
 * (#865, contract L7'): how far, and to keep the tab open. It counts by
 * itself and its words go when the landing does; a home redrawn meanwhile builds
 * a new one and the old one stops listening.
 *
 * Its room stays (1.172.0): the picture stands under it, and a square that moved up
 * under a finger took the press meant for its neighbour. Home keeps the tallest the
 * line was (`LandingRoom`) through every redraw until it is opened again.
 */
import type { WorldRegistryEntry } from '../core/types';
import { isBrowserWorld } from '../core/browser-worlds';
import { liveLanding, type LandingProgress } from '../store/land-behind';
import { appWords } from '../core/app-words';

const words = (p: LandingProgress) => p.total > 0
  ? (import.meta.env.VITE_ATLAS_SHELL ? appWords('home.landingCount', { done: p.done.toLocaleString(), total: p.total.toLocaleString() }) : `Saving this world in this browser · ${p.done.toLocaleString()} of ${p.total.toLocaleString()} files. Keep this tab open until it finishes.`)
  : (import.meta.env.VITE_ATLAS_SHELL ? appWords('home.landing') : 'Saving this world in this browser. Keep this tab open until it finishes.');

/** The room a landing's line took in this opening of Home, by its world. */
export interface LandingRoom { worldId: string | null; height: number }

export function buildLandingLine(entry: WorldRegistryEntry | undefined, room: LandingRoom = { worldId: null, height: 0 }): HTMLElement | null {
  const landing = entry && isBrowserWorld(entry) ? liveLanding(entry.folder.folder_name) : undefined;
  const line = document.createElement('p');
  const emptied = (): void => {
    line.className = 'atlas-home-landing is-over';
    line.removeAttribute('data-role');
    line.removeAttribute('role');
    line.setAttribute('aria-hidden', 'true');
    line.textContent = '';
    line.style.height = `${room.height}px`;
  };
  if (!landing || landing.state !== 'landing') {
    if (!entry || room.worldId !== entry.id || room.height === 0) return null;
    emptied();
    return line;
  }
  if (room.worldId !== entry!.id) { room.worldId = entry!.id; room.height = 0; }
  /** As tall as it ever was: its numbers grow, and a row may come or go with them. */
  const measure = (): void => {
    if (!line.isConnected) return;
    room.height = Math.max(room.height, line.offsetHeight);
    line.style.minHeight = `${room.height}px`;
  };
  line.className = 'atlas-home-landing';
  line.setAttribute('data-role', 'landing-line');
  line.setAttribute('role', 'status');
  line.textContent = words(landing.progress);
  const off = landing.onProgress(p => {
    if (!line.isConnected && line.dataset.shown) { off(); return; } // a redrawn home has its own
    line.dataset.shown = '1';
    const said = line.textContent?.length;
    line.textContent = words(p);
    // Each look at its height lays Home out: only where the words grew or shrank.
    if (line.textContent.length !== said) measure();
  });
  const done = () => { measure(); off(); emptied(); };
  landing.landed.then(done, done);
  // Once Home stands.
  queueMicrotask(measure);
  return line;
}
