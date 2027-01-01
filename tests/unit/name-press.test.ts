/**
 * A press on a name in the text (1.172.0): a finger's shows the card and links nothing, a mouse's does what it did, and
 * the card's words, its presses and what takes it away.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TextSelection } from '@tiptap/pm/state';
import { getState, patchSlice } from '../../src/core/state';
import { defaultRegistry, type Element, type WorldRegistryEntry } from '../../src/core/types';
import { elementHash } from '../../src/core/router';
import { escapeOwned } from '../../src/core/escape-mark';
import { AUTOLINK_PLUGIN_KEY } from '../../src/middle/writing-workspace-autolink';
import { createChipPreview, type ChipPreviewController } from '../../src/middle/writing-workspace-chip-preview';
import { mountWorkspaceEditor, type WorkspaceEditorHandle } from '../../src/middle/writing-workspace-editor';
import { namePresses } from '../../src/middle/writing-workspace-name-press';

const W = 'w-press';
const A = '0192a000-0000-7000-8000-000000000d01';
const O = '0192a000-0000-7000-8000-000000000d02';
const Q = '0192a000-0000-7000-8000-000000000c01';
const el = (id: string, type: string, name: string, extra: Record<string, unknown> = {}) => ({ id, type, name, ...extra }) as unknown as Element;

let preview: ChipPreviewController;
let handle: WorkspaceEditorHandle;
let asked: string[];
const onContext = (e: Event): void => { asked.push((e as CustomEvent).detail.id); };
const card = () => document.querySelector<HTMLElement>('.atlas-chip-preview[data-state="shown"]');
const parts = () => [...card()!.children].map(c => [...c.childNodes].filter(n => !(n as HTMLElement).hasAttribute?.('aria-hidden')).map(n => n.textContent).join('').replace(/\s+/g, ' ').trim());
const acts = () => [...card()!.querySelectorAll<HTMLElement>('.atlas-chip-preview-acts > *')];
const dotted = (name: string) => [...document.querySelectorAll<HTMLElement>('.atlas-autolink-hint')].find(h => h.textContent === name)!;
const linked = (name: string) => [...document.querySelectorAll<HTMLElement>('.atlas-element-chip')].find(h => h.textContent === name)!;
const wide = (w: number) => { (window as { innerWidth: number }).innerWidth = w; };

async function open(markdown: string, people: Element[], more: { readOnly?: boolean; root?: string } = {}): Promise<void> {
  patchSlice('registry', { ...defaultRegistry(), worlds: [{ id: W, name: 'W', state: 'local-only' } as WorldRegistryEntry] });
  patchSlice('active', { worldId: W, meta: { id: W, name: 'W' } } as never);
  patchSlice('data', { elements: people, loading: false } as never);
  const target = document.body.appendChild(document.createElement('div'));
  target.className = more.root ?? '';
  preview = createChipPreview(target);
  handle = mountWorkspaceEditor({ target, initialMarkdown: markdown, onUpdate: () => {}, autolinkSeed: { elements: people }, editable: !more.readOnly, ...namePresses(preview) });
  // The editor hears presses from its next turn on.
  await new Promise(r => setTimeout(r, 0));
}
/** jsdom has no PointerEvent. */
const down = (pointerType: string): Event => Object.assign(new Event('pointerdown', { bubbles: true }), { pointerType });
/** A press as the browser and the editor bring it: down, the editor's own press on a word, the click. */
function press(at: HTMLElement, pointerType: string): void {
  at.dispatchEvent(down(pointerType));
  const view = handle.editor.view;
  const deco = AUTOLINK_PLUGIN_KEY.getState(view.state)!.decorations.find().find(d => at.classList.contains('atlas-autolink-hint') && view.state.doc.textBetween(d.from, d.to) === at.textContent);
  const event = new MouseEvent('mouseup', { bubbles: true, button: 0 });
  Object.defineProperty(event, 'target', { value: at });
  if (deco && !view.someProp('handleClick', f => f(view, deco.from + 1, event))) view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, deco.from + 1)));
  if (at.isConnected) at.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
}
const key = (k: string) => { const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }); handle.editor.view.dom.dispatchEvent(e); return e; };

const ANDERS = el(A, 'character', 'Anders', { description: 'He keeps the **light**.' });
const ODA = el(O, 'character', 'Oda');
const QUAY = el(Q, 'location', 'The quay');

/** What stands on the right. */
const right = (kind: string) => patchSlice('ui', { ...getState().ui, rightTabs: [{ kind }] as never, rightActiveIndex: 0 });

