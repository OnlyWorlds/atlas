/**
 * "Remove from Atlas" of a world where a text of a scene or a knowledge entry waits (`core/scene-record.ts`): it is in this
 * browser alone, and the folder added again is another world to Atlas, so nobody could reach it. The question names
 * them and offers the texts to be copied; removed, they go with the world.
 */
import { BaseModal } from './modal-base';
import { quotedWorld } from '../core/type-words';

export interface WaitingText { name: string; markdown: string }

const listed = (names: readonly string[]): string =>
  (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

class RemoveWaitingModal extends BaseModal {
  private settle: ((go: boolean) => void) | null = null;

  open(world: string, texts: readonly WaitingText[]): Promise<boolean> {
    const answer = new Promise<boolean>(r => { this.settle = r; });
    const { overlay, body } = this.buildModalShell({ title: `Remove ${quotedWorld(world)} from Atlas?`, dataModal: 'remove-waiting' });
    const one = texts.length === 1;
    const names = listed(texts.map(t => t.name));
    const actions = document.createElement('div');
    actions.className = 'atlas-modal-actions';
    const cancel = press('Cancel', 'cancel', '', () => this.hide());
    const copy = press(one ? 'Copy the text' : 'Copy the texts', 'copy', '', () => {
      navigator.clipboard.writeText(one ? texts[0].markdown : texts.map(t => `# ${t.name}\n\n${t.markdown}`).join('\n\n'))
        .then(() => { copy.textContent = 'Copied'; }, () => { copy.textContent = 'It could not be copied'; });
    });
    actions.append(cancel, copy, press('Remove', 'remove', ' atlas-btn-danger', () => this.answer(true)));
    body.append(
      line(one
        ? `A text of yours waits in ${names}. It is not in the world's folder, and it goes with the world.`
        : `Texts of yours wait in ${names}. They are not in the world's folder, and they go with the world.`),
      line('The folder on disk is not deleted. You can open it again any time.'),
      actions,
    );
    this.modal = overlay;
    this.show();
    cancel.focus();
    return answer;
  }

  private answer(go: boolean): void {
    const s = this.settle;
    this.settle = null;
    super.hide();
    s?.(go);
  }

  /** Every way out but Remove keeps the world. */
  protected override hide(): void { this.answer(false); }
}

function line(text: string): HTMLElement {
  const p = document.createElement('p');
  p.className = 'atlas-modal-hint';
  p.textContent = text;
  return p;
}

function press(label: string, act: string, cls: string, run: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `atlas-btn-ghost${cls}`;
  b.dataset.action = act;
  b.textContent = label;
  b.addEventListener('click', run);
  return b;
}

/** True only for Remove. */
export const askRemoveWithWaiting = (world: string, texts: readonly WaitingText[]): Promise<boolean> =>
  new RemoveWaitingModal().open(world, texts);
