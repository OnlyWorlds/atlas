/**
 * The one spot on a map for a line of words with presses: under its toolbar, at the canvas's upper edge, where a
 * phone's keyboard never comes. The drawing strip, the question of a shape's name and the bar after it take turns in
 * it. It lies beside the canvas, not inside it, so a press on it is never a press on the map.
 */
export function barSlotOf(entry: { wrapper: HTMLElement; container: HTMLElement }): HTMLElement {
  const old = entry.wrapper.querySelector<HTMLElement>(':scope > .atlas-map-bar-slot');
  if (old) return old;
  const slot = document.createElement('div');
  slot.className = 'atlas-map-bar-slot';
  entry.wrapper.insertBefore(slot, entry.container.parentElement === entry.wrapper ? entry.container : null);
  return slot;
}