beforeEach(() => { asked = []; wide(1440); right('context'); document.addEventListener('atlas:context-select-element', onContext); });
afterEach(() => {
  document.removeEventListener('atlas:context-select-element', onContext);
  handle.destroy();
  preview.destroy();
  localStorage.clear();
  document.body.innerHTML = '';
  window.location.hash = '';
  patchSlice('active', null);
  patchSlice('registry', defaultRegistry());
  patchSlice('data', { elements: [], loading: false } as never);
  wide(1024);
});

describe('a dotted name', () => {
  for (const hand of ['touch', 'pen']) it(`under a ${hand}: who that is, Open and Link the name here; nothing is linked, and the caret is there`, async () => {
    await open('Then Anders came.', [ANDERS]);
    press(dotted('Anders'), hand);
    expect(linked('Anders')).toBeUndefined();
    expect(parts()).toEqual(['Anders', 'He keeps the light.', 'Character', 'Open Anders Link the name here']);
    expect(handle.editor.state.selection.$from.parentOffset).toBe(6);
    // Link it: what a click does.
    acts()[1].click();
    expect(linked('Anders').dataset.id).toBe(A);
    expect(handle.getMarkdown()).toBe(`Then [Anders](ow://character/${A}) came.`);
    expect(card()).toBeNull();
  });
  it('under a mouse a click links it, as it did', async () => {
    await open('Then Anders came.', [ANDERS]);
    press(dotted('Anders'), 'mouse');
    expect(linked('Anders')).toBeDefined();
    expect(card()).toBeNull();
  });
  it('in a view-only world: the card has Open alone, by either hand, and nothing is linked', async () => {
    await open('Then Anders came.', [ANDERS], { readOnly: true });
    for (const hand of ['touch', 'mouse']) {
      press(dotted('Anders'), hand);
      expect([hand, acts().map(a => a.textContent), linked('Anders')]).toEqual([hand, ['Open Anders'], undefined]);
      preview.hideNow();
    }
  });
  it('under the guided tour a finger links it, as the tour says', async () => {
    localStorage.setItem('atlas_tour_v1', JSON.stringify({ active: true }));
    await open('Then Anders came.', [ANDERS]);
    press(dotted('Anders'), 'touch');
    expect(linked('Anders')).toBeDefined();
    expect(card()).toBeNull();
  });
  it('while the story is read its dotted names have no line, and a finger on one does nothing', async () => {
    await open('Then Anders came.', [ANDERS], { root: 'is-reading-mode' });
    press(dotted('Anders'), 'touch');
    expect([card(), linked('Anders')]).toEqual([null, undefined]);
  });
});

describe('a linked name', () => {
  const text = `Then [Anders](ow://character/${A}) came.`;
  it('under a finger: the card, no press to link; under a mouse the right pane', async () => {
    await open(text, [ANDERS]);
    press(linked('Anders'), 'touch');
    expect(acts().map(a => a.textContent)).toEqual(['Open Anders']);
    expect(asked).toEqual([]);
    press(linked('Anders'), 'mouse');
    expect([card(), asked]).toEqual([null, [A]]);
  });
  it('under a mouse where the map list or a map stands on the right: the card, since nothing else would answer', async () => {
    for (const kind of ['map-index', 'map']) {
      await open(text, [ANDERS]);
      right(kind);
      press(linked('Anders'), 'mouse');
      expect([card() !== null, asked], kind).toEqual([true, []]);
      handle.destroy(); preview.destroy(); document.body.innerHTML = '';
    }
    // The Web stands in the family tree's place beside a text.
    await open(text, [ANDERS]);
    right('family');
    press(linked('Anders'), 'mouse');
    expect([card(), asked]).toEqual([null, [A]]);
  });
  it('the card goes with a name that is not there any more, and stays while it is', async () => {
    await open('Then Anders came.', [ANDERS]);
    press(dotted('Anders'), 'touch');
    handle.refreshAutolink([ANDERS, ODA]); preview.look();
    expect(card()).not.toBeNull();
    handle.refreshAutolink([el(A, 'character', 'Andrea')]); preview.look();
    expect(card()).toBeNull();
  });
  it('under a mouse where the right pane is not in sight: the card; with its drawer open, the pane', async () => {
    wide(900);
    await open(text, [ANDERS]);
    press(linked('Anders'), 'mouse');
    expect([card() !== null, asked]).toEqual([true, []]);
    document.body.classList.add('atlas-drawer-right-open');
    press(linked('Anders'), 'mouse');
    document.body.classList.remove('atlas-drawer-right-open');
    expect([card(), asked]).toEqual([null, [A]]);
  });
});

