/**
 * What the line that says where a world is kept does at its press (1.187.0, `core/where-kept.ts`): the ways to keep a
 * world, the file first. On a phone it may be the only one of the three somebody takes, and an account with its PIN was
 * where a stranger gave up. Until 1.186.0 all of it stood on a card at the foot of Home, and nobody got down there.
 *
 * "Save a new one" has chosen the file already: it saves, with nothing asked, where the world is open. "Put them online" asks for the account PIN.
 */
import { BaseModal } from './modal-base';
import type { ToastManager } from './toast-manager';
import type { WorldRegistryEntry } from '../core/types';
import { appWords } from '../core/app-words';
import { hasFolderMode } from '../core/capabilities';
import { isPartialSlice } from '../core/provenance';
import { isSeatWorld, SEAT_SECRET_MISSING_LINE } from '../core/seat';
import { waitsOnPin } from '../core/saves-online';
import { getState } from '../core/state';
import type { KeepAct } from '../core/where-kept';
import { downloadWorldFromClick } from './download-world';

const entryOf = (worldId: string): WorldRegistryEntry | undefined => getState().registry.worlds.find(w => w.id === worldId);

/** The world open here, opened first where it isn't. */
async function opened(worldId: string, toasts: ToastManager): Promise<boolean> {
  if (getState().active?.worldId === worldId) return true;
  const { activateWorld } = await import('../sidebar/worlds-sidebar');
  return !!await activateWorld(worldId, toasts);
}

/** One file at a time: Home is drawn anew while one is written, and its press with it. */
const saving = new Set<string>();
async function saveOnce(world: WorldRegistryEntry, toasts: ToastManager, busy: (on: boolean) => void): Promise<boolean | null> {
  if (saving.has(world.id)) return null;
  saving.add(world.id);
  try { return await downloadWorldFromClick(world, toasts, busy); } finally { saving.delete(world.id); }
}

export async function keepWorld(worldId: string, act: KeepAct, toasts: ToastManager, from: HTMLButtonElement): Promise<void> {
  const onHome = !!from.closest('.atlas-world-home'), here = getState().active?.worldId === worldId;
  // A file is made of the open world, and so is everything else here. Opening one can outlast what a press may ask of the
  // browser, a place for the file say, so after that the ways stand there to be pressed.
  if (!here && !await opened(worldId, toasts)) return;
  const world = entryOf(worldId);
  if (!world) return;
  if (act === 'online') {
    const { askWorldPin } = await import('./world-pin-modal');
    askWorldPin(toasts, worldId);
    return;
  }
  if (act === 'again' && here) {
    const words = from.textContent;
    await saveOnce(world, toasts, on => { from.disabled = on; from.textContent = on ? 'Saving…' : words; });
    // The line is drawn anew once the file is there, and by keys one stood on its press.
    requestAnimationFrame(() => { if (document.activeElement === document.body) placeOf(worldId, onHome)?.focus({ preventScroll: true }); });
    return;
  }
  new KeepWorldModal(world, act, toasts, onHome).open();
}

/** The press as it is now, or the world's name beside it where there is none any more. */
function placeOf(worldId: string, onHome: boolean): HTMLElement | null {
  const room = document.querySelector<HTMLElement>(onHome ? '.atlas-world-home' : '.atlas-sidebar');
  return room?.querySelector<HTMLElement>(`[data-keep-world="${CSS.escape(worldId)}"]`)
    ?? room?.querySelector<HTMLElement>(onHome ? '.atlas-home-identity-edit' : `[data-world-id="${CSS.escape(worldId)}"] [data-role="open-world"]`) ?? null;
}

class KeepWorldModal extends BaseModal {
  constructor(private readonly world: WorldRegistryEntry, private readonly act: Exclude<KeepAct, 'online'>, private readonly toasts: ToastManager, private readonly onHome: boolean) {
    super();
  }

