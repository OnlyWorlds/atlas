/**
 * Delete a world with its files on the drive: a dialog, not `window.confirm`,
 * since what goes and what stays has to be read before the press. The folder is
 * looked through first, and whatever in it is not the world's is named and
 * stays, unless the person ticks that it goes too (`store/own-files.ts`).
 */

import { BaseModal } from './modal-base';
import type { ToastManager } from './toast-manager';
import { showProblem } from './problem-fixes';
import { navigate } from '../core/router';
import { PlainError } from '../core/plain-error';
import { quotedWorld } from '../core/type-words';
import { deleteFolderWorld, ownInWorldFolder } from '../setup/folder-world-delete';
import type { FolderLeft } from '../setup/atlas-root-flow';
import { ownEntryWords, ownFilesCount, type OwnEntry } from '../store/own-files';
import type { WorldRegistryEntry } from '../core/types';

/** So many of the person's files and folders are named; the list scrolls, and past this the rest are counted. */
const NAMED = 40;

/** How long the dialog holds for the world to open again after a delete that failed. */
const REOPEN_WAIT_MS = 4000;

const total = (own: readonly OwnEntry[]): number => own.reduce((n, e) => n + e.files, 0);

/** The line said once the world is gone. */
export function deletedLine(world: WorldRegistryEntry, left: FolderLeft, takeOwn: boolean): string {
  const name = world.name.trim() || 'the world';
  const folder = `"${world.folder.folder_name}"`;
  if (!left.folder) return `Deleted ${name} permanently`;
  if (left.own === null) return `Deleted ${name}. Atlas could not look into its folder ${folder} again, so something may still be in it.`;
  if (left.own.length > 0) {
    const n = ownFilesCount(left.own);
    const one = total(left.own) === 1;
    return takeOwn
      ? `Deleted ${name}. ${sentence(n)} of your own ${one ? 'is' : 'are'} still in the folder ${folder}: Atlas could not delete ${one ? 'it' : 'them'}, or ${one ? 'it' : 'they'} came in meanwhile.`
      : `Deleted ${name}. ${sentence(n)} of your own ${one ? 'stays' : 'stay'} in the folder ${folder}.`;
  }
  // Refused by the disk, with nothing in the list: a file the browser does not show, or a folder open in another program.
  return `Deleted ${name}. Its folder ${folder} is still there: something is in it that Atlas cannot see, or another program has it open.`;
}

/** A count that begins a sentence. */
const sentence = (n: string): string => n.charAt(0).toUpperCase() + n.slice(1);

export class DeleteFolderWorldModal extends BaseModal {
  /** What the folder holds of the person's own, as last read; null until it is. */
  private own: OwnEntry[] | null = null;
  /** An earlier press began the delete and could not end it. */
  private begun = false;

  constructor(private readonly world: WorldRegistryEntry, private readonly toasts: ToastManager) {
    super();
  }

  open(): void {
    const w = this.world;
    const { overlay, body } = this.buildModalShell({ title: `Permanently delete ${quotedWorld(w.name)}?`, dataModal: 'delete-folder-world', panelClass: 'atlas-delete-folder-panel' });
    body.innerHTML = `
      <p class="atlas-modal-hint">This removes the world from Atlas and deletes its files from your drive: elements, pages, maps, media and records. There is no undo.</p>
      ${w.state === 'api-linked' ? '<p class="atlas-modal-hint" data-role="linked-line">The world on onlyworlds.com is not deleted.</p>' : ''}
      <div class="atlas-delete-own" data-role="own" aria-live="polite"><p class="atlas-modal-hint" data-role="own-line">Looking at what else is in its folder…</p></div>
      <div class="atlas-modal-error" data-role="error" role="alert" hidden></div>
      <div class="atlas-modal-actions">
        <button type="button" class="atlas-btn-ghost" data-action="cancel">Cancel</button>
        <button type="button" class="atlas-btn-ghost atlas-btn-danger" data-action="delete" disabled>Delete</button>
      </div>`;
    this.modal = overlay;
    const cancel = this.at<HTMLButtonElement>('[data-action="cancel"]');
    cancel.addEventListener('click', () => this.hide());
    this.at('[data-action="delete"]').addEventListener('click', () => { void this.remove(); });
    this.show();
    queueMicrotask(() => cancel.focus());
    void this.look();
  }

  private at<T extends HTMLElement = HTMLElement>(sel: string): T {
    return this.modal!.querySelector<T>(sel)!;
  }

  /** In the dialog, or, where it was put away meanwhile, in a line of the app's own. */
  private say(line: string): void {
    if (!this.modal?.isConnected) { this.toasts.error(line); return; }
    const box = this.at('[data-role="error"]');
    box.textContent = line;
    box.hidden = false;
  }

