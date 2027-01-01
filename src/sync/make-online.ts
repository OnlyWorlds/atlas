/**
 * Make-Online helpers — used by the Make-Online modal.
 *
 * Route 1 (create new api world): POST /api/v2/account/worlds on the
 * signed-in account, then push all local elements to the new api world as
 * CREATEs. Signed out, the forms sign in first (`ui/sign-in-fields.ts`).
 *
 * Route 2 (link existing api world): list all server elements, plan the
 * match (`plan-merge.ts`), move name-matched locals onto the server's ids
 * with the journaled re-key kernel, then apply the plan per policy:
 *   - (b) overwrite-on-match: matched → UPDATE server with local; unmatched → CREATE.
 *   - (c) keep-server: matched → the server's record lands locally; unmatched → CREATE.
 *
 * Both routes leave the folder state coherent (every locally-present
 * element has a `server_updated_at` baseline set on success).
 */

import { OwApiError, OwV2Client } from '@onlyworlds/sdk';
import { ATLAS_CLIENT_NAME, DEFAULT_V2_BASE, OwV2ClientAdapter } from './ow-v2-client-adapter';
import { accountErrorMessage } from './account-client';
import { noteAccountRefusal, SIGN_IN_ENDED_LINE } from './sign-in-ended';
import { SIGNED_IN_AGAIN_LINE } from './token-revoke';
import { PlainError } from '../core/plain-error';
import { isSeatSecret } from '../core/seat';
import { getState } from '../core/state';
import { devV2Base } from './dev-api-base';
import type { FolderStore } from '../store/folder-store';
import { ALL_ELEMENT_TYPES } from '../core/types';
import { planMerge, type ServerRec } from './plan-merge';
import { startRekey, type RekeyHooks } from '../store/rekey';
import { isPageNarrative, pageBlocksFromStory } from '../core/sharing';

import type { Element, ElementType, PerElementFailure } from '../core/types';
import type { OwApiClient, BulkItem } from './sync-engine';
import { isHostBlocked, isHostRefusal, REPLACED_HELD_LINE } from './sync-engine';
import { patchOver, SENDS_PER_ROUND } from './change-seq';
import { heldStory, storyOf } from '../core/page-base';
import { notingSends } from './page-sends';
import { isKnownOf } from './known-of';
import { isHiddenMark } from '../core/hidden-mark';
import { stampWordOf } from '../core/door-trail';
import { isOwProposed, withProposed } from './proposals';
import { slicePushRefusal } from '../core/provenance';
import { KIND_WAITS_MESSAGE, KindFaultError, kindFailure, kindFaultFrom, kindFaultOf } from './kind-fault';
import { splitByRefusedLinks } from './sync-engine';
import { numberFieldsFor } from '../editor/field-schema';

/** Test seam: override the OW base URL; buildV2Adapter derives its /api/v2 from it. */
export function setMakeOnlineBaseUrl(url: string): void {
  // Stored at module level so tests can swap before building an adapter.
  // Production code never calls this — base defaults to onlyworlds.com.
  overriddenBase = url;
}

let overriddenBase: string | null = null;

// ---------------------------------------------------------------------------
// Route 1: create new api world
// ---------------------------------------------------------------------------

export interface CreateApiWorldOpts {
  name: string;
  pin: string;
  /** The folder's provenance lines (`worldOriginLines`), kept by keel as the world's origin. */
  lines?: WorldOriginLines;
}

