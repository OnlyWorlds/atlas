/**
 * The app (desktop) only: a reload while a world is still moving into its
 * folder asks first, in the close's move words (`core/move-hold.ts`). Wait is
 * focused first; Escape, a click outside and Wait all keep the page. Only
 * Reload anyway reloads, and the next start then undoes the move (P13).
 */
import { BaseModal } from './modal-base';
import { appWords } from '../core/app-words';

class ReloadMovingModal extends BaseModal {
  private settle: ((go: boolean) => void) | null = null;

  open(): Promise<boolean> {
    const answer = new Promise<boolean>(r => { this.settle = r; });
    const { overlay, body } = this.buildModalShell({ dataModal: 'reload-moving' });
    const text = document.createElement('p');
    text.dataset.role = 'reload-moving-text';
    text.textContent = appWords('reload.moving');
    const actions = document.createElement('div');
    actions.className = 'atlas-modal-actions';
    const wait = document.createElement('button');
    wait.type = 'button';
    wait.className = 'atlas-btn-primary';
    wait.dataset.action = 'reload-moving-wait';
    wait.textContent = appWords('reload.movingWait');
    const reload = document.createElement('button');
    reload.type = 'button';
    reload.className = 'atlas-btn-ghost';
    reload.dataset.action = 'reload-moving-reload';
    reload.textContent = appWords('reload.movingYes');
    wait.addEventListener('click', () => this.hide());
    reload.addEventListener('click', () => this.answer(true));
    actions.append(reload, wait);
    body.append(text, actions);
    this.modal = overlay;
    this.show();
    wait.focus();
    return answer;
  }

  private answer(go: boolean): void {
    const s = this.settle;
    this.settle = null;
    super.hide();
    s?.(go);
  }

  /** Every way out but Reload anyway (Wait, Escape, a click outside, the move's commit) keeps the page. */
  protected override hide(): void {
    this.answer(false);
  }

  dismiss(): void {
    this.hide();
  }
}

/** Put the question: its answer (true only for Reload anyway), and how to take it down unanswered. */
export function askReloadWhileMoving(): { answer: Promise<boolean>; dismiss: () => void } {
  const modal = new ReloadMovingModal();
  return { answer: modal.open(), dismiss: () => modal.dismiss() };
}
