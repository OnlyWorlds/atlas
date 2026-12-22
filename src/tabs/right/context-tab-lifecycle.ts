/**
 * The two tabs that are always there: the Web (`context`) at index 0 of the
 * right pane's tab list and the family tree (`family`) at index 1. Never
 * auto-activated and never removed by a person (neither has a close). The
 * family tab is drawn only while a Character's page is open; the list keeps
 * its place all the same, so no index moves as pages change.
 *
 * On install the two are put in their places, and `rightActiveIndex` is moved
 * with the tab that was active. A state subscriber puts them back when some
 * other path writes a list without them (the tour's reset, a restored list
 * from an older version): a cheap check, and a write only when it is broken.
 *
 * What each shows is derived from the URL at render time
 * (`context-tab.ts`, `family-tab.ts`), never from the tab.
 */

import { getState, patchSlice, subscribe, type RightTabRef } from '../../core/state';

const FIXED = ['context', 'family'] as const;

const inPlace = (tabs: readonly RightTabRef[]): boolean => FIXED.every((kind, i) => tabs[i]?.kind === kind);

/** The list with the fixed tabs first and the active index following its tab; null when nothing is out of place. */
export function withFixedTabs(tabs: readonly RightTabRef[], active: number): { tabs: RightTabRef[]; active: number } | null {
  if (inPlace(tabs)) return null;
  const fixed = FIXED.map(kind => tabs.find(t => t.kind === kind) ?? { kind });
  const rest = tabs.filter(t => !(FIXED as readonly string[]).includes(t.kind));
  const next = [...fixed, ...rest];
  const was = tabs[active];
  const at = was ? next.indexOf(was) : -1;
  return { tabs: next, active: at >= 0 ? at : Math.min(Math.max(active, 0), next.length - 1) };
}

function ensureFixedTabs(): void {
  const ui = getState().ui;
  const next = withFixedTabs(ui.rightTabs, ui.rightActiveIndex);
  if (next) patchSlice('ui', { ...ui, rightTabs: next.tabs, rightActiveIndex: next.active });
}

/**
 * Install the lifecycle. Runs the invariant once immediately and subscribes
 * to state for defensive re-application. Returns a teardown.
 */
export function installContextTabLifecycle(): () => void {
  ensureFixedTabs();
  return subscribe(ensureFixedTabs);
}