export interface WorldOriginLines {
  source?: Record<string, unknown>;
  producer?: Record<string, unknown>;
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * What a world made online from this folder tells keel about where it came
 * from (folder spec 0.3.16 §4.2): the folder's own `source` and
 * `producer` lines, as the folder holds them, which keel keeps as the world's
 * `origin`. Only lines keel takes: an object, its `world` or `tool` a string
 * when present (keel answers 422 otherwise, and a foreign folder's odd line
 * must never stop a world going online). A folder with neither sends neither.
 */
export function worldOriginLines(meta: unknown): WorldOriginLines {
  const out: WorldOriginLines = {};
  if (!isPlainObject(meta)) return out;
  const { source, producer } = meta;
  if (isPlainObject(source) && (source.world === undefined || typeof source.world === 'string')) out.source = source;
  if (isPlainObject(producer) && typeof producer.tool === 'string') out.producer = producer;
  return out;
}

export interface CreateApiWorldResult {
  apiKey: string;
  /**
   * Present when the server includes them in the create response (keel does:
   * `{success, world_id, name, version, api_key}` — probed 2026-07-12).
   * Callers use these directly and fall back to `client.worlds.get()` only
   * when absent.
   */
  worldId?: string;
  worldName?: string;
}

/**
 * Create a new api world on the signed-in account:
 * `POST /api/v2/account/worlds` with the PIN: a PIN (never a seat secret)
 * goes with the create, checked against an account's PIN before anything is written (401
 * param=pin on a mismatch) or set as a pinless account's PIN; an older keel's
 * 422 param=pin for a pinned account gets the create without it. The 201
 * carries the world row + full WRITE key in one round-trip.
 *
 * Signed out it refuses: the v1 `create-world-external` lane (name + email +
 * PIN) is retired; the forms sign in first.
 *
 * Throws on validation failure, rate limit, network error — the caller
 * surfaces these as inline error messages.
 */
export async function createApiWorld(opts: CreateApiWorldOpts): Promise<CreateApiWorldResult> {
  const name = opts.name.trim();
  const pin = opts.pin.trim();
  if (!name) throw new Error('Name is required');

  const token = getState().registry.account_token;
  if (token) {
    // The SDK's one implementation of the account's world create
    // (createAccountWorld, SDK 4.66.0, 2026-10-23); Atlas's own call retired
    // with 1.83.1.
    const client = new OwV2Client({ apiKey: token, baseUrl: devV2Base() ?? DEFAULT_V2_BASE, client: ATLAS_CLIENT_NAME });
    // The folder's lines are a courtesy to keel, never a reason the world
    // stays offline: a line keel refuses goes once more without
    // them.
    let lines = opts.lines ?? {};
    const create = async (withPin?: string) => {
      const input = () => ({ name, ...(withPin !== undefined ? { pin: withPin } : {}), ...lines } as Parameters<OwV2Client['createAccountWorld']>[0]);
      try {
        return await client.createAccountWorld(input());
      } catch (err) {
        if (!(err instanceof OwApiError && err.status === 422 && (err.param === 'source' || err.param === 'producer'))) throw err;
        console.warn('[atlas:make-online] keel refused the provenance lines; creating without them', err);
        lines = {};
        return client.createAccountWorld(input());
      }
    };
    // The PIN goes with the create, so keel checks it against the account's
    // before the world exists (keel, 2026-11-07): a wrong PIN makes nothing,
    // where it used to make an empty world and fail at the push. A pinless
    // account takes it as its PIN. A seat secret is never an account PIN, so
    // it is not sent here.
    const sendPin = pin && !isSeatSecret(pin) ? pin : undefined;
    let created;
    try {
      created = await create(sendPin);
    } catch (err) {
      if (err instanceof OwApiError && err.status === 401 && err.param === 'pin') {
        throw new PlainError('OnlyWorlds did not accept this account PIN. Nothing was made. Check it, then try again.');
      }
      if (err instanceof OwApiError && err.status === 422 && err.param === 'pin') {
        if (sendPin !== undefined) {
          // A keel that refuses a pinned account's PIN (before 2026-11-07, or
          // rolled back) makes the world without it, as before; a pinless
          // account refuses digits it cannot take as its PIN (0123).
          try {
            created = await create();
          } catch (err2) {
            if (err2 instanceof OwApiError && err2.status === 422 && err2.param === 'pin') {
              throw new PlainError('A new account sets its account PIN here: four digits, from 1000 to 9999.');
            }
            throw err2;
          }
        } else {
          // Fresh account: the PIN is required and becomes the account PIN.
          if (!pin) throw new PlainError('Enter your account PIN first. A new account sets its account PIN here.');
          created = await create(pin);
        }
      } else {
        // Only the account refusals Atlas has words for pass as refusals;
        // anything else keeps its kind and details.
        // A sign-in that ended lets the token go first (2026-12-05, R1), so the words say so.
        const refusal = noteAccountRefusal(err, token);
        if (refusal === 'ended') throw new PlainError(SIGN_IN_ENDED_LINE);
        // Another tab signed in again or signed out meanwhile: the dialog's press still gets an answer.
        if (refusal === 'moved') throw new PlainError(getState().registry.account_token ? SIGNED_IN_AGAIN_LINE : SIGNED_OUT_LINE);
        const coded = err instanceof OwApiError && (err.code === 'key_revoked' || err.status === 401 || err.code === 'rate_limited');
        throw coded ? new PlainError(accountErrorMessage(err)) : err;
      }
    }
    if (!created || typeof created.key !== 'string' || !created.key || typeof created.id !== 'string') {
      throw new Error('create-world response missing id or key');
    }
    return { apiKey: created.key, worldId: created.id, worldName: created.name };
  }

  throw new PlainError(SIGNED_OUT_LINE);
}

const SIGNED_OUT_LINE = 'Sign in to OnlyWorlds first: the new world is made on your account.';

// ---------------------------------------------------------------------------
// Route 2: merge a local world into an existing api world
// ---------------------------------------------------------------------------

export type MergePolicy = 'b' | 'c';

export interface MergeProgress {
  done: number;
  total: number;
  /** 'ids' = local elements moving onto the server's ids (the re-key kernel). */
  phase: 'list' | 'ids' | 'apply';
}

export interface MergeResult {
  /** Local-only elements pushed to server. */
  creates: number;
  /** Matched elements whose local content overwrote server (policy b only). */
  updates: number;
  /** Matched elements where server kept its version (policy c only). */
  skipped: number;
  /** Server-only elements downloaded to local. Same for both policies. */
  downloaded: number;
  /** Matched elements keel took as proposals for the keeper (a seat on a reviewed world, conv. 163). */
  proposed: number;
  failures: PerElementFailure[];
  /** Names left unmatched because two or more on one side share them (per type). */
  ambiguous: Array<{ type: ElementType; name: string }>;
  /** Maps and zones left unmatched because both sides have pins or markers on them. */
  childClashes: Array<{ type: ElementType; name: string }>;
  /** Local id → server id, the elements that took the server's id. */
  rekeyed: Map<string, string>;
  /** Elements whose file could not be read, so their links still name old ids. */
  unrewritten: string[];
  /** Server records not downloaded because a local element of another type has the id. */
  idClashes: Array<{ id: string; localType: ElementType; serverType: ElementType }>;
  /** Hidden here, shown online under the same id (conv. 170): left as they are, nothing sent. */
  hiddenOnline: Array<{ id: string; type: ElementType; name: string }>;
}

/** Make online's refusal for a key that cannot hide, with hidden elements in the folder (conv. 170). */
export function hiddenRouteRefusal(n: number): string {
  const what = n === 1 ? 'a hidden element' : `${n} hidden elements`;
  return `This world holds ${what}, and only the owner and co-builders of the online world can put a hidden element there. Link with the owner's key or a co-builder's, and nothing is sent until then.`;
}

export interface MergeOpts {
  /**
   * Whether same-name elements are the same element. Default true. When
   * false only exact id matches count, and name collisions upload as their
   * own elements ("John the merchant" + "John the bandit").
   */
  matchByName?: boolean;
  onProgress?: (p: MergeProgress) => void;
  /** The atlas world id, for the re-key journal. Default: world.json's id. */
  worldId?: string;
  /** Step 6p of the re-key: browser state that names element ids (the app passes `rekeyPersistedState`). */
  rekeyPersistedState?: RekeyHooks['rekeyPersistedState'];
  /**
   * Right after the local ids moved, before any server call: the app's
   * screen follows the disk here (`rekeyLiveUi`), so a later failure never
   * leaves the UI on ids the folder no longer has.
   */
  onRekeyed?: (map: ReadonlyMap<string, string>) => void | Promise<void>;
}

/** Route 2 will not start: nothing was read or written. The message is for the user. */
export class MergeRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MergeRefusedError';
  }
}

