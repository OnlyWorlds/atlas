/**
 * The keys while a zone is drawn: Enter asks the name, Escape goes back a step, Shift snaps.
 *
 * Whose key it is gets decided before anything else hears it (capture), and it is acted on after. A press of Enter on
 * a button anywhere is that button's, a field keeps its own keys, a dialog or a placement that waits is asked first.
 * An Escape that is the drawing's is marked, so the drawer round the map stays open.
 */
import { markEscapeOwned } from '../../core/escape-mark';
import { anyModalOpen } from '../../ui/modal-base';

export interface DraftKeys { shiftHeld(): boolean }

const FIELD = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
const CONTROL = `${FIELD}, button, a[href], summary, [role="button"], [role="link"], [role="tab"], [role="option"], [role="menuitem"], [role="treeitem"]`;

export function listenForDraftKeys(on: {
  waitsForKeys: () => boolean;
  escape: () => void;
  enter: () => void;
  shift: (held: boolean) => void;
}): DraftKeys {
  let shift = false;
  let mine: KeyboardEvent | null = null;
  const inside = (e: KeyboardEvent, what: string): boolean => e.target instanceof Element && e.target.closest(what) !== null;
  document.addEventListener('keydown', e => {
    if (e.key === 'Shift') { shift = true; on.shift(true); return; }
    const own = (e.key === 'Escape' && !inside(e, FIELD)) || (e.key === 'Enter' && !inside(e, CONTROL));
    if (!own || !on.waitsForKeys() || anyModalOpen()) return;
    mine = e;
    if (e.key === 'Escape') markEscapeOwned(e);
  }, true);
  document.addEventListener('keydown', e => {
    if (mine !== e) return;
    mine = null;
    e.preventDefault();
    if (e.key === 'Escape') on.escape(); else on.enter();
  });
  document.addEventListener('keyup', e => { if (e.key === 'Shift') { shift = false; on.shift(false); } });
  return { shiftHeld: () => shift };
}
