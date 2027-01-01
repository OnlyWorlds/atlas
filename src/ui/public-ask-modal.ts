/**
 * The public door's ask (1.123.1): a link that carries a world asks in the
 * middle of the page, on the house dialog (`BaseModal`), with the page behind
 * dimmed and inert. A corner toast over the welcome left a stranger reading
 * "Create a world" first and the ask small in a corner.
 *
 * One sentence (`publicAskLine` / `publicAskSignedInLine`, the dialog's
 * accessible name), and its actions: Open, Sign in when signed out, Not now.
 * Not now, Escape and a full outside click dismiss it: nothing made, nothing
 * held. So does any move of the address and the tour's start (`TOUR_STARTED_EVENT`):
 * a modal must not sit over another world or the tour. Open runs inside its own click (the storage request needs the
 * gesture); focus goes to Open when the card shows and back when it closes,
 * or to Home's first control when nothing on the page opened it (1.125.3).
 */
import { BaseModal, homeFirstControl } from './modal-base';
import { TOUR_STARTED_EVENT } from '../tour/tour-flag';

export interface PublicAskOpts {
  line: string;
  /** Run inside the click, after the card is down. */
  onOpen: () => void;
  /** The primary button's word: 'Open' unless given. */
  openWord?: string;
  /** Present only signed out: the door's own sign-in. */
  onSignIn?: () => void;
  /**
   * The dialog's test name: 'public-ask' unless given. The open door's account card (1.125.0, 2026-11-22, R2:
   * no folder picker, no world open) is the same card with its own name, 'open-account'.
   */
  dataModal?: string;
  /**
   * Every way down but Open: `not-now` for Not now, Escape and an outside click; `put-down` for a move of the
   * address, the tour's start, another card in its place, or `putDown()`. The take door says a put-down.
   */
  onDismiss?: (how: 'not-now' | 'put-down') => void;
  /**
   * A hashchange puts the card down only on a real move: an address other than the one at open, as the
   * where-question compares it. A link pasted into the running tab is a hashchange whose door has already
   * put the address back (`#/`): that is no move, and its own door decides what this card's question becomes.
   */
  realMovesOnly?: boolean;
}

/** The card on screen, so a second ask replaces it rather than stacking. */
let shown: PublicAskModal | null = null;

let lineSeq = 0;

export class PublicAskModal extends BaseModal {
  constructor(private readonly opts: PublicAskOpts) {
    super();
  }

  /** How it went down: Open, a dismissal, or a put-down (`onDismiss`). */
  private how: 'open' | 'not-now' | 'put-down' = 'not-now';
  private down = false;

  open(): void {
    shown?.putDown();
    shown = this;
    const { overlay, panel, body } = this.buildModalShell({ panelClass: 'atlas-public-ask-panel', dataModal: this.opts.dataModal ?? 'public-ask' });
    const lineId = `atlas-public-ask-line-${++lineSeq}`;
    body.innerHTML = `
      <p class="atlas-public-ask-line" data-role="line" id="${lineId}"></p>
      <div class="atlas-modal-actions">
        <button type="button" class="atlas-btn-ghost" data-action="not-now">Not now</button>
        ${this.opts.onSignIn ? '<button type="button" class="atlas-btn-ghost" data-action="sign-in">Sign in</button>' : ''}
        <button type="button" class="atlas-btn-primary" data-action="open">${this.opts.openWord ?? 'Open'}</button>
      </div>`;
    // The world's name is world data (conv. 93): text only.
    body.querySelector<HTMLElement>('[data-role="line"]')!.textContent = this.opts.line;
    panel.setAttribute('aria-labelledby', lineId);
    this.modal = overlay;
    this.show();
    const open = body.querySelector<HTMLButtonElement>('[data-action="open"]')!;
    body.querySelector<HTMLButtonElement>('[data-action="not-now"]')!.addEventListener('click', () => this.close());
    body.querySelector<HTMLButtonElement>('[data-action="sign-in"]')?.addEventListener('click', () => {
      this.close();
      this.opts.onSignIn?.();
    });
    open.addEventListener('click', () => {
      this.how = 'open';
      this.close();
      this.opts.onOpen();
    });
    open.focus();
    this.at = window.location.hash;
    window.addEventListener('hashchange', this.moved);
    document.addEventListener(TOUR_STARTED_EVENT, this.putDown);
  }

  /** The address at open (`realMovesOnly`). */
  private at = '';
  private readonly moved = (): void => {
    if (this.opts.realMovesOnly && window.location.hash === this.at) return;
    this.putDown();
  };

  /** The page moved on, the tour began, another card came, or its caller put it down: down, as Not now, said apart. */
  readonly putDown = (): void => {
    if (this.how !== 'open') this.how = 'put-down';
    this.close();
  };

  close(): void {
    this.hide();
  }

  /** The ask most often comes up with the page: down, focus goes to Home's first control, never the body. */
  protected override focusWhenOpenerGone(): HTMLElement | null {
    return homeFirstControl();
  }

  /** Every way down (a button, Escape, an outside click) passes here. */
  protected override hide(): void {
    if (shown === this) shown = null;
    window.removeEventListener('hashchange', this.moved);
    document.removeEventListener(TOUR_STARTED_EVENT, this.putDown);
    super.hide();
    if (this.down) return;
    this.down = true;
    if (this.how !== 'open') this.opts.onDismiss?.(this.how);
  }
}