describe('the card\'s words', () => {
  const text = `Fog. Oda rows at night. Then [Oda](ow://character/${O}) came to [The quay](ow://location/${Q}).\n\nNobody saw [Oda](ow://character/${O}).`;
  const chips = () => [...document.querySelectorAll<HTMLElement>('.atlas-element-chip')];
  it('where nothing is described, the sentence they first stand in, by a link or by name', async () => {
    await open(text, [ODA, QUAY]);
    press(chips()[2], 'touch');
    expect(parts()).toEqual(['Oda', 'Oda rows at night.', 'Character', 'Open Oda']);
  });
  it('and nothing where that is the one that was pressed; nowhere that something is missing', async () => {
    await open(text, [ODA, QUAY]);
    press(chips()[1], 'touch');
    expect(parts()).toEqual(['The quay', 'Location', 'Open The quay']);
    preview.hideNow();
    vi.useFakeTimers();
    try { preview.scheduleHoverShow(chips()[1], Q, 'location', () => null); vi.advanceTimersByTime(500); } finally { vi.useRealTimers(); }
    expect(parts()).toEqual(['The quay', 'Location', 'Open The quay']);
  });
  it('markup in a name and a text is words; one without a name has its unnamed form; one only known of says so', async () => {
    await open(`Then [x](ow://character/${A}), [y](ow://character/${O}) and [z](ow://location/${Q}).`, [
      el(A, 'character', '<i>An</i>', { description: '<b>He</b> & she' }), el(O, 'character', '  ', { description: 'D.' }), el(Q, 'location', 'The quay', { known_of: true })]);
    press(chips()[0], 'touch');
    expect(card()!.querySelector('i, b')).toBeNull();
    expect(parts().slice(0, 2)).toEqual(['<i>An</i>', expect.stringContaining('He')]);
    press(chips()[1], 'touch');
    expect([parts()[0], acts()[0].textContent]).toEqual(['The unnamed character', 'Open the unnamed character']);
    press(chips()[2], 'touch');
    expect(parts()).toEqual(['The quay', 'Known of: you know only what anyone could see of The quay.', 'Location', 'Open The quay']);
  });
});

describe('the card goes', () => {
  const show = async () => { await open('Then Anders came. And Oda.', [ANDERS, ODA]); press(dotted('Anders'), 'touch'); expect(card()).not.toBeNull(); };
  it('at Escape, which is its own', async () => {
    await show();
    const e = key('Escape');
    expect([card(), escapeOwned(e), e.defaultPrevented]).toEqual([null, true, true]);
    expect(escapeOwned(key('Escape'))).toBe(false);
  });
  it('at a press elsewhere, not at one on it or on the name; and at a letter, by a key or by a phone\'s keyboard', async () => {
    await show();
    dotted('Anders').dispatchEvent(down('touch'));
    acts()[0].dispatchEvent(down('touch'));
    key('Shift');
    expect(card()).not.toBeNull();
    document.body.dispatchEvent(down('touch'));
    expect(card()).toBeNull();
    press(dotted('Anders'), 'touch');
    key('a');
    expect(card()).toBeNull();
    press(dotted('Anders'), 'touch');
    handle.editor.view.dom.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, data: 'a', inputType: 'insertText' }));
    expect(card()).toBeNull();
  });
  it('at a scroll of the text by the hand, not at the one the keyboard\'s coming makes', async () => {
    await show();
    const scroller = handle.editor.view.dom.parentElement!;
    scroller.dispatchEvent(new Event('scroll'));
    expect(card()).not.toBeNull();
    scroller.dispatchEvent(new Event('touchmove', { bubbles: true }));
    card()!.dispatchEvent(new Event('scroll'));
    expect(card()).not.toBeNull();
    scroller.dispatchEvent(new Event('scroll'));
    expect(card()).toBeNull();
  });
  it('with Open, to their page; and a press on it takes no focus from the text', async () => {
    await show();
    const mouse = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    acts()[0].dispatchEvent(mouse);
    expect(mouse.defaultPrevented).toBe(true);
    acts()[0].click();
    expect([window.location.hash, card()]).toEqual([elementHash(W, A), null]);
    expect(getState().active!.worldId).toBe(W);
  });
});
