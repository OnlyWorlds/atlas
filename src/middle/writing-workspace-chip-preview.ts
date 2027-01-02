/**
 * The card of a name in the text: who that is, in their own words, and a press to their page. Two ways to it:
 *   - Hover (a mouse resting on a linked name): after a moment, gone when the mouse leaves the name and the card.
 *   - A press (`showSticky`; which presses, `writing-workspace-name-press.ts`): it stays until a press elsewhere, a key,
 *     a scroll of the text or Escape. On a dotted name it also links it.
 *
 * Under the name stand the first words of the description, or, where nobody is described, the sentence they first stand
 * in, in the open text (`core/first-sentence.ts`); under those the type's word. Nothing says that something is missing.
 *
 * The card stands in what is seen, a phone's keyboard up (`visualViewport`), over or under the line the name is in and
 * never on it. Its presses take neither the caret nor the keyboard: the page the writer is in stays as it was until one
 * of them acts. One card per mounted editor, reused for every name.
 */

import { inText } from '../core/bidi';
import { excerpt } from '../core/excerpt';
import { markEscapeOwned } from '../core/escape-mark';
import { getState } from '../core/state';
import { navigate, elementHash } from '../core/router';
import { ELEMENT_ICONS } from '../core/constants';
import { nameOrUnnamed, typeNameStart } from '../core/type-words';
import type { Element } from '../core/types';
import { escapeText } from '../core/dom-utils';
import { lookupHeldId } from '../core/ow-links';
import { isKnownOf, knownOfLine } from '../sync/known-of';
import { pictureAddress } from '../core/own-picture';

// A longer open delay (Titus) — the card popped a touch eagerly at
// 220ms while reading past linked words; 480ms waits for a deliberate rest.
const HOVER_OPEN_DELAY_MS = 480;
const HOVER_CLOSE_DELAY_MS = 140;
/** A finger in the text brings the keyboard, and the browser scrolls the caret over it: that is no scroll of the writer's. */
const KEYBOARD_COMES_MS = 900;
const GAP = 8;

export interface StickyOptions {
  /** A finger's press: the card's own are 44 px high. */
  finger?: boolean;
  /** The sentence they first stand in, asked only where nothing is described. */
  sentence?: () => string | null;
  /** On a dotted name that may be linked. */
  link?: () => void;
}

export interface ChipPreviewController {
  /** Hook chip mouseenter to schedule a hover-open after the delay. */
  scheduleHoverShow: (chip: HTMLElement, elementId: string, elementType: string, sentence?: () => string | null) => void;
  /** Hook chip mouseleave to schedule a hide (unless mouse moved into the card). */
  scheduleHoverHide: () => void;
  /** A press on a name: the card stays. */
  showSticky: (name: HTMLElement, elementId: string, elementType: string, opts?: StickyOptions) => void;
  /** The text was drawn again: the card goes with a name that is not there any more. */
  look: () => void;
  /** Hide immediately (called on editor teardown). */
  hideNow: () => void;
  /** Remove the card from the DOM and detach all listeners. */
  destroy: () => void;
}

