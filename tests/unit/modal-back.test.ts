/** Back closes the window on top (Atlas 1.182.0): at once where nothing in it is lost, at the second press where something is. */
import { afterEach, beforeEach, expect, it } from 'vitest';
import { BACK_AGAIN, BaseModal, installBackClosesModal } from '../../src/ui/modal-base';

class Ask extends BaseModal {
  constructor(private readonly inside: string) { super(); }
  open(): this {
    const { overlay, body } = this.buildModalShell({ title: 'Ask', cross: true });
    body.innerHTML = this.inside;
    this.modal = overlay;
    this.show();
    return this;
  }
  lock(): void { this.dismissLocked = true; }
  close(): void { this.hide(); }
}
let nav: EventTarget;
let said: string[];
let off: () => void;
const up = (): boolean => document.querySelector('.atlas-modal-overlay') !== null;
/** Back; answers whether the page was held. */
function back(over: Record<string, unknown> = {}): boolean {
  const e = Object.assign(new Event('navigate', { cancelable: over.cancelable !== false }), { navigationType: 'traverse', destination: { sameDocument: true } }, over.type ?? {});
  return !nav.dispatchEvent(e);
}
const type = (sel: string, text: string): void => {
  const f = document.querySelector<HTMLInputElement>(sel)!;
  f.value = text;
  f.dispatchEvent(new Event('input', { bubbles: true }));
};
beforeEach(() => { nav = new EventTarget(); said = []; off = installBackClosesModal(w => said.push(w), nav); });
afterEach(() => { off(); document.body.innerHTML = ''; });

it('closes it and holds the page; the next Back goes', () => {
  new Ask('<input>').open();
  expect([back(), up(), back(), said]).toEqual([true, false, false, []]);
});
it('keeps what was typed at the first Back, and says so', () => {
  const m = new Ask('<input>').open();
  type('input', 'Aagje');
  expect([back(), up(), said]).toEqual([true, true, [BACK_AGAIN]]);
  expect([back(), up()]).toEqual([true, false]);
  m.open();
  expect([back(), up()], 'the next one begins anew').toEqual([true, false]);
});
it('a link shown only now counts as typed, a search does not', () => {
  new Ask('<p data-shown-once>link</p>').open();
  expect([back(), up()]).toEqual([true, true]);
  back();
  new Ask('<input data-let-go>').open();
  type('input', 'Aag');
  expect([back(), up()]).toEqual([true, false]);
});
it('a page that cannot be held: the window goes with it, and stands where it holds something', () => {
  new Ask('<input>').open();
  expect([back({ cancelable: false }), up()]).toEqual([false, false]);
  const m = new Ask('<input>').open();
  type('input', 'Aagje');
  expect([back({ cancelable: false }), up()]).toEqual([false, true]);
  m.close();
});
it('leaves a locked one, a press inside Atlas and another site alone', () => {
  const m = new Ask('<input>').open();
  expect([back({ type: { navigationType: 'push' } }), back({ type: { destination: { sameDocument: false } } }), up()]).toEqual([false, false, true]);
  m.lock();
  expect([back(), up()]).toEqual([false, true]);
});
