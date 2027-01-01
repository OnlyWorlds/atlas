/**
 * MakeOnlineModal — flip an active local-only world to api-linked.
 *
 * Two routes (selectable via tabs at the top):
 *
 *   - Route 1, "create new": `createApiWorld` (`sync/make-online.ts`),
 *       `POST /api/v2/account/worlds` on the account; signed out, the pane
 *       signs in first (`sign-in-fields.ts`). Then every local
 *       element uploads through `pushOnce` on a transient engine.
 *
 *   - Route 2, "link existing": validate with `getWorld()` on the v2
 *       adapter, then the Route 2 runner (`sync/make-online-run.ts`):
 *       name-matched locals take the server's ids through the re-key
 *       kernel first, then (b) push, local wins; (c) the server's record
 *       lands locally. Server-only elements download.
 *
 * Either way: registry to api-linked, world.json gets the api block, and the
 * long-running SyncEngine attaches with `justLinked` (its own failed
 * uploads are retried, never asked about). DESIGN_SYNC "Make Online".
 *
 * Trigger: settings panel "Make Online" button (only shown for local-only
 * active world).
 */

import { BaseModal } from './modal-base';
import { ToastManager } from './toast-manager';
import { getState, patchSlice } from '../core/state';
import { attachApi, saveRegistry, setPin, findLinkedWorld } from '../registry/registry';
import { isSeatSecret } from '../core/seat';
import { getActiveStore } from '../core/active-store';
import { attachSyncEngine, detachSyncEngine, refreshElementsAfterWrite } from '../sync/sync-attach';
import { runRoute2, ambiguousLine, childClashLine, hiddenOnlineLine } from '../sync/make-online-run';
import { SyncEngine } from '../sync/sync-engine';
import {
  createApiWorld,
  buildV2Adapter,
  worldOriginLines,
  clearForeignBaselines,
  type MergePolicy,
  type MergeProgress,
} from '../sync/make-online';
import { mapNames, mapsWithPictureHere, putMapPicturesOnline, picturesLeftLine, picturesStayedLine } from '../sync/map-pictures';
import { isHiddenMark } from '../core/hidden-mark';
import { escapeAttr, escapeText } from '../core/dom-utils';
import { owWorldUrl, pinHelpHtml } from '../core/ow-site';
import { signInFieldsHtml, signedInLineHtml, missingSignIn, signInInputs, signInFromFields, PIN_REASON_HTML } from './sign-in-fields';
import { wireOnlyWorldsSignIn } from './onlyworlds-sign-in-button';

import { classifyFailure, describeFailures, failureToastOnce } from '../sync/sync-failure-copy';
import { resolveFixes } from './problem-fixes';
import type { WorldMap } from '../core/types';
import type { PerElementFailure } from '../core/types';
import { filesWhereOf } from '../core/browser-worlds';
import { PlainError, problemFor } from '../core/problems';
import { keyCheckError } from '../setup/key-check-errors';
import { readsOnlyByShape } from '../core/key-scope';

/** Route 1's push proved the PIN it sent: it landed a create or an update, and keel refused nothing. */
export function pushProvedPin(r: { pushed: { creates: number; updates: number }; auth_blocked?: boolean }): boolean {
  return r.pushed.creates + r.pushed.updates > 0 && !r.auth_blocked;
}

/** Make online's link route given a key that reads only. */
const READ_KEY_CANNOT_LINK = 'That key can only read, so Atlas cannot put this world\'s elements online with it. Copy a write key from the world\'s page on onlyworlds.com.';
import { slicePushRefusal } from '../core/provenance';
import { isPinRefusal, notePinState, recordPinState } from '../registry/pin-proof';
import { appWords } from '../core/app-words';
// view-only-ok: a view-only world is already online, and Make online is for a local world (conv. 149).

/**
 * The fix that goes with a foreign-id sentence: the button the round's own
 * toast carries (sync-attach), since this toast stands in for that one.
 */
export function newIdsFix(failures: readonly PerElementFailure[], worldId: string) {
  return failures.some(f => classifyFailure(f) === 'foreign_id' || classifyFailure(f) === 'id_in_use') ? resolveFixes(['new-ids'], { worldId }) : [];
}

/** Where the world being taken online keeps its files: the open world (1.17). */
function activeFilesWhere(): 'folder' | 'browser' {
  const s = getState();
  return filesWhereOf(s.registry.worlds.find(w => w.id === s.active?.worldId));
}

type Route = 'create' | 'link';