/**
 * Make online, before anything is sent: an element that will go up as a
 * create but carries a server baseline (a downloaded copy such as Explore
 * Moppetopia, a world file exported from a linked world, a folder copied out
 * of an api world, an unlink without reset) holds a stamp from some other
 * world. It never reached THIS server, so it becomes never-synced here.
 * Left stamped, a clean one is not sent at all (the store lists it as
 * unchanged), and a failed create reads as synced, then as deleted online,
 * for good. Both routes use it: the link route on its planned creates, the
 * create route on every element (the new world is empty).
 */
export async function clearForeignBaselines(folder: FolderStore, elements: readonly Element[]): Promise<void> {
  for (const e of elements) {
    if (e.server_updated_at) await folder.clearServerBaseline(e.id);
  }
}

/**
 * Bidirectional merge between a local folder and an existing api world
 * (Route 2, rebuilt onto the re-key kernel). Three buckets after
 * `planMerge` (per type: ids first, then unique names):
 *   - **Local-only**: CREATE on the server.
 *   - **Server-only**: DOWNLOAD into the folder.
 *   - **Matched**: policy (b) the local content goes up (PATCH, then the
 *     server's full response lands locally); policy (c) the server's record
 *     lands locally and the local content, rich text included, is given up;
 *     a page's blocks are its content, so they go too and are rebuilt from
 *     the server's story. Atlas's own bindings (map image, aliases)
 *     survive both.
 *
 * The order is the design (a design note of 2026-09-29,
 * its Option A). A name match means a local element O IS server element N, so
 * FIRST the journaled kernel moves O onto N locally (every link, prose link,
 * chip, page block and media file), and only THEN does anything talk to the
 * server, with every decision keyed by an id that will not change again. The
 * old order re-derived "O is N" from disk and could not read a half-done
 * swap: a crash between writing N and removing O put a duplicate on the
 * server on the rerun. Now O and N coexist only inside the journal's window,
 * and nothing matches against a world while a journal exists.
 *
 * Crash points: before the kernel, nothing is written. Inside it, the journal
 * stays and the SERVER IS UNTOUCHED; the caller retries it as recovery, else
 * the next open finishes it, and a rerun matches by id. In the server phase,
 * a rerun matches everything by id (a created-but-unstamped element is in the
 * server list), so nothing duplicates.
 *
 * Per-element server errors, and per-element disk errors while stamping,
 * are non-fatal and recorded in `failures`. A kernel error throws with
 * nothing sent; a listing or planning error throws before anything is
 * written. The caller reloads the element list on any exit after the kernel
 * (`make-online-run.ts`).
 */