export function createChipPreview(_workspaceRoot: HTMLElement): ChipPreviewController {
  const card = document.createElement('div');
  card.className = 'atlas-chip-preview';
  card.setAttribute('role', 'tooltip');
  card.dataset.state = 'hidden';
  document.body.appendChild(card);

  let openTimer: number | null = null;
  let closeTimer: number | null = null;
  let sticky = false;
  let currentChip: HTMLElement | null = null;
  /** Until then a scroll is the keyboard's coming, and the card goes along. */
  let calmUntil = 0;

  function clearTimers(): void {
    if (openTimer !== null) { window.clearTimeout(openTimer); openTimer = null; }
    if (closeTimer !== null) { window.clearTimeout(closeTimer); closeTimer = null; }
  }

  function paint(el: Element | null, opts: StickyOptions): void {
    if (!el) {
      card.innerHTML = `
        <div class="atlas-chip-preview-empty">
          <span class="material-symbols-outlined" aria-hidden="true">link_off</span>
          <span>Linked element not found.</span>
        </div>
      `;
      return;
    }
    const said = excerpt(el.description, 220) || opts.sentence?.() || '';
    const imageUrl = pictureAddress(el.image_url);
    const worldId = getState().active?.worldId ?? '';
    const name = nameOrUnnamed(el);

    card.innerHTML = `
      <div class="atlas-chip-preview-header">
        <span class="material-symbols-outlined atlas-chip-preview-icon" aria-hidden="true">${escapeText(ELEMENT_ICONS[el.type] ?? 'category')}</span>
        <span class="atlas-chip-preview-name" dir="auto">${escapeText(nameOrUnnamed(el, { start: true }))}</span>
      </div>
      ${imageUrl ? `<img class="atlas-chip-preview-image" src="${escapeText(imageUrl)}" alt="" />` : ''}
      ${said ? `<p class="atlas-chip-preview-desc" dir="auto">${escapeText(said)}</p>` : ''}
      ${isKnownOf(el) ? `<p class="atlas-chip-preview-known">${escapeText(knownOfLine(inText(name)))}</p>` : ''}
      <div class="atlas-chip-preview-type">${escapeText(typeNameStart(el.type, { supertype: el.supertype }))}</div>
      <div class="atlas-chip-preview-acts">
        <a class="atlas-chip-preview-open" href="${escapeText(worldId ? elementHash(worldId, el.id) : '#')}">Open ${escapeText(inText(name))}</a>
      </div>
    `;
    // The picture's height is known once it is here.
    card.querySelector('img')?.addEventListener('load', place);
    card.querySelector('.atlas-chip-preview-open')!.addEventListener('click', (e) => {
      e.preventDefault();
      hide();
      if (worldId && getState().active?.worldId === worldId) navigate(elementHash(worldId, el.id));
    });
    const { link } = opts;
    if (!link) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'atlas-chip-preview-link';
    b.textContent = 'Link the name here';
    b.addEventListener('click', () => { hide(); link(); });
    card.querySelector('.atlas-chip-preview-acts')!.appendChild(b);
  }

  /** Under the line the name is in, or over it where there is no room, inside what is seen; where neither has room, the larger, its words cut. */
  function place(): void {
    if (!currentChip?.isConnected || card.dataset.state !== 'shown') return;
    const rects = [...currentChip.getClientRects()];
    const box = currentChip.getBoundingClientRect();
    const top = Math.min(box.top, ...rects.map(r => r.top));
    const bottom = Math.max(box.bottom, ...rects.map(r => r.bottom));
    const vv = window.visualViewport;
    const seen = { left: vv?.offsetLeft ?? 0, top: vv?.offsetTop ?? 0, width: vv?.width ?? window.innerWidth, height: vv?.height ?? window.innerHeight };
    const under = seen.top + seen.height - bottom - 2 * GAP;
    const over = top - seen.top - 2 * GAP;
    card.style.maxHeight = '';
    const tall = card.offsetHeight;
    const goesUnder = tall <= under || (tall > over && under >= over);
    card.style.maxHeight = `${Math.max(0, goesUnder ? under : over)}px`;
    const left = Math.max(seen.left + GAP, Math.min(rects[0]?.left ?? box.left, seen.left + seen.width - card.offsetWidth - GAP));
    card.style.left = `${left}px`;
    card.style.top = `${goesUnder ? bottom + GAP : top - GAP - card.offsetHeight}px`;
  }

  function show(chip: HTMLElement, elementId: string, opts: StickyOptions, stickyMode: boolean): void {
    clearTimers();
    currentChip = chip;
    sticky = stickyMode;
    const elements = getState().data.elements;
    const el = lookupHeldId(elementId, id => elements.find(e => e.id === id)) ?? null;
    paint(el, opts);
    card.dataset.state = 'shown';
    card.dataset.mode = stickyMode ? 'sticky' : 'hover';
    card.dataset.hand = opts.finger ? 'finger' : 'mouse';
    card.setAttribute('role', stickyMode ? 'group' : 'tooltip');
    if (stickyMode && el) card.setAttribute('aria-label', nameOrUnnamed(el, { start: true })); else card.removeAttribute('aria-label');
    calmUntil = opts.finger ? Date.now() + KEYBOARD_COMES_MS : 0;
    place();
  }

  function hide(): void {
    clearTimers();
    card.dataset.state = 'hidden';
    sticky = false;
    currentChip = null;
  }

  function scheduleHoverShow(chip: HTMLElement, elementId: string, _type: string, sentence?: () => string | null): void {
    if (sticky && currentChip === chip) return; // Already shown for this chip.
    if (closeTimer !== null) { window.clearTimeout(closeTimer); closeTimer = null; }
    if (openTimer !== null) window.clearTimeout(openTimer);
    openTimer = window.setTimeout(() => {
      openTimer = null;
      show(chip, elementId, { sentence }, false);
    }, HOVER_OPEN_DELAY_MS);
  }

  function scheduleHoverHide(): void {
    if (sticky) return; // Stays open until explicitly dismissed.
    if (openTimer !== null) { window.clearTimeout(openTimer); openTimer = null; }
    if (closeTimer !== null) window.clearTimeout(closeTimer);
    closeTimer = window.setTimeout(() => {
      closeTimer = null;
      hide();
    }, HOVER_CLOSE_DELAY_MS);
  }

  function showSticky(chip: HTMLElement, elementId: string, _type: string, opts: StickyOptions = {}): void {
    show(chip, elementId, opts, true);
  }

  // Keep card open if the mouse moves into it (hover stays alive).
  card.addEventListener('mouseenter', () => {
    if (closeTimer !== null) { window.clearTimeout(closeTimer); closeTimer = null; }
  });
  card.addEventListener('mouseleave', () => {
    if (!sticky) scheduleHoverHide();
  });
  // A press on the card leaves the focus in the text, and with it the caret and the keyboard.
  card.addEventListener('mousedown', (e) => { e.preventDefault(); });

  // A press elsewhere closes it, a finger's that begins a scroll too.
  const onDown = (e: Event): void => {
    const target = e.target as Node;
    if (!sticky || card.contains(target) || currentChip?.contains(target)) return;
    hide();
  };
  document.addEventListener('pointerdown', onDown, true);

  // Escape is the card's, before focus mode, reading mode and the page take it; any other key, and any letter that
  // comes without one (a phone's keyboard), is the writer going on.
  const onKey = (e: KeyboardEvent): void => {
    if (card.dataset.state !== 'shown') return;
    if (e.key === 'Escape') {
      if (sticky) { e.preventDefault(); e.stopPropagation(); markEscapeOwned(e); }
      hide();
    } else if (sticky && !['Shift', 'Control', 'Alt', 'Meta'].includes(e.key) && !card.contains(e.target as Node)) hide();
  };
  window.addEventListener('keydown', onKey, true);
  const onTyped = (): void => { if (sticky) hide(); };
  document.addEventListener('beforeinput', onTyped, true);

  const onScroll = (e: Event): void => {
    if (!sticky || !currentChip) return;
    if (!currentChip.isConnected) { hide(); return; }
    if (!(e.target as Node).contains(currentChip)) return;
    if (Date.now() < calmUntil) place(); else hide();
  };
  document.addEventListener('scroll', onScroll, true);
  const byHand = (e: Event): void => { if (!card.contains(e.target as Node)) calmUntil = 0; };
  document.addEventListener('wheel', byHand, { capture: true, passive: true });
  document.addEventListener('touchmove', byHand, { capture: true, passive: true });
  const onSeen = (): void => {
    if (!sticky) return;
    calmUntil = Math.max(calmUntil, Date.now() + 400);
    place();
  };
  window.visualViewport?.addEventListener('resize', onSeen);

  // Right-click lets the context menu win (Titus). The preview sits at
  // z-index 9500, the prose context menu at 1000 — so a hover/sticky card drew
  // OVER the "Unlink" menu and hid it. On any contextmenu outside the card
  // itself, dismiss the preview so the menu is never obscured. Capture phase so
  // it fires before the menu builds.
  const onContextMenu = (e: MouseEvent) => {
    if (card.contains(e.target as Node)) return; // right-clicking inside the card is fine
    hide();
  };
  document.addEventListener('contextmenu', onContextMenu, true);

  // Hide when the workspace unmounts (the workspace owns the controller).
  return {
    scheduleHoverShow,
    scheduleHoverHide,
    showSticky,
    look: () => { if (currentChip && !currentChip.isConnected) hide(); },
    hideNow: hide,
    destroy: () => {
      clearTimers();
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('beforeinput', onTyped, true);
      document.removeEventListener('scroll', onScroll, true);
      document.removeEventListener('wheel', byHand, true);
      document.removeEventListener('touchmove', byHand, true);
      window.visualViewport?.removeEventListener('resize', onSeen);
      document.removeEventListener('contextmenu', onContextMenu, true);
      card.remove();
    },
  };
}