  private async look(): Promise<void> {
    try {
      const own = await ownInWorldFolder(this.world);
      if (!this.modal?.isConnected) return;
      this.draw(own);
    } catch (err) {
      console.warn('[delete-folder-world] the folder could not be read:', err); // raw-error-ok: a console record
      if (!this.modal?.isConnected) return;
      this.at('[data-role="own"]').replaceChildren();
      // Not named is not known: with no list to read there is nothing to agree to.
      this.say(err instanceof PlainError ? err.message : 'Atlas could not read this world\'s folder, so it cannot say what else is in it, and deletes nothing. Forget world takes it off your list and leaves the folder.');
    }
  }

  /** The person's own files, by name, and the tick that takes them too. Names come from the drive: set as text. */
  private draw(own: OwnEntry[]): void {
    this.own = own;
    const box = this.at('[data-role="own"]');
    box.replaceChildren();
    const line = document.createElement('p');
    line.className = 'atlas-modal-hint';
    line.dataset.role = 'own-line';
    box.append(line);
    this.at<HTMLButtonElement>('[data-action="delete"]').disabled = false;
    if (own.length === 0) {
      line.textContent = 'Its folder goes too: Atlas sees nothing of your own in it.';
      return;
    }
    const one = total(own) === 1 && !own.some(e => e.more);
    const list = document.createElement('ul');
    list.className = 'atlas-delete-own-list';
    list.dataset.role = 'own-list';
    const named = own.length <= NAMED + 1 ? own : own.slice(0, NAMED);
    for (const e of named) {
      const li = document.createElement('li');
      li.textContent = ownEntryWords(e);
      list.append(li);
    }
    if (named.length < own.length) {
      const li = document.createElement('li');
      li.textContent = `and ${ownFilesCount(own.slice(named.length))} more`;
      list.append(li);
    }
    const label = document.createElement('label');
    label.className = 'atlas-settings-toggle';
    const tick = document.createElement('input');
    tick.type = 'checkbox';
    tick.name = 'take-own';
    const words = document.createElement('span');
    words.textContent = one ? 'Delete it too' : 'Delete them too';
    label.append(tick, words);
    const say = (): void => {
      line.textContent = `${sentence(ownFilesCount(own))} in its folder ${one ? 'is' : 'are'} your own, not part of the world. ${tick.checked ? (one ? 'It is deleted too:' : 'They are deleted too:') : (one ? 'It stays where it is:' : 'They stay where they are:')}`;
      this.at('[data-action="delete"]').textContent = tick.checked ? 'Delete everything' : 'Delete';
    };
    tick.addEventListener('change', say);
    say();
    box.append(list, label);
  }

  private async remove(): Promise<void> {
    if (!this.own) return;
    const takeOwn = this.modal!.querySelector<HTMLInputElement>('input[name="take-own"]')?.checked === true;
    const button = this.at<HTMLButtonElement>('[data-action="delete"]');
    const cancel = this.at<HTMLButtonElement>('[data-action="cancel"]');
    const tick = this.modal!.querySelector<HTMLInputElement>('input[name="take-own"]');
    this.at('[data-role="error"]').hidden = true;
    const said = button.textContent;
    // The pressed button is about to be off: the focus waits on the dialog, never on the page behind it.
    this.holdFocus(button);
    button.disabled = true;
    cancel.hidden = true;
    if (tick) tick.disabled = true;
    button.textContent = 'Deleting…';
    this.dismissLocked = true;
    const result = await deleteFolderWorld(this.world, { takeOwn, shown: this.own });
    if ('closed' in result && result.closed) {
      // Opened again before the dialog lets go: what is said next is about the world behind it.
      const { activateWorld } = await import('../sidebar/worlds-sidebar');
      // A drive that went silent never answers: the dialog waits so long and no longer.
      await Promise.race([activateWorld(this.world.id, this.toasts).catch(() => false), new Promise(r => setTimeout(r, REOPEN_WAIT_MS))]);
    }
    this.dismissLocked = false;
    if (result.ok) {
      this.hide();
      const line = deletedLine(this.world, result.left, takeOwn);
      if (result.left.folder) this.toasts.info(line, 10_000); else this.toasts.success(line);
      navigate('#/');
      return;
    }
    button.disabled = false;
    button.textContent = said;
    cancel.hidden = false;
    if (tick) tick.disabled = false;
    button.focus();
    if ('came' in result) {
      this.draw(result.now);
      const more = result.came.length > 3 ? ` and ${result.came.length - 3} more` : '';
      this.say(`Something came into the folder meanwhile: ${result.came.slice(0, 3).join(', ')}${more}. ${this.begun ? 'Nothing more' : 'Nothing'} was deleted. Read the list again before you do.`);
      return;
    }
    console.error('[delete-folder-world] failed:', result.error);
    if (result.closed) {
      this.begun = true;
      this.say('Atlas could not delete all of this world\'s files, so it stays in your list. Some of them may be gone already. If another program has the folder open, close it, then press Delete again.');
      return;
    }
    if (result.error instanceof PlainError) this.say(result.error.message);
    else showProblem(result.error, { doing: 'deleting the world folder', worldId: this.world.id, toasts: this.toasts });
  }
}