export async function mergeLocalIntoApi(
  folder: FolderStore,
  client: OwApiClient,
  policy: MergePolicy,
  optsOrProgress?: MergeOpts | ((p: MergeProgress) => void)
): Promise<MergeResult> {
  const adapter = notingSends(client, folder);
  // Back-compat: callers can still pass a progress callback as the 4th arg.
  const opts: MergeOpts = typeof optsOrProgress === 'function'
    ? { onProgress: optsOrProgress }
    : (optsOrProgress ?? {});
  const matchByName = opts.matchByName ?? true;
  const onProgress = opts.onProgress;

  // 0. An unfinished id update owns this world until it is finished or
  // discarded: matching against a half-moved world is how duplicates were made.
  if (await folder.hasRekeyJournal()) {
    throw new MergeRefusedError('An id update in this world did not finish. In Settings, under This world, use Finish it or Undo it, then link again.');
  }
  // A slice that is not the whole world is never merged in as the whole (folder spec §4.2, P1).
  const sliceMeta = await folder.readWorldMeta().catch(() => null);
  const sliceRefusal = slicePushRefusal(sliceMeta, String(sliceMeta?.name ?? 'this world'));
  if (sliceRefusal) throw new MergeRefusedError(sliceRefusal);

  // A hidden element goes up hidden or not at all (folder spec §4.8, conv. 170): keel makes one hidden
  // for the owner or a co-builder only, so any other key is told before anything is sent.
  const locals = (await folder.listElements()).filter(e => !isKnownOf(e));
  const hiddenHere = locals.filter(isHiddenMark).length;
  if (hiddenHere > 0 && adapter.me) {
    const role = await adapter.me().then(r => r.role, () => null);
    if (role === 'contributor' || role === 'guest') throw new MergeRefusedError(hiddenRouteRefusal(hiddenHere));
  }

  // 1. List all server elements (one fetch per type).
  const serverByType = new Map<ElementType, ServerRec[]>();
  let serverTotalForList = 0;
  for (const type of ALL_ELEMENT_TYPES) {
    onProgress?.({ done: 0, total: serverTotalForList, phase: 'list' });
    const records = await adapter.listElements(type);
    serverByType.set(type, records);
    serverTotalForList += records.length;
  }

  // 2. Plan. Nothing is written yet.
  // keel's stubs stay out of the merge: never a create or an update (conv. 155, I4).
  const plan = planMerge(locals, serverByType, { matchByName });

  // 3. Local ids onto the server's ids, journaled. A throw here leaves the
  // journal (the server has not been touched) and propagates.
  let rekeyed = new Map<string, string>();
  let unrewritten: string[] = [];
  if (plan.pairs.size > 0) {
    const worldId = opts.worldId ?? (await folder.readWorldMeta()).id;
    const r = await startRekey(
      folder,
      { worldId, pairs: plan.pairs, allowStaleBaseline: true, origin: 'merge' },
      {
        onProgress: (done, total) => onProgress?.({ done, total, phase: 'ids' }),
        rekeyPersistedState: opts.rekeyPersistedState,
      },
    );
    rekeyed = r.map;
    unrewritten = r.unrewritten;
    if (rekeyed.size > 0) await opts.onRekeyed?.(rekeyed);
  }

  // 4. The server phase. Every decision is same-id now: a renamed local
  // carries the server's id.
  //
  // A file the kernel could not rewrite still names old ids; its cached body
  // must not go up. It stays local, named in `unrewritten`.
  const unreadable = new Set(unrewritten);
  // A planned create carrying a stale baseline never reached THIS server, so
  // it is never-synced before anything is sent (`clearForeignBaselines`).
  await clearForeignBaselines(folder, plan.creates.map(c => c.local).filter(l => !unreadable.has(l.id)));
  // Ids an earlier, unfinished run of this route created: on a
  // rerun they meet their own upload as a same-id match.
  const ownUploads = new Set((await folder.readSyncState()).route2_created ?? []);
  type Matched = { id: string; local: Element; server: ServerRec; type: ElementType };
  const matched: Matched[] = [
    ...plan.sameId.map(m => ({ id: m.local.id, local: m.local, server: m.server, type: m.type })),
    ...plan.renamed.map(m => ({ id: m.server.id, local: m.local, server: m.server, type: m.type })),
  ];
  const creates = plan.creates.filter(c => !unreadable.has(c.local.id));
  const total = plan.downloads.length + creates.length + matched.length;
  let done = 0;
  const tick = () => { done++; onProgress?.({ done, total, phase: 'apply' }); };
  const counts = { creates: 0, updates: 0, skipped: 0, downloaded: 0, proposed: 0 };
  const failures: PerElementFailure[] = [];
  for (const c of plan.creates) {
    if (unreadable.has(c.local.id)) {
      failures.push({ element_id: c.local.id, type: c.type, operation: 'create', message: 'its file could not be read, so it was not uploaded' });
    }
  }

  // 4a. Downloads first: a create or update may link to them.
  for (const d of plan.downloads) {
    try {
      const { updated_at, ...body } = d.server;
      await folder.applyServerRecord(d.type, body, updated_at);
      counts.downloaded++;
    } catch (err) {
      failures.push({ element_id: d.server.id, type: d.type, operation: 'create', message: errText(err) });
    } finally {
      tick();
    }
  }

  // 4b. Creates before matched updates: a matched element may link to a new one.
  // Bodies are read from disk now, after the kernel rewrote their links.
  // Read from DISK inside the element's chain: an outside
  // write no live pass adopted (the route holds the live folder off) must be
  // what goes up, not the cached body it would silently revert.
  const sendable = async (id: string): Promise<{ body: Record<string, unknown>; sent: string } | null> => {
    const current = await folder.updateElementWith(id, () => null);
    if (!current) return null;
    // An integer field keel would store cut or refuse (2.5, a word) is that element's failure, named.
    const fault = kindFaultOf(current.type, current);
    if (fault) throw new KindFaultError(fault);
    const { local_updated_at, server_updated_at: _s, ...body } = current;
    // A number held as "" (an outside writer's empty) is unset: keel refuses `int("")`, as the push says.
    for (const f of numberFieldsFor(current.type)) if (body[f] === '') body[f] = null;
    return { body, sent: local_updated_at ?? '' }; // '' = sent with none (never "passed nothing")
  };

  async function createOne(c: { local: Element; type: ElementType }): Promise<void> {
    try {
      const s = await sendable(c.local.id);
      if (!s) return;
      const response = await adapter.createElement(c.type, s.body);
      if (response.id !== c.local.id) {
        // keel preserves client ids; a different id is a contract break, not
        // something to paper over with a second id move here.
        throw new Error(`the server gave it a different id (${response.id})`);
      }
      await folder.stampServerUpdatedAt(c.local.id, c.type, response.updated_at, s.sent, stampWordOf(response), { story: heldStory(s.body, response) });
      counts.creates++;
    } catch (err) {
      failures.push({ element_id: c.local.id, type: c.type, operation: 'create', message: errText(err), ...serverOf(err), ...namedOf(err), ...kindFaultFrom(err) });
    } finally {
      tick();
    }
  }

  // v2: batches of 2+ go through /bulk, one atomic request with server-side
  // FK resolution INCLUDING CYCLES (a cyclic web of local-only elements, the
  // Sikelia class, could never land one at a time).
  async function processBulkCreates(decisions: Array<{ local: Element; type: ElementType }>, isRetry = false): Promise<void> {
    const batch: Array<{ dec: { local: Element; type: ElementType }; item: BulkItem; sent: string }> = [];
    for (const dec of decisions) {
      // A file that will not parse is that element's failure, not the batch's
      // (the disk read is strict).
      let s: Awaited<ReturnType<typeof sendable>>;
      try {
        s = await sendable(dec.local.id);
      } catch (err) {
        failures.push({ element_id: dec.local.id, type: dec.type, operation: 'create', message: errText(err), ...kindFaultFrom(err) });
        tick();
        continue;
      }
      if (!s) { tick(); continue; }
      batch.push({ dec, item: { type: dec.type, element: s.body }, sent: s.sent });
    }
    if (batch.length === 0) return;

    let result: Awaited<ReturnType<NonNullable<OwApiClient['bulkCreate']>>>;
    try {
      // create_only (conv. 192, R5): an id keel holds is its slot's 409, never replaced. Here such a slot
      // is that element's failure; the engine's first round meets the id again and its held-copy path
      // decides (the same content adopted, other content held for the person).
      result = await adapter.bulkCreate!(batch.map(b => b.item), {
        atomic: true,
        idempotencyKey: crypto.randomUUID(),
        createOnly: true,
      });
    } catch (err) {
      const message = errText(err);
      const server = serverOf(err);
      for (const b of batch) {
        failures.push({ element_id: b.dec.local.id, type: b.dec.type, operation: 'create', message, ...server });
        tick();
      }
      return;
    }

    if (!result.errors) {
      // Everything landed atomically. Stamp from the per-item timestamp echo
      // (keel D46) where present; only items lacking it fall to the read-back
      // backfill (small batch → per-element GET, large → one list walk per
      // pushed type). Never stamp client now().
      const needBackfill: typeof batch = [];
      for (let i = 0; i < batch.length; i++) {
        // create_only never replaces (conv. 192, R5), as the engine's push says: a 200 slot is that element's
        // failure, never stamped or counted as created.
        if (result.items[i]?.status === 200) {
          console.error('[atlas:sync] merge /bulk create_only answered 200 (replaced) for an id Atlas sent: a broken contract', { id: batch[i].dec.local.id, type: batch[i].dec.type });
          failures.push({ element_id: batch[i].dec.local.id, type: batch[i].dec.type, operation: 'create', status: 200, source: 'server', message: REPLACED_HELD_LINE });
          tick();
          continue;
        }
        const echo = result.items[i]?.updatedAt;
        if (typeof echo === 'string' && echo) {
          // A stamp that throws (a file gone corrupt) is that element's
          // failure, never the whole merge's.
          try {
            await folder.stampServerUpdatedAt(batch[i].dec.local.id, batch[i].dec.type, echo, batch[i].sent, undefined, { story: storyOf(batch[i].item.element) });
            counts.creates++;
          } catch (err) {
            failures.push({
              element_id: batch[i].dec.local.id, type: batch[i].dec.type, operation: 'create',
              message: `created but its baseline could not be saved: ${errText(err)}`,
            });
          }
          tick();
        } else {
          needBackfill.push(batch[i]);
        }
      }
      if (needBackfill.length === 0) return;
      if (needBackfill.length <= 20) {
        for (const b of needBackfill) {
          const id = b.dec.local.id;
          try {
            const remote = await adapter.getElement(b.dec.type, id);
            if (!remote) throw new Error('created element missing on read-back');
            await folder.stampServerUpdatedAt(id, b.dec.type, remote.updated_at, b.sent, stampWordOf(remote));
            counts.creates++;
          } catch (err) {
            failures.push({
              element_id: id, type: b.dec.type, operation: 'create',
              message: `created but baseline backfill failed: ${errText(err)}`,
            });
          }
          tick();
        }
      } else {
        const byType = new Map<ElementType, typeof batch>();
        for (const b of needBackfill) {
          if (!byType.has(b.dec.type)) byType.set(b.dec.type, []);
          byType.get(b.dec.type)!.push(b);
        }
        for (const [type, group] of byType) {
          let remoteById = new Map<string, string>();
          try {
            const listed = await adapter.listElements(type);
            remoteById = new Map(listed.map(r => [r.id, r.updated_at]));
          } catch (err) {
            console.warn(`[atlas:sync] merge bulk backfill list walk failed for ${type}:`, err);
          }
          for (const b of group) {
            const id = b.dec.local.id;
            const ts = remoteById.get(id);
            if (ts) {
              try {
                await folder.stampServerUpdatedAt(id, type, ts, b.sent);
                counts.creates++;
              } catch (err) {
                failures.push({
                  element_id: id, type, operation: 'create',
                  message: `created but its baseline could not be saved: ${errText(err)}`,
                });
              }
            } else {
              failures.push({
                element_id: id, type, operation: 'create',
                message: 'created but baseline backfill failed: not present in post-bulk list walk',
              });
            }
            tick();
          }
        }
      }
      return;
    }

    // errors: true under atomic → server rolled EVERYTHING back. Fail the bad
    // items, retry the survivors once.
    const survivors: Array<{ local: Element; type: ElementType }> = [];
    result.items.forEach((it, i) => {
      const b = batch[i];
      if (!b) return;
      if (it.status < 400) {
        survivors.push(b.dec);
        return;
      }
      failures.push({
        element_id: b.dec.local.id,
        type: b.dec.type,
        operation: 'create',
        message: it.error?.message || 'bulk item failed',
        status: it.status,
        ...(typeof it.error?.code === 'string' ? { code: it.error.code } : {}),
        // The field and the limit keel named for this item, so its words say which (a depth refusal names the key).
        ...(typeof it.error?.param === 'string' ? { param: it.error.param } : {}),
        ...(typeof it.error?.limit === 'string' ? { limit: it.error.limit } : {}),
      });
      tick();
    });
    if (isRetry || survivors.length === 0) {
      for (const s of survivors) {
        failures.push({
          element_id: s.local.id, type: s.type, operation: 'create',
          message: 'rolled back by failing peers in the atomic batch; retry exhausted',
        });
        tick();
      }
      return;
    }
    await processBulkCreates(survivors, /* isRetry */ true);
  }

  // conv. 200: a new element whose integer field holds what keel would store cut or refuse is held here,
  // named, and so is one that links it (keel would refuse the link), read from disk after the kernel's rewrite.
  const kindHeld = new Set<string>();
  {
    const now: Element[] = [];
    // Read as `sendable` reads (from disk, in the element's chain), not the cache, so what is held is what would go up.
    // A file that will not read now is left to `sendable`, which makes it that element's failure as before.
    for (const c of creates) {
      const cur = await folder.updateElementWith(c.local.id, () => null).catch(() => null);
      if (cur) now.push(cur);
    }
    for (const cur of now) {
      const fault = kindFaultOf(cur.type, cur);
      if (!fault) continue;
      failures.push(kindFailure(cur.id, cur.type, 'create', fault));
      kindHeld.add(cur.id);
    }
    if (kindHeld.size > 0) {
      for (const e of splitByRefusedLinks(now.filter(e => !kindHeld.has(e.id)), kindHeld).blocked) {
        failures.push({ element_id: e.id, type: e.type, operation: 'create', message: KIND_WAITS_MESSAGE });
        kindHeld.add(e.id);
      }
    }
    for (let i = 0; i < kindHeld.size; i++) tick();
  }
  const toCreate = creates.filter(c => !kindHeld.has(c.local.id));
  if (toCreate.length > 0) {
    const ids = toCreate.map(c => c.local.id);
    await folder.updateSyncState(st => ({ route2_created: [...new Set([...(st.route2_created ?? []), ...ids])] }));
  }
  if (typeof adapter.bulkCreate === 'function' && toCreate.length >= 2) {
    await processBulkCreates(toCreate);
  } else {
    for (const c of toCreate) await createOne(c);
  }
  // An id keel answered 409 for (another place sent it first, or another world holds it) was never this
  // route's upload: a rerun must not take it as its own and write over it. Nor is a slot keel answered 200
  // (it replaced what it held, never counted as created).
  const createdIds = new Set(toCreate.map(c => c.local.id));
  const raced = new Set(failures.filter(f => f.operation === 'create' && createdIds.has(f.element_id) && (f.code === 'id_conflict' || f.status === 409 || f.status === 200)).map(f => f.element_id));
  if (raced.size > 0) {
    await folder.updateSyncState(st => ({ route2_created: (st.route2_created ?? []).filter(id => !raced.has(id)) }));
  }

  // 4c. Matched elements.
  for (const m of matched) {
    try {
      if (unreadable.has(m.id)) {
        failures.push({ element_id: m.id, type: m.type, operation: 'update', message: 'its file could not be read, so it was not uploaded' });
        continue;
      }
      // An element this route itself uploaded on an earlier, unfinished run is
      // not a duplicate: its local copy wins whatever the policy.
      if (policy === 'b' || ownUploads.has(m.id)) {
        // A link to a new element held for its kind would have keel refuse the whole update: it waits.
        if (kindHeld.size > 0 && splitByRefusedLinks([(await folder.updateElementWith(m.id, () => null)) ?? m.local], kindHeld).blocked.length > 0) {
          failures.push({ element_id: m.id, type: m.type, operation: 'update', message: KIND_WAITS_MESSAGE });
          continue;
        }
        const s = await sendable(m.id);
        if (!s) continue;
        let sent: Awaited<ReturnType<typeof patchOver>> = { moved: m.server };
        try {
          // Over the record the plan read, then over each one a refusal brings: this copy goes up, never
          // over a change unseen by this step. One that is gone answers as it always did.
          for (let sends = 0; sends < SENDS_PER_ROUND && 'moved' in sent; sends++) {
            sent = await patchOver(adapter, m.type, m.id, s.body, sent.moved);
          }
        } catch (err) {
          if (!isOwProposed(err)) throw err;
          // A seat on a reviewed world (conv. 163): keel took the
          // copy as a proposal and its own is unchanged. The element takes keel's
          // stamp and stays an unsent edit, recorded so no round proposes it again.
          await folder.stampServerUpdatedAt(m.id, m.type, m.server.updated_at, null, stampWordOf(m.server));
          const stamped = await folder.getElement(m.id);
          if (stamped) {
            const entry = { element_id: m.id, type: m.type, proposal_id: err.proposal.id, local_updated_at: stamped.local_updated_at, at: new Date().toISOString() };
            await folder.updateSyncState(st => ({ proposed: withProposed(st.proposed, entry) }));
          }
          counts.proposed++;
          continue;
        }
        if ('moved' in sent) {
          // It changed there before each send. The copy stays an unsent edit on the record the plan read,
          // so the world's first round finds that both changed.
          await folder.stampServerUpdatedAt(m.id, m.type, m.server.updated_at, null, stampWordOf(m.server));
          continue;
        }
        const response = sent.landed;
        // The server's full post-PATCH record lands locally (PATCH is partial:
        // fields the local copy lacks stay on the server; the store keeps the
        // file's atlas-only fields). Guarded like every push stamp (conv. 96):
        // if the file changed during the request, nothing lands and
        // the element stays dirty, so the next round sends the newer text.
        const { updated_at: _ts, ...fullBody } = response;
        const landed = await folder.applyServerRecordIfUnchanged(m.type, fullBody, response.updated_at, s.sent);
        // The edit that beat the response keeps its text; the baseline still
        // moves to the server's time, lifted past it (sync-stamp), so the
        // element reads dirty and the next round PATCHes the newer text.
        if (!landed) await folder.stampServerUpdatedAt(m.id, m.type, response.updated_at, s.sent, stampWordOf(response), { story: heldStory(s.body, response) });
        counts.updates++;
      } else {
        // Policy c: the server's record wins, and the local rich text goes
        // with the local prose it mirrored; atlas's bindings stay.
        const { updated_at, ...serverBody } = m.server;
        const dropLocal = ['atlas_richtext_json'];
        let body: Record<string, unknown> = serverBody;
        // A page's blocks are its text (`story` is compiled from them on
        // every save), so they go too, or the next save would put the local
        // page back over the server's (Titus's ruling 2026-10-04).
        // Blocks are rebuilt only when the server's copy is a page: a local
        // page the server holds as a scene becomes that scene, with no page
        // fields left on it.
        if (m.type === 'narrative' && (isPageNarrative(m.local) || isPageNarrative(serverBody as unknown as Element))) {
          dropLocal.push('atlas_page_blocks', 'atlas_page_refs');
          if (isPageNarrative(serverBody as unknown as Element)) {
            body = { ...serverBody, ...pageBlocksFromStory(serverBody.story) };
          }
        }
        await folder.applyServerRecord(m.type, body, updated_at, { dropLocal });
        counts.skipped++;
      }
    } catch (err) {
      failures.push({ element_id: m.id, type: m.type, operation: 'update', message: errText(err), ...kindFaultFrom(err) });
    } finally {
      tick();
    }
  }

  // `route2_created` stays until the caller's link succeeds
  // (`make-online-run.ts`): a link step that throws leaves a rerun to come.
  return {
    ...counts, failures, ambiguous: plan.ambiguous, childClashes: plan.childClashes,
    rekeyed, unrewritten, idClashes: plan.idClashes, hiddenOnline: plan.hiddenOnline,
  };
}

