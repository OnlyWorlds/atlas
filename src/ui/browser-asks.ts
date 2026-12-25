/**
 * Said while the browser asks whether Atlas may edit files, on the ways to a folder that has no picker before it and so
 * no `BROWSER_WILL_ASK` on the page: opening a world that lives in a folder, or making one in the OnlyWorlds folder. A
 * browser asks again on a day of its own choosing, and the question alone reads like a warning. The app asks nothing.
 */

import { onBrowserAsks, type AskedFolder } from '../store/handle-vault';
import type { ToastManager } from './toast-manager';

export const BROWSER_ASKS_NOW: Record<AskedFolder, string> = {
  world: "Your browser asks whether Atlas may edit files in this world's folder. Choose Allow to open it.",
  home: 'Your browser asks whether Atlas may edit files in your OnlyWorlds folder. Choose Allow to go on.',
};

export function sayWhenBrowserAsks(toasts: ToastManager): void {
  if (import.meta.env.VITE_ATLAS_SHELL) return;
  onBrowserAsks((folder) => {
    const dedupeKey = `browser-asks:${folder}`;
    toasts.show(BROWSER_ASKS_NOW[folder], 'info', 0, { dedupeKey, sticky: true });
    return () => toasts.dismiss(dedupeKey);
  });
}