/**
 * Asked when Maps of this world have their picture in its files alone: without it they arrive online empty, and
 * nobody but the maker sees why. Never ticked beforehand, since an uploaded picture is open to anyone with its
 * link, and the Maps are named, since what is ticked is what goes up.
 */
function mapPicturesFieldHtml(maps: readonly WorldMap[], route: Route): string {
  if (maps.length === 0) return '';
  const one = maps.length === 1, hidden = maps.filter((m) => isHiddenMark(m));
  return `
          <label class="atlas-modal-checkbox-row">
            <input type="checkbox" name="map-pictures" />
            <span>
              <strong>Put the picture${one ? '' : 's'} of ${escapeText(mapNames(maps, true))} online too</strong>
              <em>Anyone with ${one ? 'its link can see it' : 'their links can see them'}, even in a private world.${hidden.length > 0 ? ` That includes ${escapeText(mapNames(hidden, true))}, which ${hidden.length === 1 ? 'is' : 'are'} hidden.` : ''} ${route === 'create'
                ? `If you don't, ${one ? 'the Map stands online without its picture' : 'the Maps stand online without their pictures'}.`
                : `If you don't, ${one ? 'it stays' : 'they stay'} here.`}</em>
            </span>
          </label>`;
}

/** Make online refuses a world another local world is already linked to. */
function alreadyLinkedLine(otherName: string): string {
  return `This OnlyWorlds world is already linked here as "${otherName}". Open that world from the sidebar, or unlink it first.`;
}

export class MakeOnlineModal extends BaseModal {
  private toasts: ToastManager;
  private route: Route = 'create';
  /** The Maps the picture question named, as they stood when it was asked. */
  private askedMaps: WorldMap[] = [];
  /**
   * A route is running. The runner makes the app behind the
   * modal inert, but the modal is outside it: without this the other tab's
   * form could start a second route on the same folder mid-run.
   */
  private busy = false;

  private setBusy(on: boolean): void {
    this.busy = on;
    document.querySelectorAll<HTMLButtonElement>('[data-modal="make-online"] [data-route-tab]')
      .forEach((b) => { b.disabled = on; });
  }

  constructor(toasts: ToastManager) {
    super();
    this.toasts = toasts;
  }

  open(): void {
    const active = getState().active;
    if (!active) {
      this.toasts.error('No world is open. Open one from the sidebar, then make it online.');
      return;
    }
    const entry = getState().registry.worlds.find(w => w.id === active.worldId);
    if (entry?.state === 'api-linked') {
      this.toasts.info('World is already online');
      return;
    }
    // The tour world is a sandbox: until it is kept
    // its ids are the live demo world's, so keel refuses every element, and
    // Start fresh deletes it. Keeping it (1.17) gives it ids of its own and
    // ends the sandbox; then it goes online like any world.
    if (entry?.demo === true) {
      this.toasts.info('The tour world is a sandbox until you keep it at the end of the tour.');
      return;
    }
    // A view-only copy (conv. 177) never goes online: its element ids are the
    // world's it copies, and keel's ids are global.
    if (entry?.copy_of) {
      this.toasts.info('This is a view-only copy of a world, so it does not go online. The world itself can, from your list of worlds.');
      return;
    }
    // One Character's view, or the public one, is not the whole world, and
    // never goes online as a world of its own (folder spec §4.2, P1).
    const sliceRefusal = slicePushRefusal(active.meta, entry?.name ?? String(active.meta?.name ?? 'this world'));
    if (sliceRefusal) {
      this.toasts.info(sliceRefusal);
      return;
    }
    if (!getActiveStore()) {
      this.toasts.error('This world is not open. Open it from the sidebar, then try again.');
      return;
    }
    this.modal = this.buildModal();
    this.show();
    queueMicrotask(() => {
      this.focusFirstInput();
    });
  }

  private buildModal(): HTMLElement {
    const { overlay, body } = this.buildModalShell({
      title: 'Make online',
      dataModal: 'make-online',
    });

    const reg = getState().registry;
    const active = getState().active!;
    const defaultName = active.meta.name || 'Untitled world';
    const prefilledPin = reg.pin ?? '';
    // The world is made on the account (createApiWorld): signed in, the PIN alone
    // (the journey's A7 frame); signed out, the form signs in first.
    const signedIn = Boolean(reg.account_token);
    this.askedMaps = mapsWithPictureHere(getState().data.elements);
    const accountLine = signedIn ? signedInLineHtml(reg.account_username) : '';
    const signInFields = signedIn ? '' : signInFieldsHtml(reg.email ?? '');

    body.innerHTML = `
      <div class="atlas-tab-bar atlas-modal-tab-bar">
        <button type="button" class="atlas-tab active" data-route-tab="create">Create new</button>
        <button type="button" class="atlas-tab" data-route-tab="link">Link to existing</button>
      </div>

      <div data-route-pane="create">
        <p class="atlas-modal-hint">
          Create a new world on onlyworlds.com and upload this world's contents.
        </p>
        <form data-form="create-route">
          <label class="atlas-modal-field">
            <span>Display name</span>
            <input class="atlas-input" type="text" name="create-name" value="${escapeAttr(defaultName)}" autocomplete="off" />
          </label>
          ${signInFields}
          <label class="atlas-modal-field">
            <span>Account PIN</span>
            <input class="atlas-input" type="password" name="create-pin" value="${escapeAttr(prefilledPin)}" placeholder="Four-digit account PIN" maxlength="64" autocomplete="off" />
            ${PIN_REASON_HTML}
          </label>
          ${pinHelpHtml({ makes: true })}${mapPicturesFieldHtml(this.askedMaps, 'create')}
          ${accountLine}
          <div class="atlas-modal-error" data-role="create-error" hidden></div>
          <div class="atlas-modal-progress" data-role="create-progress" hidden></div>
          <div class="atlas-modal-actions">
            <button type="button" class="atlas-btn-ghost" data-action="cancel">Cancel</button>
            <button type="submit" class="atlas-btn-primary" data-action="create-submit">Create + upload</button>
          </div>
        </form>
      </div>

      <div data-route-pane="link" hidden>
        <p class="atlas-modal-hint">
          Link this world to a world you already have on onlyworlds.com. Choose how to handle elements that exist on both sides.
        </p>
        <form data-form="link-route">
          <label class="atlas-modal-field">
            <span>API key</span>
            <input class="atlas-input" type="text" name="link-api-key" placeholder="From onlyworlds.com" autocomplete="off" spellcheck="false" />
          </label>
          <label class="atlas-modal-field">
            <span>Account PIN, or a seat secret</span>
            <input class="atlas-input" type="password" name="link-pin" value="${escapeAttr(prefilledPin)}" placeholder="Four digits, or ow_s_…" maxlength="64" autocomplete="off" />
          </label>
          ${pinHelpHtml()}
          <fieldset class="atlas-modal-field atlas-policy-fieldset">
            <legend>On duplicate (same name + type)</legend>
            <label class="atlas-policy-option">
              <input type="radio" name="link-policy" value="b" checked />
              <span>
                <strong>Overwrite <span class="atlas-settings-default-tag">default</span></strong>
                <em>Your copy wins: it replaces the one on onlyworlds.com.</em>
              </span>
            </label>
            <label class="atlas-policy-option">
              <input type="radio" name="link-policy" value="c" />
              <span>
                <strong>Skip</strong>
                <em>Keep server copy: local edits to matched elements are lost.</em>
              </span>
            </label>
          </fieldset>
          <label class="atlas-modal-checkbox-row">
            <input type="checkbox" name="link-match-by-name" checked />
            <span>
              <strong>Treat same-name elements as duplicates</strong>
              <em>Uncheck to allow same-name elements to coexist as separate items.</em>
            </span>
          </label>${mapPicturesFieldHtml(this.askedMaps, 'link')}
          <div class="atlas-modal-error" data-role="link-error" hidden></div>
          <div class="atlas-modal-progress" data-role="link-progress" hidden></div>
          <div class="atlas-modal-actions">
            <button type="button" class="atlas-btn-ghost" data-action="cancel">Cancel</button>
            <button type="submit" class="atlas-btn-primary" data-action="link-submit">Link + sync</button>
          </div>
        </form>
      </div>
    `;

    // Tab switching. Refused while a route runs.
    body.querySelectorAll<HTMLButtonElement>('[data-route-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this.busy) return;
        const target = btn.getAttribute('data-route-tab') as Route;
        this.route = target;
        body.querySelectorAll<HTMLButtonElement>('[data-route-tab]').forEach((b) => {
          b.classList.toggle('active', b.getAttribute('data-route-tab') === target);
        });
        body.querySelectorAll<HTMLElement>('[data-route-pane]').forEach((pane) => {
          pane.hidden = pane.getAttribute('data-route-pane') !== target;
        });
        this.focusFirstInput();
      });
    });

    // Cancel buttons close the modal (both routes).
    body.querySelectorAll<HTMLButtonElement>('[data-action="cancel"]').forEach((btn) => {
      btn.addEventListener('click', (e) => { e.preventDefault(); this.hide(); });
    });

    // Route 1 (create). Signed out, Sign in with OnlyWorlds comes back to this dialog (contract R6).
    wireOnlyWorldsSignIn(body, this.toasts, 'make-online');
    const createForm = body.querySelector<HTMLFormElement>('[data-form="create-route"]')!;
    createForm.addEventListener('submit', (e) => {
      e.preventDefault();
      if (this.busy) return;
      void this.handleCreate(createForm);
    });

    // Route 2 (link).
    const linkForm = body.querySelector<HTMLFormElement>('[data-form="link-route"]')!;
    linkForm.addEventListener('submit', (e) => {
      e.preventDefault();
      if (this.busy) return;
      void this.handleLink(linkForm);
    });

    return overlay;
  }

  private focusFirstInput(): void {
    const pane = this.modal?.querySelector<HTMLElement>(`[data-route-pane="${this.route}"]`);
    const input = pane?.querySelector<HTMLInputElement>('input:not([type="radio"])');
    input?.focus();
    input?.select();
  }

  /**
   * The Maps' pictures, once the world is online: those named in the question go up when its box was ticked, and
   * nothing else ever does. It never fails the route, which is done by now, and it can be stopped; what did not go
   * up is said, and each Map's page offers it again. `offline`: elements that did not go online themselves.
   * `moved`: ids the link route changed.
   */
  private async mapPictures(form: HTMLFormElement, progressBox: HTMLElement, worldId: string, name: string, offline: ReadonlySet<string>, moved?: ReadonlyMap<string, string>): Promise<{ put: number; line: string }> {
    const store = getActiveStore();
    const entry = getState().registry.worlds.find((w) => w.id === worldId);
    if (!store || !entry) return { put: 0, line: '' };
    const asked = this.askedMaps.map((m) => ({ ...m, id: moved?.get(m.id) ?? m.id }) as WorldMap);
    const ticked = form.querySelector<HTMLInputElement>('input[name="map-pictures"]')?.checked ?? false;
    const here = mapsWithPictureHere(await store.listElements().catch(() => getState().data.elements));
    if (!ticked) return { put: 0, line: picturesStayedLine(here) };
    const stop = new AbortController();
    const words = document.createElement('span');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'atlas-btn-ghost';
    button.dataset.action = 'stop-pictures';
    button.textContent = 'Stop here';
    button.addEventListener('click', () => { button.disabled = true; stop.abort(); });
    words.textContent = `${name} is online. Its pictures are next.`;
    progressBox.replaceChildren(words, ' ', button);
    progressBox.hidden = false;
    const done = await putMapPicturesOnline(entry, store, asked.filter((m) => !offline.has(m.id)), (nth, of) => {
      words.textContent = `${name} is online. ${of === 1 ? 'Its picture is on the way…' : `Picture ${nth} of ${of} is on the way…`}`;
    }, stop.signal);
    for (const map of asked) if (offline.has(map.id)) done.left.push({ map, why: 'The Map itself is not online.' });
    if (done.put.length > 0) await refreshElementsAfterWrite(store).catch((err) => console.warn('[make-online] the pictures are up, the refresh failed:', err));
    const since = here.filter((m) => !asked.some((a) => a.id === m.id));
    return { put: done.put.length, line: [picturesLeftLine(done), picturesStayedLine(since)].filter(Boolean).join(' ') };
  }

  // -----------------------------------------------------------------------
  // Route 1 — create new api world from this local world's contents.
  // -----------------------------------------------------------------------

  private async handleCreate(form: HTMLFormElement): Promise<void> {
    const errorBox = form.querySelector<HTMLElement>('[data-role="create-error"]')!;
    const progressBox = form.querySelector<HTMLElement>('[data-role="create-progress"]')!;
    const submitBtn = form.querySelector<HTMLButtonElement>('[data-action="create-submit"]')!;
    const inputs = form.querySelectorAll<HTMLInputElement>('input');
    errorBox.hidden = true;
    progressBox.hidden = true;

    const name = (form.querySelector<HTMLInputElement>('input[name="create-name"]')!).value.trim();
    const pin = (form.querySelector<HTMLInputElement>('input[name="create-pin"]')!).value.trim();

    // Pre-validate every required field BEFORE disabling inputs or calling
    // the server, so an empty one never looks like a partial send. Session
    // 221 W7: validate up front, focus the empty field, leave inputs editable.
    const signIn = missingSignIn(form);
    const missing = !name ? { input: form.querySelector<HTMLInputElement>('input[name="create-name"]'), line: 'Name is required' }
      : signIn ? signIn
      : !pin ? { input: form.querySelector<HTMLInputElement>('input[name="create-pin"]'), line: 'Account PIN is required' }
      : null;
    if (missing) {
      errorBox.textContent = missing.line;
      errorBox.hidden = false;
      missing.input?.focus();
      return;
    }

    inputs.forEach((i) => (i.disabled = true));
    submitBtn.disabled = true;
    submitBtn.textContent = 'Creating…';
    // Hide every cancel button in this modal during the in-flight create —
    // both routes' panes have one. Bailing mid-create-and-upload leaves
    // partial server-side state and a confused user.
    form.closest<HTMLElement>('[data-modal]')
      ?.querySelectorAll<HTMLButtonElement>('[data-action="cancel"]')
      .forEach((b) => (b.hidden = true));
    // No outside-click or Escape close while the upload runs: closing looked
    // like a cancel and was not, the work carried on unseen.
    this.dismissLocked = true;
    this.setBusy(true);

    try {
      // 0. An unfinished id update owns this world until it is finished or undone: its push sends
      // nothing (the engine skips a round while the journal stands), so a world made now would go
      // online empty under "is online". The link route refuses the same way.
      if (await getActiveStore()?.hasRekeyJournal()) {
        throw new PlainError('An id update in this world did not finish. In Settings, under This world, use Finish it or Undo it, then make it online.');
      }
      // Signed out: sign in first, so the account makes the world.
      if (signInInputs(form)) {
        progressBox.textContent = 'Signing in to OnlyWorlds…';
        progressBox.hidden = false;
        await signInFromFields(form, '', this.toasts);
      }
      // 1. Create new api world (server-side).
      progressBox.textContent = 'Creating world on onlyworlds.com…';
      progressBox.hidden = false;
      const lines = worldOriginLines(await getActiveStore()?.readWorldMeta().catch(() => null));
      const created = await createApiWorld({ name, pin, lines });
      const apiKey = created.apiKey;

      // 2. Build the v2 adapter for element CRUD (the SDK client
      //    exists only for the worlds.get fallback below).
      const adapter = buildV2Adapter(apiKey, pin);

      // 3. World id + name come straight from the create response (keel
      //    includes them); fall back to v2 GET /world only when absent.
      let world: { id?: string; name?: string } = { id: created.worldId, name: created.worldName };
      if (!world.id) {
        progressBox.textContent = 'Reading new world ID…';
        world = await adapter.getWorld();
      }
      if (!world.id) throw new Error('Server did not return a world ID');

      // 3b. Block double-link: refuse to link if another local world in this
      // atlas is already linked to this api world.
      const active1 = getState().active!;
      const dupe1 = findLinkedWorld(getState().registry, world.id, active1.worldId);
      if (dupe1) {
        throw new PlainError(alreadyLinkedLine(dupe1.name));
      }

      // 4. Push all local elements as CREATEs via pushOnce on a transient engine.
      //    Detach any existing engine first; we'll attach a fresh one after the
      //    registry transition.
      detachSyncEngine();
      const folder = getActiveStore()!;
      // This world was never linked (`open()` refuses a linked one) and the
      // new world is empty, so a baseline any element carries is from another
      // world (an Explore Moppetopia copy, a world file from a linked world).
      // Cleared, every element goes up as a create; left, a clean one was not
      // sent at all and the copy linked to an empty world.
      await clearForeignBaselines(folder, await folder.listElements());
      let pushDone = 0;
      let pushTotal = 0;
      const engine = new SyncEngine({
        folder,
        client: adapter,
        apiWorldId: world.id,
        // No onIdSwap: keel preserves client ids on CREATE (create-path
        // id-swap excised 2026-07-12).
        onPushProgress: (done, total) => {
          pushDone = done;
          pushTotal = total;
          progressBox.textContent = total === 0
            ? 'Uploading: nothing to send'
            : `Uploading ${done} of ${total} elements…`;
        },
      });
      const pushResult = await engine.pushOnce();

      // 5. Registry transition + persist global creds.
      const active = getState().active!;
      let reg = getState().registry;
      // A seat's secret is this world's PIN only (#104), never the account's.
      const seatSecret = isSeatSecret(pin) ? pin : undefined;
      if (!reg.pin && !seatSecret) reg = setPin(reg, pin);
      if (!seatSecret && pushProvedPin(pushResult)) reg = notePinState(reg, pin, 'proved');
      reg = attachApi(reg, active.worldId, { worldId: world.id, apiKey, worldName: world.name, seatSecret });
      saveRegistry(reg);
      patchSlice('registry', reg);

      // 6. Persist api credentials + cached server-side name to disk. Storing
      //    world_name in world.json means a reload-after-restart picks up the
      //    divergence display without a network fetch — atlas-root-flow's
      //    world rescan already reads world.json on import.
      await folder.writeWorldMeta({
        api: { world_id: world.id, api_key: apiKey, ...(world.name ? { world_name: world.name } : {}), ...(seatSecret ? { seat: {} } : {}) },
        // Un-demo on make-online (attachApi drops the registry mirror; the
        // merge + stringify drops an undefined key from world.json).
        demo: undefined,
      });

      // 7. Attach the long-running SyncEngine for this world.
      const updatedEntry = reg.worlds.find((w) => w.id === active.worldId)!;
      attachSyncEngine(updatedEntry, folder, { justLinked: true });

      const pictures = await this.mapPictures(form, progressBox, active.worldId, name, new Set(pushResult.failures.map((f) => f.element_id)));

      // 8. Toast + close.
      const failures = pushResult.failures.length;
      if (failures > 0) {
        // Say why: "will retry" was false for the commonest cause, an
        // id another world already holds, which fails every retry.
        // Registered as shown: the flush-on-attach
        // round re-sends the same failing set a moment later and must not
        // repeat the paragraph.
        this.toasts.show(`${name} is online. ${failureToastOnce(pushResult.failures, activeFilesWhere()) ?? describeFailures(pushResult.failures, activeFilesWhere())}${pictures.line ? ` ${pictures.line}` : ''}`,
          'error', 8000, { actions: newIdsFix(pushResult.failures, active.worldId) });
      } else {
        const uploaded = pushResult.pushed.creates + pushResult.pushed.updates;
        // The way back to the site: the world's own page there, where its members, keys and invites live.
        const page = owWorldUrl(world.id);
        this.toasts.show(`${name} is online · ${uploaded} element${uploaded === 1 ? '' : 's'}${pictures.put ? ` and ${pictures.put} picture${pictures.put === 1 ? '' : 's'}` : ''} uploaded${pictures.line ? `. ${pictures.line}` : ''}`, 'success', 0, {
          actions: [{ label: 'Open on onlyworlds.com', run: () => { window.open(page, '_blank', 'noopener'); } }],
        });
      }
      void pushDone; void pushTotal;
      this.hide();
    } catch (err) {
      console.warn('[make-online] create route failed:', err);
      const sentence = problemFor(err, { inline: true, doing: 'creating the world online', oneLine: true, who: isSeatSecret(pin) ? 'seat' : 'account' }).sentence;
      errorBox.textContent = sentence;
      errorBox.hidden = !sentence;
      progressBox.hidden = true;
      inputs.forEach((i) => (i.disabled = false));
      submitBtn.disabled = false;
      submitBtn.textContent = 'Create + upload';
      form.closest<HTMLElement>('[data-modal]')
        ?.querySelectorAll<HTMLButtonElement>('[data-action="cancel"]')
        .forEach((b) => (b.hidden = false));
      this.dismissLocked = false;
      this.setBusy(false);
    }
  }

  // -----------------------------------------------------------------------
  // Route 2 — link to existing api world with merge policy.
  // -----------------------------------------------------------------------

  private async handleLink(form: HTMLFormElement): Promise<void> {
    const errorBox = form.querySelector<HTMLElement>('[data-role="link-error"]')!;
    const progressBox = form.querySelector<HTMLElement>('[data-role="link-progress"]')!;
    const submitBtn = form.querySelector<HTMLButtonElement>('[data-action="link-submit"]')!;
    const inputs = form.querySelectorAll<HTMLInputElement>('input');
    errorBox.hidden = true;
    progressBox.hidden = true;

    const apiKey = (form.querySelector<HTMLInputElement>('input[name="link-api-key"]')!).value.trim();
    const pin = (form.querySelector<HTMLInputElement>('input[name="link-pin"]')!).value.trim();
    const policyRadio = form.querySelector<HTMLInputElement>('input[name="link-policy"]:checked');
    const policy: MergePolicy = (policyRadio?.value === 'c') ? 'c' : 'b';
    const matchByNameInput = form.querySelector<HTMLInputElement>('input[name="link-match-by-name"]');
    const matchByName = matchByNameInput?.checked ?? true;

    if (!apiKey) {
      errorBox.textContent = 'API key is required';
      errorBox.hidden = false;
      return;
    }
    // A read key cannot take this world's elements up, and no PIN goes beside one.
    if (readsOnlyByShape(apiKey)) {
      errorBox.textContent = READ_KEY_CANNOT_LINK;
      errorBox.hidden = false;
      return;
    }
    if (!pin) {
      errorBox.textContent = 'Account PIN or seat secret is required';
      errorBox.hidden = false;
      return;
    }

    inputs.forEach((i) => (i.disabled = true));
    submitBtn.disabled = true;
    submitBtn.textContent = 'Linking…';
    form.closest<HTMLElement>('[data-modal]')
      ?.querySelectorAll<HTMLButtonElement>('[data-action="cancel"]')
      .forEach((b) => (b.hidden = true));
    // No outside-click or Escape close while the upload runs: closing looked
    // like a cancel and was not, the work carried on unseen.
    this.dismissLocked = true;
    this.setBusy(true);

    try {
      // 1. Validate via v2 GET /world.
      progressBox.textContent = 'Validating credentials…';
      progressBox.hidden = false;
      const client = buildV2Adapter(apiKey, pin);
      let world: { id?: string; name?: string };
      let pinProved: boolean;
      try {
        world = await client.getWorld();
        // What the key can do, from /me: the PIN is proved only beside a key that writes.
        const read = await client.keyScope();
        if (read.scope === 'read') throw new PlainError(READ_KEY_CANNOT_LINK);
        pinProved = read.pinProved;
        // keel took the PIN beside this key that writes: said of the PIN kept here, if it is this one.
        if (pinProved && !isSeatSecret(pin)) recordPinState(pin, 'proved');
      } catch (err) {
        // A refused key, an unknown world or no connection, in words (A38;
        // offline used to show "Failed to fetch"); the rest as it came.
        if (!isSeatSecret(pin) && isPinRefusal(err)) recordPinState(pin, 'refused');
        throw keyCheckError(err, { seat: isSeatSecret(pin) });
      }
      if (!world.id) throw new Error('Server returned no world ID');

      // 1b. Block double-link: refuse if another local world in this atlas
      // is already linked to this api world.
      const active0 = getState().active!;
      const dupe0 = findLinkedWorld(getState().registry, world.id, active0.worldId);
      if (dupe0) {
        throw new PlainError(alreadyLinkedLine(dupe0.name));
      }

      // 2. The merge, through the Route 2 runner: the id-move lock, the
      //    app inert, rooms flushed, local ids moved onto the server's with
      //    the journaled kernel BEFORE any server call, the screen following
      //    the disk, then the server phase. The link step runs inside the
      //    runner's lock so no live-folder pass sees a half-linked world.
      const adapter = buildV2Adapter(apiKey, pin);
      detachSyncEngine();
      const folder = getActiveStore()!;
      const worldId = active0.worldId;
      const renderProgress = (p: MergeProgress) => {
        progressBox.textContent = p.phase === 'list'
          ? 'Reading server elements…'
          : p.phase === 'ids'
            // The kernel's count is file writes, not elements.
            ? `Moving links to the online ids: ${p.done} of ${p.total}…`
            : `Merging ${p.done} of ${p.total} elements…`;
      };
      let failureDetail: string | null = null;
      const mergeResult = await runRoute2({
        store: folder,
        worldId,
        adapter,
        policy,
        matchByName,
        onProgress: renderProgress,
        link: async (result) => {
          // The double-link check again: another tab may have
          // linked a different local world to this api world during the merge.
          const dupe = findLinkedWorld(getState().registry, world.id!, worldId);
          if (dupe) {
            throw new PlainError(import.meta.env.VITE_ATLAS_SHELL ? appWords('online.linkedMeanwhile', { name: dupe.name }) : `While linking, "${dupe.name}" was linked to this OnlyWorlds world in another tab. Unlink one of them, then run Make online again.`);
          }
          // 3. Registry transition + persist creds (read now: the id move
          //    rewrote this world's entry).
          let reg = getState().registry;
          // A seat's secret is this world's PIN only (#104), never the account's.
          const seatSecret = isSeatSecret(pin) ? pin : undefined;
          if (!reg.pin && !seatSecret && pinProved) reg = setPin(reg, pin);
          if (!seatSecret && pinProved) reg = notePinState(reg, pin, 'proved');
          reg = attachApi(reg, worldId, { worldId: world.id!, apiKey, worldName: world.name, seatSecret });
          saveRegistry(reg);
          patchSlice('registry', reg);

          // 4. Persist api credentials + cached server-side name to disk.
          await folder.writeWorldMeta({
            api: { world_id: world.id!, api_key: apiKey, ...(world.name ? { world_name: world.name } : {}), ...(seatSecret ? { seat: {} } : {}) },
            // Un-demo on make-online (see Route 1 note).
            demo: undefined,
          });

          // 5. Attach SyncEngine for ongoing sync. The merge's failure set is
          // registered as shown FIRST (as Route 1 does): the
          // attach's flush retries the same set a moment later and must not
          // toast the same paragraph a second time.
          failureDetail = result.failures.length > 0
            ? (failureToastOnce(result.failures, activeFilesWhere()) ?? describeFailures(result.failures, activeFilesWhere()))
            : null;
          const updatedEntry = reg.worlds.find((w) => w.id === worldId)!;
          attachSyncEngine(updatedEntry, folder, { justLinked: true });
        },
      });

      const pictures = await this.mapPictures(form, progressBox, worldId, world.name || 'This world',
        new Set([...mergeResult.failures.map((f) => f.element_id), ...(mergeResult.hiddenOnline ?? []).map((h) => h.id)]), mergeResult.rekeyed);

      // 6. Toast.
      const { creates, updates, skipped, downloaded, proposed, failures } = mergeResult;
      const failed = failures.length;
      const parts: string[] = [];
      if (creates) parts.push(`${creates} pushed`);
      if (updates) parts.push(`${updates} updated`);
      if (proposed) parts.push(`${proposed} sent for the keeper's review`);
      if (skipped) parts.push(`${skipped} skipped`);
      if (downloaded) parts.push(`${downloaded} downloaded`);
      if (failed) parts.push(`${failed} failed`);
      if (pictures.put) parts.push(`${pictures.put} picture${pictures.put === 1 ? '' : 's'} put online`);
      const summary = parts.length ? parts.join(', ') : 'Nothing to merge';
      const verb = failed > 0
        ? (m: string) => this.toasts.show(m, 'error', 8000, { actions: newIdsFix(failures, worldId) })
        // What is said of a picture that stayed is read, so it waits to be closed.
        : (m: string) => this.toasts.show(m, 'success', 4000, pictures.line ? { sticky: true } : {});
      const unmatched = ambiguousLine(mergeResult.ambiguous);
      const spatial = childClashLine(mergeResult.childClashes);
      const hiddenLeft = hiddenOnlineLine(mergeResult.hiddenOnline ?? []);
      verb(`Linked to ${world.name || 'world'} · ${summary}${unmatched ? `. ${unmatched}` : ''}${spatial ? `. ${spatial}` : ''}${hiddenLeft ? `. ${hiddenLeft}` : ''}${failureDetail ? `. ${failureDetail}` : ''}${pictures.line ? `. ${pictures.line}` : ''}`);
      // Files the id move could not open keep their old links,
      // said as the Settings re-key says it.
      if (mergeResult.unrewritten.length > 0) {
        const { unrewrittenMessage } = await import('./rekey-modal');
        this.toasts.error(unrewrittenMessage(mergeResult.unrewritten), 10_000);
      }

      this.hide();
    } catch (err) {
      // A twice-stopped id move arrives already worded (the runner's
      // LINK_STOPPED_LINE, a MergeRefusedError): problemFor
      // passes refusals through and words the rest.
      console.warn('[make-online] link route failed:', err);
      const sentence = problemFor(err, { inline: true, doing: 'linking this world', who: isSeatSecret(pin) ? 'seat' : 'account' }).sentence;
      errorBox.textContent = sentence;
      errorBox.hidden = !sentence;
      progressBox.hidden = true;
      inputs.forEach((i) => (i.disabled = false));
      submitBtn.disabled = false;
      submitBtn.textContent = 'Link + sync';
      form.closest<HTMLElement>('[data-modal]')
        ?.querySelectorAll<HTMLButtonElement>('[data-action="cancel"]')
        .forEach((b) => (b.hidden = false));
      this.dismissLocked = false;
      this.setBusy(false);
    }
  }
}