/** keel's status and code on a failure record, so the words for a refusal (`classifyFailure`) reach Make online too. */
function serverOf(err: unknown): { status?: number; code?: string; host_blocked?: boolean } {
  // The web host's refusal carries no keel code, and its record none (its kind, `host_refused`).
  if (isHostRefusal(err)) return { status: 403, ...(isHostBlocked(err) ? { host_blocked: true } : {}) };
  const e = err as { status?: unknown; code?: unknown } | null;
  return e && typeof e.status === 'number' && typeof e.code === 'string' ? { status: e.status, code: e.code } : {};
}

/**
 * The field and the limit keel named on one element's refusal. Only where the error is that element's: an
 * atomic batch's one refusal would name its key on every element of the batch.
 */
function namedOf(err: unknown): { param?: string; limit?: string } {
  if (isHostRefusal(err)) return {};
  const e = err as { param?: unknown; limit?: unknown } | null;
  return {
    ...(e && typeof e.param === 'string' ? { param: e.param } : {}),
    ...(e && typeof e.limit === 'string' ? { limit: e.limit } : {}),
  };
}

function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err); // raw-error-ok: failure records only (Route 2's result), never shown
}

// ---------------------------------------------------------------------------
// Client builder. buildV2Adapter — the thin v2 fetch adapter carrying all
// element CRUD, /bulk, /changes, AND credential validation via GET /world
// (the v1 SDK buildOwClient lane retired 2026-07-12 when keel shipped the
// /world endpoint; the SDK survives only for FIELD_SCHEMA statics).
// ---------------------------------------------------------------------------

export function buildV2Adapter(apiKey: string, apiPin: string, baseUrl?: string, opts: { readTimeoutMs?: number } = {}): OwV2ClientAdapter {
  // Test seam compat: `setMakeOnlineBaseUrl` stores a v1-worldapi-shaped base;
  // derive the /api/v2 sibling from its origin so MSW/staging overrides steer
  // both dialects together.
  const overriddenV2 = overriddenBase
    ? overriddenBase.replace(/\/api\/(worldapi|worldsync|v2)$/, '') + '/api/v2'
    : null;
  return new OwV2ClientAdapter({
    apiKey,
    apiPin,
    baseUrl: baseUrl ?? overriddenV2 ?? devV2Base() ?? undefined,
    readTimeoutMs: opts.readTimeoutMs,
  });
}
