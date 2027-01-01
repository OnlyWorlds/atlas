/**
 * "Bring it down again" (1.17, contract §3.3): the Cleared row's door for a
 * linked world. Says what comes back and what does not (the account holds the
 * elements, not what Atlas keeps on its own), then runs the named restore
 * (`setup/bring-down-again.ts`) with progress, the dialog locked meanwhile.
 */
import { progressLine } from './download-progress';
import { BaseModal } from './modal-base';
import { askBrowserToKeepWorlds } from '../setup/world-parent';
import type { ToastManager } from './toast-manager';
import type { WorldRegistryEntry } from '../core/types';
import { problemFor } from '../core/problems';
import { sendsPin } from '../sync/ow-v2-client-adapter';
import { bringDownAgain } from '../setup/bring-down-again';
import { enqueueActivationTask } from '../core/activation-chain';
import { homeHash, navigate } from '../core/router';
import { SEAT_SECRET_MISSING_LINE } from '../core/seat';
import { appWords } from '../core/app-words';

export class BringDownAgainModal extends BaseModal {
  constructor(private readonly world: WorldRegistryEntry, private readonly toasts: ToastManager) {
    super();
  }

  open(): void {
    const w = this.world;
    const { overlay, body } = this.buildModalShell({ title: `Download "${w.name}" again?`, dataModal: 'bring-down-again' });
    body.innerHTML = `
      <p class="atlas-modal-hint">${import.meta.env.VITE_ATLAS_SHELL ? appWords('back.intro') : 'This browser cleared the world from its storage. Atlas downloads it again from onlyworlds.com, into this browser, under the same row.'}</p>
      <p class="atlas-modal-hint">Your OnlyWorlds account holds the world's elements, not its pages, aliases, notes, writing formatting, saved charts or images kept in Atlas, so those do not come back. A world file of it would bring them too.</p>
      <div class="atlas-modal-progress" data-role="progress" hidden></div>
      <div class="atlas-modal-actions">
        <button type="button" class="atlas-btn-ghost" data-action="cancel">Cancel</button>
        <button type="button" class="atlas-btn-primary" data-action="bring-down">Download it again</button>
      </div>`;
    this.modal = overlay;
    this.show();
    const cancel = body.querySelector<HTMLButtonElement>('[data-action="cancel"]')!;
    const go = body.querySelector<HTMLButtonElement>('[data-action="bring-down"]')!;
    const progress = body.querySelector<HTMLElement>('[data-role="progress"]')!;
    go.focus();
    cancel.addEventListener('click', () => this.hide());
    go.addEventListener('click', async () => {
      // A cleared world is exactly the case for asking the browser to keep
      // worlds: inside the click, before the first await, never awaited
      // (contract §2.3, invariant 10).
      askBrowserToKeepWorlds(line => this.toasts.info(line, 10_000));
      if (import.meta.env.VITE_ATLAS_SHELL) {
        // The app (P13): the world comes back into the home folder, asked for
        // first when none is set; it lands, then Atlas's own move puts it in
        // the folder, and a move that does not finish puts the row back cleared.
        go.disabled = true;
        cancel.disabled = true;
        const [{ readyHome, MoveBrowserWorldModal }, { liveLanding }, st] = await Promise.all([
          import('./move-browser-world-modal'),
          import('../store/land-behind'),
          import('../core/state'),
        ]);
        // The app's staged worlds (P13): `atlas_shell_staged_v1`, [{ id, dir, kind }], written where a world lands on its way to a folder.
        const stagedKey = 'atlas_shell_staged_v1';
        const stagedList = (): Array<{ id: string; dir: string; kind: string }> => {
          try { const l = JSON.parse(localStorage.getItem(stagedKey) ?? '[]') as unknown; return Array.isArray(l) ? l : []; } catch { return []; }
        };
        const unstage = (id: string): void => {
          try { localStorage.setItem(stagedKey, JSON.stringify(stagedList().filter(x => x.id !== id))); } catch { /* the next start finds it */ }
        };
        // Drop a staged world now, closed as a delete closes it (`browser-world-delete.ts`): its
        // directory removed, its row gone (a new world) or cleared again (a restore). Left for the next start when it cannot go.
        const dropStaged = async (id: string): Promise<void> => {
          const s = stagedList().find(x => x.id === id);
          if (!s) return;
          const [{ enqueueActivationTask }, act, { flushBeforeLeavingWorld }, land, sync, { isBrowserWorld, markWorldCleared, removeBrowserWorldDir }, reg] = await Promise.all([
            import('../core/activation-chain'), import('../core/active-store'), import('../core/leave-flush'),
            import('../store/land-behind'), import('../sync/sync-attach'), Promise.resolve((globalThis as unknown as { __owBrowserWorlds: Pick<typeof import('../core/browser-worlds'), 'isBrowserWorld' | 'markWorldCleared' | 'removeBrowserWorldDir'> }).__owBrowserWorlds), import('../registry/registry'),
          ]);
          await enqueueActivationTask(async () => {
            const e = st.getState().registry.worlds.find(w => w.id === id);
            if (!e || !isBrowserWorld(e) || e.folder.folder_name !== s.dir || e.cleared_at) { unstage(id); return; }
            const wasActive = st.getState().active?.worldId === id;
            const landing = land.liveLanding(s.dir);
            if (landing) { landing.stop(); await landing.landed.catch(() => {}); }
            if (wasActive) await flushBeforeLeavingWorld().catch(() => {});
            if (sync.getCurrentSyncWorldId() === id) sync.detachSyncEngine();
            if (wasActive) {
              const store = act.getActiveStore();
              if (store) await store.close().catch(() => {});
              act.setActiveStore(null);
            }
            act.evictParkedStore(id);
            await act.awaitEviction(id);
            try {
              await removeBrowserWorldDir(e);
            } catch (err) {
              land.forgetLanding(s.dir);
              console.warn('[staged] the staged copy stays until the next start', err); // raw-error-ok: a console record
              return;
            }
            land.forgetLanding(s.dir);
            const next = s.kind === 'restore' ? markWorldCleared(st.getState().registry, id) : reg.deleteWorldEntry(st.getState().registry, id);
            reg.saveRegistry(next);
            st.patchSlice('registry', next);
            unstage(id);
            if (wasActive) {
              st.patchSlice('active', null);
              st.patchSlice('data', { elements: [] });
              st.patchSlice('ui', { ...st.getState().ui, selectedElementId: null });
            }
          });
        };
        const home = await readyHome(this.toasts);
        if (!home || !this.modal?.isConnected) {
          go.disabled = false;
          cancel.disabled = false;
          return;
        }
        this.dismissLocked = true;
        progress.hidden = false;
        progress.textContent = 'Asking OnlyWorlds for the world…';
        try {
          const out = await bringDownAgain(w.id, {
            onProgress: (p) => {
              progress.textContent = p.phase === 'list' ? 'Asking OnlyWorlds for the world…' : progressLine(p);
            },
          });
          this.dismissLocked = false;
          this.hide();
          const missing = out.failures > 0 ? ` ${out.failures} element${out.failures === 1 ? '' : 's'} did not download. Refresh from OnlyWorlds brings ${out.failures === 1 ? 'it' : 'them'}.` : '';
          const waits = out.syncWaits === 'pin' ? ' Its changes stay here until you add your account PIN: press Add PIN at the bottom.'
            : out.syncWaits === 'seat' ? ` ${SEAT_SECRET_MISSING_LINE}` : '';
          await liveLanding(out.entry.folder.folder_name)?.landed.catch(() => {});
          // A world whose files would not read back at first is opened once more behind this (conv. 205): the move needs it open.
          await enqueueActivationTask(async () => {});
          const moved = await new MoveBrowserWorldModal(out.entry, this.toasts).start(home, {
            success: appWords('stage.backInFolder', { name: w.name, more: `${missing}${waits}` }),
            failed: appWords('stage.moveFailed', { name: w.name }),
            cancelled: appWords('stage.moveCancelled', { name: w.name }),
          });
          if (moved) {
            unstage(w.id);
            navigate(homeHash(w.id));
          } else {
            await dropStaged(w.id);
          }
        } catch (err) {
          console.warn('[bring-down-again] failed:', err);
          this.dismissLocked = false;
          progress.textContent = problemFor(err, { doing: 'downloading the world', where: 'browser', inline: true, worldId: w.id, noPin: !sendsPin('GET', '/world', w.api?.api_key ?? '') }).sentence;
          cancel.disabled = false;
          cancel.textContent = 'Close';
          go.hidden = true;
          cancel.focus();
        }
        return;
      }
      go.disabled = true;
      cancel.disabled = true;
      this.dismissLocked = true;
      progress.hidden = false;
      progress.textContent = 'Asking OnlyWorlds for the world…';
      try {
        const out = await bringDownAgain(w.id, {
          onProgress: (p) => {
            progress.textContent = p.phase === 'list' ? 'Asking OnlyWorlds for the world…' : progressLine(p);
          },
        });
        this.dismissLocked = false;
        this.hide();
        const missing = out.failures > 0 ? ` ${out.failures} element${out.failures === 1 ? '' : 's'} did not download. Refresh from OnlyWorlds brings ${out.failures === 1 ? 'it' : 'them'}.` : '';
        // Back without the PIN (a v2 key reads without it, #200): say what sync waits on.
        // The PIN is asked in the world (1.125.0): the pill's Add PIN.
        const waits = out.syncWaits === 'pin' ? ' Its changes stay here until you add your account PIN: press Add PIN at the bottom.'
          : out.syncWaits === 'seat' ? ` ${SEAT_SECRET_MISSING_LINE}` : '';
        if (missing) this.toasts.error(import.meta.env.VITE_ATLAS_SHELL ? appWords('back.done', { name: w.name, more: `${missing}${waits}` }) : `"${w.name}" is back in this browser.${missing}${waits}`);
        else if (waits) this.toasts.info(import.meta.env.VITE_ATLAS_SHELL ? appWords('back.done', { name: w.name, more: waits }) : `"${w.name}" is back in this browser.${waits}`, 10_000);
        else this.toasts.success(import.meta.env.VITE_ATLAS_SHELL ? appWords('back.done', { name: w.name, more: '' }) : `"${w.name}" is back in this browser.`);
        navigate(homeHash(w.id));
      } catch (err) {
        console.warn('[bring-down-again] failed:', err);
        this.dismissLocked = false;
        // Its reads go bare unless the key is a legacy ten-digit one; a failure keeps nothing in this browser.
        progress.textContent = problemFor(err, { doing: 'downloading the world', where: 'browser', inline: true, worldId: w.id, noPin: !sendsPin('GET', '/world', w.api?.api_key ?? '') }).sentence;
        cancel.disabled = false;
        cancel.textContent = 'Close';
        go.hidden = true;
        cancel.focus();
      }
    });
  }
}
