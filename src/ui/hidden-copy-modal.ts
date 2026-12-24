/**
 * Said before a copy of a world that holds hidden elements is made (folder spec
 * §4.8). A copy keeps every element: a hidden one is only marked, and whoever
 * opens the file can read it. A published page leaves them out, so a person may
 * well believe a file does too. Closing the dialog makes no copy.
 *
 * It comes before the save picker, never after: the press on "Save the copy" is
 * the gesture the picker needs.
 */
import { BaseModal } from './modal-base';
import { isHiddenMark } from '../core/hidden-mark';

/** How many of these elements a copy would hold that are marked hidden. */
export const hiddenAmong = (elements: readonly unknown[]): number => elements.filter(isHiddenMark).length;

export class HiddenCopyModal extends BaseModal {
  private resolve: ((goOn: boolean) => void) | null = null;

  /** `press`: the words of the press that goes on. `forChat`: the copy is made to be pasted into a chat. */
  ask(n: number, press = 'Save the copy', forChat = false): Promise<boolean> {
    return new Promise((resolve) => {
      this.resolve = resolve;
      const one = n === 1;
      const { overlay, body } = this.buildModalShell({
        title: `This copy holds ${n} hidden element${one ? '' : 's'}`,
        dataModal: 'hidden-copy',
      });
      body.innerHTML = `
        <p class="atlas-modal-hint">${one ? 'It is' : 'They are'} marked hidden in the copy, but ${forChat
          ? `the chat you paste it into reads ${one ? 'it' : 'them'} like the rest. The question with the names alone leaves ${one ? 'it' : 'them'} out.`
          : `whoever opens it can read ${one ? 'it' : 'them'}. Keep this copy for yourself. A published page leaves ${one ? 'it' : 'them'} out.`}</p>
        <div class="atlas-modal-actions">
          <button type="button" class="atlas-btn-ghost" data-action="cancel">Cancel</button>
          <button type="button" class="atlas-btn-primary" data-action="go-on"></button>
        </div>`;
      const go = body.querySelector<HTMLButtonElement>('[data-action="go-on"]')!;
      go.textContent = press;
      go.addEventListener('click', () => this.finish(true));
      body.querySelector<HTMLButtonElement>('[data-action="cancel"]')!.addEventListener('click', () => this.finish(false));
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

  /** An outside click or Escape closes through hide(): no copy. */
  protected hide(): void {
    super.hide();
    const r = this.resolve;
    this.resolve = null;
    r?.(false);
  }
}

/** Ask only when there is something to say; true: go on. */
export async function mayCopy(elements: readonly unknown[], press?: string, forChat = false): Promise<boolean> {
  const n = hiddenAmong(elements);
  return n === 0 || new HiddenCopyModal().ask(n, press, forChat);
}
