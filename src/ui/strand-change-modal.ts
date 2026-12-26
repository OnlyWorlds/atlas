/**
 * Said before a story in the writing room becomes the world's strand, where that lets go of something: what
 * the strand keeps and what leaves it (`strand-offer.ts`), and a second press. Closing it changes nothing.
 */
import { BaseModal } from './modal-base';

export class StrandChangeModal extends BaseModal {
  private resolve: ((goOn: boolean) => void) | null = null;

  ask(title: string, lines: readonly string[]): Promise<boolean> {
    return new Promise(resolve => {
      this.resolve = resolve;
      const { overlay, body } = this.buildModalShell({ title, dataModal: 'strand-change' });
      for (const line of lines) {
        const p = document.createElement('p');
        p.className = 'atlas-modal-hint';
        p.textContent = line;
        body.appendChild(p);
      }
      const acts = document.createElement('div');
      acts.className = 'atlas-modal-actions';
      const btn = (cls: string, action: string, label: string, goOn: boolean): HTMLButtonElement => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = cls;
        b.dataset.action = action;
        b.textContent = label;
        b.addEventListener('click', () => this.finish(goOn));
        acts.appendChild(b);
        return b;
      };
      btn('atlas-btn-ghost', 'cancel', 'Cancel', false);
      const go = btn('atlas-btn-primary', 'go-on', 'Change the strand', true);
      body.appendChild(acts);
      this.modal = overlay;
      this.show();
      go.focus();
    });
  }

  private finish(goOn: boolean): void {
    const r = this.resolve;
    this.resolve = null;
    this.hide();
    r?.(goOn);
  }

  /** An outside press or Escape closes through hide(): nothing changes. */
  protected hide(): void {
    super.hide();
    const r = this.resolve;
    this.resolve = null;
    r?.(false);
  }
}