  protected focusWhenOpenerGone(): HTMLElement | null {
    return placeOf(this.world.id, this.onHome);
  }

  private why(): string {
    if (this.act === 'full') return 'Your JSON file holds this world\'s elements, but not its pages, aliases, notes, writing formatting, saved charts or images kept in Atlas.';
    if (this.act === 'keep' || (this.act === 'again' && this.world.state !== 'api-linked')) return import.meta.env.VITE_ATLAS_SHELL ? appWords('keep.loss') : 'If this browser\'s data is cleared, the world goes with it.';
    if (isSeatWorld(this.world) && waitsOnPin(this.world, getState().registry)) return SEAT_SECRET_MISSING_LINE;
    if (this.act === 'unsent') return 'What you changed has not gone to onlyworlds.com yet. A file holds all of it.';
    return 'Its elements are on onlyworlds.com. What Atlas keeps beside them is only here: how its pages are laid out, aliases, notes, writing formatting, saved charts and images.';
  }

  open(): void {
    const world = this.world;
    const { overlay, body } = this.buildModalShell({ title: this.act === 'keep' ? 'Keep it safe' : this.act === 'full' ? 'Save a full copy' : 'Save a copy', dataModal: 'keep-world', cross: true });
    const picks = typeof (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker === 'function';
    const ways = [
      { way: 'file', icon: 'download', says: 'Save it as a file', line: `${picks ? 'The whole world in one file, where you want it.' : 'The whole world in one file. It goes to your downloads.'} Bring it back here any time.` },
      ...(hasFolderMode() ? [{ way: 'folder', icon: 'drive_file_move', says: 'Move it to a folder', line: 'Plain files on your drive, which your AI and other tools can work on.' }] : []),
      ...(world.state !== 'api-linked' && !isPartialSlice(getState().active?.meta) ? [{ way: 'online', icon: 'cloud_upload', says: 'Put it on onlyworlds.com', line: 'With a free account. It stays here too.' }] : []),
    ];
    body.innerHTML = `
      <p class="atlas-modal-hint" data-role="why"></p>
      <div class="atlas-add-world-list">${ways.map(w => `
        <button type="button" class="atlas-add-world-row" data-way="${w.way}">
          <span class="material-symbols-outlined atlas-add-world-icon" aria-hidden="true">${w.icon}</span>
          <span class="atlas-add-world-text"><strong>${w.says}</strong><span>${w.line}</span></span>
        </button>`).join('')}</div>`;
    body.querySelector<HTMLElement>('[data-role="why"]')!.textContent = this.why();
    const way = (name: string): HTMLButtonElement | null => body.querySelector(`[data-way="${name}"]`);
    way('file')!.addEventListener('click', () => { void this.save(way('file')!); });
    way('folder')?.addEventListener('click', async () => {
      this.hide();
      const now = entryOf(world.id);
      if (!now) return;
      const { MoveBrowserWorldModal } = await import('./move-browser-world-modal');
      new MoveBrowserWorldModal(now, this.toasts).open();
    });
    way('online')?.addEventListener('click', async () => {
      this.hide();
      if (getState().active?.worldId !== world.id) return;
      const { MakeOnlineModal } = await import('./make-online-modal');
      new MakeOnlineModal(this.toasts).open();
    });
    this.modal = overlay;
    this.show();
    queueMicrotask(() => way('file')?.focus());
  }

  /** Stands until the file is there; one that was called off, or that failed, leaves the ways as they were. */
  private async save(btn: HTMLButtonElement): Promise<void> {
    const now = entryOf(this.world.id), says = btn.querySelector('strong')!, words = says.textContent;
    if (!now || btn.disabled) return;
    const done = await saveOnce(now, this.toasts, on => {
      if (on) this.holdFocus(btn);
      btn.disabled = on;
      says.textContent = on ? 'Saving…' : words;
    });
    if (done) this.hide(); else if (this.modal?.isConnected) btn.focus();
  }
}
