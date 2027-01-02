/**
 * OwV2ClientAdapter — thin fetch client for the keel v2 API, implementing the
 * SyncEngine's OwApiClient interface. Replaces the SDK-wrapping OwClientAdapter
 * (v1 dialect) for all element CRUD; the SDK client survives only for
 * `worlds.get()` credential validation (no v2 equivalent yet) and for
 * FIELD_SCHEMA statics.
 *
 * The v2 wire dialect (FROZEN 2026-07-12; hand-probed, the verified
 * contract kept in a private note, not in this repository):
 *
 *   - Paths: /api/v2/{type} and /api/v2/{type}/{id} — no trailing slash.
 *   - Auth: API-Key on every call; API-Pin by keel's rule (`sendsPin`).
 *   - Relations: BARE schema names both directions ({location: "<id>"},
 *     {friends: ["<id>"]}). No `_id`/`_ids` suffixing, no nested objects.
 *   - Spatial exception is DISK-side, not wire-side: atlas stores pin/marker
 *     with `map_id`/`zone_id` on disk while the schema (and the v2 wire) use
 *     bare `map`/`zone`. The rename table is derived from FIELD_SCHEMA via
 *     `relationFieldsFor` (diskField vs schemaField), never hardcoded.
 *   - Lists: `{data, has_more, next_cursor}` envelope, page size 100, walked
 *     by `?cursor=`.
 *   - Errors: `{error: {type, code, message, param}}` envelope. Surfaced as
 *     typed `OwV2Error`s whose `.message` keeps the legacy "API Error NNN:"
 *     prefix so status-based fallback parsing keeps working.
 *   - Extension passthrough: `atlas_*` / `x_*` / `shadow_*` fields round-trip.
 *     Only ATLAS_LOCAL_ONLY_FIELDS are stripped from write bodies; wire
 *     extensions (zone visual prefs, user custom fields) ride along.
 *   - /bulk: `{atomic?, create_only: true, items: [{type, element}]}` (+ Idempotency-Key header),
 *     create_only on every batch: an item whose id keel holds is that slot's 409, never a replace,
 *     fixpoint FK resolution including cycles. Response is HTTP 200 always,
 *     `{errors, items: [{status, id, error?}]}` — no per-item updated_at yet
 *     (backfill until keel ships the echo).
 *   - /changes: `{cursor, changes, has_more}`, continuation via `?since=` —
 *     NOT `?cursor=`; unknown params are silently ignored, so walkers must
 *     verify the cursor advances (probed 2026-07-12, the silent-replay trap).
 */

import { ATLAS_LOCAL_ONLY_FIELDS, LEFT_OUT_SEAL, SERVER_AUTHOR_FIELDS, SERVER_DERIVED_FIELDS, SERVER_MARK_FIELDS } from '../core/constants';
import { relationFieldsFor } from '../editor/field-schema';
import type { ElementType } from '../core/types';
import type { OwApiClient, BulkItem, BulkResult, ChangesPage, WorldMetaWire } from './sync-engine';
import { META_SYNC_FIELDS, META_WIRE_RENAME, canonicalMetaValue, isWorldExtensionKey } from './world-meta-sync';
import { isKnownOf, refuseKnownOfBody, stubShape } from './known-of';
import { OwProposed, proposalOf, type ProposalRow } from './proposals';
import { PROPOSED_MARK } from '../core/review-mark';

/** The review profile's checked mark (who checked an element, when, against what): a keeper's, never Atlas's. */
const CHECKED_MARK = 'x_review_checked';
import { isHiddenMark } from '../core/hidden-mark';
import { isOwnPicture } from '../core/own-picture';
import { publicPageUrl } from '../core/public-page';
import { isHostBlockedPage } from './host-blocked-page';
import { withChangeSeq } from './change-seq';
import { readsOnlyByShape } from '../core/key-scope';

type ServerRecord = { id: string; updated_at: string } & Record<string, unknown>;

export const DEFAULT_V2_BASE = 'https://www.onlyworlds.com/api/v2';

/** keel's cap on `ids=` (`IDS_MAX`, elements/api.py), and the page asked for beside it. */
export const LIST_BY_IDS_MAX = 200;

/**
 * keel's PIN rule (2026-10-22; SDK 4.59.0's own): the secret (a
 * PIN, or a seat's `ow_s_`) goes on every write, on `GET /me`, and on every
 * call of a legacy ten-digit key. A prefixed key's other reads go bare: each
 * PIN sent is a verify on keel, and a read never needs one. So a wrong PIN
 * shows on `/me` and on writes, never on a read (the link doors ask `/me`).
 * Never beside a key that can only read (`readsOnlyByShape`): a PIN proves a
 * writer, keel does not read one beside a read key, and while it still does,
 * a wrong one counts against the account the PIN belongs to.
 */
export function sendsPin(method: string, path: string, apiKey: string): boolean {
  if (readsOnlyByShape(apiKey)) return false;
  return method !== 'GET' || path === '/me' || /^\d{10}$/.test(apiKey);
}

/** What `GET /me` said this key can do. */
export type KeyScope = 'read' | 'write';

/** A door's read of a key (`keyScope`): what it can do, and whether its PIN was proved beside it. */
export interface KeyScopeRead {
  scope: KeyScope;
  /** True when keel accepted the PIN (or a seat's secret) beside a key that writes. */
  pinProved: boolean;
}

/** Atlas's name on every write (keel's `X-OW-Client`: lower case, digits, hyphens, 1 to 32). */
export const ATLAS_CLIENT_NAME = 'atlas';

/** keel's media ticket (keel `media/api.py`): spend it once at `upload_url` before `exp`. */
export interface MediaTicket {
  ticket: string;
  upload_url: string;
  /** The object key must start with this (`u/<world>/`); the edge names it when no key is sent. */
  prefix: string;
  /** 15 MiB, or what the account has left. */
  max_bytes: number;
  exp: number;
}

/** keel's removal ticket: one use, ten minutes, for the edge's `/v1/remove`. */
export interface MediaRemovalTicket {
  ticket: string;
  exp: string;
  /** The object key the ticket removes (`u/<world>/<name>`). */
  key: string;
  /** How many of the world's elements, that this key can see, still show the picture. */
  referenced: number;
}

/**
 * Typed error for every non-2xx v2 response. Fields mirror the server's error
 * envelope. `message` is prefixed "API Error <status>:" so legacy substring
 * parsers (isNotFoundError, isAuthError fallback arms) keep matching.
 */
export class OwV2Error extends Error {
  readonly status: number;
  readonly code: string;
  readonly errorType: string;
  readonly param: string | null;
  /** An `invalid_link`'s refused link, when keel names it beside `param`: the linked type (lower case) and id; null when absent. */
  readonly targetType: string | null;
  readonly targetId: string | null;
  /** Parsed `Retry-After` (seconds or an HTTP date), in ms; null when absent. */
  readonly retryAfterMs: number | null;
  /** Why keel answered so, when it says (the 409 resync_required's `role` or `view`); null when absent. */
  readonly reason: string | null;
  /** Which of keel's limits a 422 `invalid_request` passed (`element_bytes`, `element_link_ids`, `extensions_bytes`; an open string), null when absent. */
  readonly limit: string | null;
  /**
   * True when the body was keel's error envelope. keel answers every error in
   * it; a body without one (the web host's HTML page) was never keel's.
   */
  readonly enveloped: boolean;
  /** True when the request carried a body: only a write with text in it can be refused for that text. */
  readonly sentBody: boolean;
  /** True when the body was the web host's page titled "Blocked" (`isHostBlockedPage`, read by the adapter on the whole body, never the 300 characters kept here). */
  readonly hostBlocked: boolean;
  /** True when the body parsed as JSON: keel's or a proxy's JSON, never the web host's page, with or without an envelope. */
  readonly jsonBody: boolean;
  /**
   * keel's 412 (`precondition_failed`, its `If-Match` answer): the live element beside the envelope, nothing
   * written. Raw from the wire here; `updateElement` replaces it with the adapted record.
   */
  current: Record<string, unknown> | null = null;

  constructor(status: number, envelope: { type?: string; code?: string; message?: string; param?: string | null; reason?: unknown; limit?: unknown; target_type?: unknown; target_id?: unknown } | null, rawBody: string, retryAfter: string | null = null, opts: { sentBody?: boolean; hostBlocked?: boolean; jsonBody?: boolean } = {}) {
    const serverMsg = envelope?.message ?? (rawBody || 'request failed');
    super(`API Error ${status}: ${serverMsg}`);
    this.name = 'OwV2Error';
    this.status = status;
    this.code = envelope?.code ?? 'unknown';
    this.errorType = envelope?.type ?? 'unknown';
    this.param = envelope?.param ?? null;
    this.targetType = typeof envelope?.target_type === 'string' ? envelope.target_type : null;
    this.targetId = typeof envelope?.target_id === 'string' ? envelope.target_id : null;
    this.retryAfterMs = parseRetryAfter(retryAfter);
    this.reason = typeof envelope?.reason === 'string' ? envelope.reason : null;
    this.limit = typeof envelope?.limit === 'string' ? envelope.limit : null;
    this.enveloped = envelope !== null;
    this.sentBody = opts.sentBody === true;
    this.hostBlocked = opts.hostBlocked === true;
    this.jsonBody = opts.jsonBody === true;
  }
}

function parseRetryAfter(value: string | null): number | null {
  if (!value) return null;
  const secs = Number(value);
  if (Number.isFinite(secs) && secs >= 0) return secs * 1000;
  const at = Date.parse(value);
  return Number.isFinite(at) ? Math.max(0, at - Date.now()) : null;
}

/** Duck-typed check usable on errors that crossed a module boundary. */
export function isOwV2Error(err: unknown): err is OwV2Error {
  return err instanceof Error
    && typeof (err as OwV2Error).status === 'number'
    && typeof (err as OwV2Error).code === 'string';
}

/**
 * Fields the server manages; rejected in write bodies (422 "read-only").
 * `id` is nuanced: kept on CREATE/PUT (client id preserved), stripped on PATCH.
 * `change_seq` is keel's per-element commit counter (v2 tail) — it rides read
 * responses, so any disk file written from a server record before the
 * adaptV2Record drop below may still carry it; stripping here keeps those
 * legacy files pushable.
 * `SERVER_AUTHOR_FIELDS` (`created_by`, `changed_by`, `changed_via`, `changed_client`) say who
 * wrote the element. Read-only: kept on disk as received, never sent (keel
 * ignores them on writes; atlas does not rely on that). `SERVER_MARK_FIELDS`
 * (keel's `hidden`) the same on an update; a create sends it (§4.8, below).
 */
const SERVER_MANAGED_FIELDS = new Set<string>(['type', 'world', 'created_at', 'updated_at', 'change_seq', ...SERVER_AUTHOR_FIELDS, ...SERVER_MARK_FIELDS, ...SERVER_DERIVED_FIELDS]);

/** Sync metadata + local-only extensions — never on the wire. */
const STRIP_FIELDS = new Set<string>([
  'local_updated_at',
  'server_updated_at',
  ...ATLAS_LOCAL_ONLY_FIELDS,
]);

/**
 * Per-type disk→schema rename map for relation fields whose atlas disk name
 * differs from the schema name (pin/marker `map_id`→`map`, `zone_id`→`zone`;
 * pin's `element_id` IS the schema name so it never appears here). Derived
 * from FIELD_SCHEMA so schema evolution flows through automatically.
 */
const diskToSchemaCache = new Map<ElementType, Map<string, string>>();
function diskToSchema(type: ElementType): Map<string, string> {
  let m = diskToSchemaCache.get(type);
  if (!m) {
    m = new Map();
    for (const rf of relationFieldsFor(type)) {
      if (rf.diskField !== rf.schemaField) m.set(rf.diskField, rf.schemaField);
    }
    diskToSchemaCache.set(type, m);
  }
  return m;
}
const schemaToDiskCache = new Map<ElementType, Map<string, string>>();
function schemaToDisk(type: ElementType): Map<string, string> {
  let m = schemaToDiskCache.get(type);
  if (!m) {
    m = new Map();
    for (const [disk, schema] of diskToSchema(type)) m.set(schema, disk);
    schemaToDiskCache.set(type, m);
  }
  return m;
}

/**
 * Disk shape → v2 wire shape. A strip pass + the spatial rename:
 *   - drop server-managed fields, sync metadata, local-only extensions,
 *     undefined values (JSON.stringify would drop them anyway — dropping here
 *     keeps fakes honest about it);
 *   - `id` dropped for PATCH bodies (path parameter);
 *   - rename disk-suffixed spatial relations to their bare schema names.
 * Wire extensions (atlas_shape etc.) and user custom fields (the x_, shadow_,
 * and non-local atlas_ namespaces) pass through — v2 round-trips them.
 */
export function toV2WireShape(
  body: Record<string, unknown>,
  type: ElementType,
  op: 'create' | 'update'
): Record<string, unknown> {
  // keel's stub never goes out: refused here, never stripped (conv. 155, I4; 2026-10-20).
  refuseKnownOfBody(body);
  const rename = diskToSchema(type);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(body)) {
    if (v === undefined) continue;
    if (k === 'id') {
      if (op === 'update') continue;
      out.id = v;
      continue;
    }
    if (SERVER_MANAGED_FIELDS.has(k)) continue;
    if (STRIP_FIELDS.has(k)) continue;
    // The review mark is keel's to settle (conv. 168): an update never carries it,
    // so a copy holding a mark keel has since cleared cannot put it back. A create still does, so a
    // folder's marks survive Make online.
    // The checked mark the same way: a keeper writes it, so an older copy pushed back over a newer check
    // would rewrite who checked it (and keel refuses that from a writer below co-builder).
    if (op === 'update' && (k === PROPOSED_MARK || k === CHECKED_MARK)) continue;
    // keel's seal goes back with a write of the values it came with (folder spec §5 v0.3.29): an
    // update. A create's values came from no read of this row, so it carries none.
    if (op === 'create' && k === LEFT_OUT_SEAL) continue;
    // A picture of this folder says nothing online: left out, on a create and on an update (`core/own-picture.ts`).
    if (k === 'image_url' && isOwnPicture(v)) continue;
    out[rename.get(k) ?? k] = v;
  }
  // The hidden mark goes up on the create only (folder spec §4.8; keel takes it there and ignores
  // it on an update), as the boolean keel takes, so a push never publishes what the folder hides.
  if (op === 'create' && isHiddenMark(body)) out.hidden = true;
  return out;
}

/**
 * v2 wire shape → disk shape. The server echoes bare schema names and every
 * extension field verbatim; disk wants pin/marker relations re-suffixed and
 * the `type` stamped.
 *
 * ⚑ CORRECTED 2026-07-28: this comment used to say "per-type endpoints omit
 * `type`". They do not — probed live against a demo world, every list body
 * carries its own `type`. The stamp below is therefore a harmless overwrite
 * with an identical value, not a fill. Left in place because it is the
 * cheapest guarantee that disk bodies always carry a type, and because the
 * value is trivially known here; but do not cite it as evidence that the wire
 * omits the field. (It misled a folder-writer design elsewhere before it
 * was caught.)
 */
export function adaptV2Record(raw: unknown, type: ElementType): ServerRecord {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`adaptV2Record: expected object response, got ${Array.isArray(raw) ? 'array' : typeof raw}`);
  }
  const src = raw as Record<string, unknown>;
  const rename = schemaToDisk(type);
  const out: Record<string, unknown> = { type };
  for (const [k, v] of Object.entries(src)) {
    if (k === 'type') continue; // we stamp our own
    // Server bookkeeping counter — never lands on disk (a stale copy in an
    // element file would ride the next PATCH and 422 "change_seq is read-only";
    // the /changes cursor machinery reads the op envelope, never the element).
    // It rides beside the record instead, for `If-Match` (conv. 192, `change-seq.ts`).
    if (k === 'change_seq') continue;
    out[rename.get(k) ?? k] = v;
  }
  if (typeof out.id !== 'string') throw new Error('adaptV2Record: response missing string id');
  if (typeof out.updated_at !== 'string') throw new Error('adaptV2Record: response missing string updated_at');
  // keel's stub becomes a record in its own shape here, before any compare (conv. 155, I1).
  if (isKnownOf(out)) return stubShape(out) as ServerRecord;
  return withChangeSeq(out, src.change_seq) as ServerRecord;
}

export interface OwV2ClientOptions {
  apiKey: string;
  apiPin: string;
  /** Override the /api/v2 base (dev/staging). Default: production. */
  baseUrl?: string;
  /**
   * Give up on a read (GET) that has not finished after this long. A
   * stalled connection never fails on its own, so a flow with nothing else
   * to end it (the demo copy) waits forever in silence. The give-up reads as
   * a network failure ("could not be reached"). Writes never time out here:
   * a write the server may already have taken is not safe to abandon.
   */
  readTimeoutMs?: number;
}

export class OwV2ClientAdapter implements OwApiClient {
  private readonly base: string;
  private readonly apiKey: string;
  private readonly apiPin: string;
  private readonly readTimeoutMs: number | null;
  /** True once `GET /me` said this key reads only: no PIN goes beside it after that. */
  private readScope = false;

  /**
   * Types whose most recent listElements() walk may be INCOMPLETE (safety cap
   * hit, or a truthy has_more with a dead/non-advancing cursor). The engine
   * consumes this to suppress server-delete detection for those types — an
   * incomplete `seenLocalIds` would falsely flag unfetched elements as
   * "vanished from server" (a destructive prompt). The guard STAYS
   * under v2; only its trigger changed from offset pagination to cursor-walk
   * incompleteness.
   */
  private incompleteListTypes = new Set<ElementType>();

  constructor(opts: OwV2ClientOptions) {
    this.base = (opts.baseUrl ?? DEFAULT_V2_BASE).replace(/\/$/, '');
    this.apiKey = opts.apiKey.trim();
    this.apiPin = opts.apiPin.trim();
    this.readTimeoutMs = opts.readTimeoutMs ?? null;
  }

  /** Engine-facing: types whose latest list walk may be incomplete. */
  getIncompleteListTypes(): ReadonlySet<ElementType> {
    return this.incompleteListTypes;
  }

  private async request(
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    path: string,
    body?: unknown,
    extraHeaders?: Record<string, string>,
    opts: { bare?: boolean } = {}
  ): Promise<unknown> {
    const headers: Record<string, string> = {
      'API-Key': this.apiKey,
      // Omit the PIN header entirely when there is no PIN (view-only worlds
      // run on a READ key): an empty-string header is a malformed
      // credential, not an absent one. With one, only where keel reads it,
      // and never beside a key that reads only (by its shape, or by `/me`).
      ...(this.apiPin && !opts.bare && !this.readScope && sendsPin(method, path, this.apiKey) ? { 'API-Pin': this.apiPin } : {}),
      ...extraHeaders,
    };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    // keel (PR 171, live 2026-10-22): a write names the app that made it,
    // so keel's changed_client and its Recent changes page say "through atlas".
    // keel reads it on writes only, and its CORS allow list carries it;
    // a GET keeps the headers its preflight always asked for.
    if (method !== 'GET') headers['X-OW-Client'] = ATLAS_CLIENT_NAME;
    const timeoutMs = method === 'GET' ? this.readTimeoutMs : null;
    const controller = timeoutMs ? new AbortController() : null;
    let timedOut = false;
    const timer = controller ? setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs!) : null;
    let response: Response;
    let text: string;
    try {
      response = await fetch(`${this.base}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        ...(controller ? { signal: controller.signal } : {}),
      });
      // The body is read inside the timer too: a connection can stall mid-body.
      text = response.status === 204 ? '' : await response.text();
    } catch (err) {
      // Our own give-up is a network failure, not a cancel: an AbortError
      // would be read as the user cancelling, and nothing would be said.
      if (timedOut) throw new TypeError(`fetch timed out after ${timeoutMs} ms (${method} ${path})`);
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
    if (response.status === 204) return undefined;
    // keel (conv. 163, P1): a seat's write on a reviewed world answers
    // 202 with a proposal, and the element did not change. Never returned as a
    // body, so no caller can stamp a proposal as the element.
    if (response.status === 202) {
      let parsed: unknown = null;
      try { parsed = JSON.parse(text); } catch { /* not JSON: falls through to the plain body read */ }
      const proposal = proposalOf(parsed);
      if (proposal) throw new OwProposed(proposal);
    }
    if (!response.ok) {
      type Envelope = { type?: string; code?: string; message?: string; param?: string | null; reason?: unknown; limit?: unknown; target_type?: unknown; target_id?: unknown };
      let envelope: Envelope | null = null;
      let jsonBody = false;
      let current: Record<string, unknown> | null = null;
      try {
        const parsed = JSON.parse(text) as { error?: Envelope; reason?: unknown; current?: unknown };
        jsonBody = true;
        if (parsed?.current && typeof parsed.current === 'object' && !Array.isArray(parsed.current)) current = parsed.current as Record<string, unknown>;
        const inner: Envelope | null = parsed?.error ?? null;
        // keel's 409 resync_required says why (role or view, 2026-10-20):
        // read inside the envelope or beside it, whichever keel sends.
        envelope = inner && inner.reason === undefined && typeof parsed.reason === 'string' ? { ...inner, reason: parsed.reason } : inner;
      } catch { /* non-JSON error body — envelope stays null */ }
      const error = new OwV2Error(response.status, envelope, text.slice(0, 300), response.headers.get('Retry-After'), { sentBody: body !== undefined, hostBlocked: isHostBlockedPage(response.status, text), jsonBody });
      error.current = current;
      throw error;
    }
    if (!text) return undefined;
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(`v2 response was not JSON (${method} ${path}): ${text.slice(0, 120)}`);
    }
  }

  /**
   * POST /media/ticket (Atlas #154): a one-use, short-lived ticket
   * to put one image on the media edge for this world. Write scope: a read
   * key gets 403. The bytes never pass through keel (`sync/media-upload.ts`).
   */
  async createMediaTicket(): Promise<MediaTicket> {
    const r = await this.request('POST', '/media/ticket') as Partial<MediaTicket> | undefined;
    if (!r || typeof r.ticket !== 'string' || typeof r.upload_url !== 'string' || typeof r.max_bytes !== 'number') {
      throw new Error('media ticket: the reply was missing the ticket, upload_url or max_bytes');
    }
    return r as MediaTicket;
  }

  /** POST /media/remove-ticket: a ticket to remove one picture uploaded into this world (write key + PIN). */
  async createMediaRemovalTicket(key: string): Promise<MediaRemovalTicket> {
    const r = await this.request('POST', '/media/remove-ticket', { key }) as Partial<MediaRemovalTicket> | undefined;
    if (!r || typeof r.ticket !== 'string' || typeof r.key !== 'string' || typeof r.referenced !== 'number') {
      throw new Error('media removal ticket: the reply was missing the ticket, key or referenced');
    }
    return r as MediaRemovalTicket;
  }

  /**
   * GET /me — who this key is: its role (owner, co_builder, contributor,
   * guest) is what a resync and a guest's 404 are read against (conv. 151).
   * A read key's call too. Its `scope` says what the key can do; once it says
   * read, no PIN goes beside this key again. `bare` asks without the PIN.
   */
  async me(opts: { bare?: boolean } = {}): Promise<{ role: string; membership?: string | null; changesPlayed?: string | null; scope?: KeyScope }> {
    const response = await this.request('GET', '/me', undefined, undefined, opts) as { role?: unknown; membership?: unknown; scope?: unknown; character?: unknown; may_change_character?: unknown } | undefined;
    if (!response || typeof response.role !== 'string') throw new Error('v2 /me response missing role');
    const m = response.membership;
    const s = response.scope;
    if (s === 'read') this.readScope = true;
    // The owner's right to change the Character this key plays though another made it (keel D387): its id
    // when true, null when false; absent where keel serves no such key (the owner's keys, an older keel).
    const may = response.may_change_character;
    const played = response.character;
    return {
      role: response.role,
      ...(typeof m === 'string' || m === null ? { membership: m } : {}),
      ...(typeof may === 'boolean' ? { changesPlayed: may && typeof played === 'string' && played ? played : null } : {}),
      ...(s === 'read' || s === 'write' ? { scope: s } : {}),
    };
  }

  /**
   * A door's read of the key: what it can do, from `GET /me`'s scope, and
   * its PIN proved only beside a key that writes. A key keel names as reading
   * only (`ow_r_`, a demo-range classic key) is read, with nothing sent or
   * proved. A key of no shape keel names, or one with no PIN to prove, asks
   * `/me` bare first. A write key with a PIN asks `/me` with it: keel checks
   * it there and refuses a wrong one (401, param `API-Pin`); a ten-digit key
   * sends it on every call, `/me` included.
   */
  async keyScope(): Promise<KeyScopeRead> {
    if (readsOnlyByShape(this.apiKey)) {
      this.readScope = true;
      return { scope: 'read', pinProved: false };
    }
    const named = this.apiKey.startsWith('ow_w_') || /^\d{10}$/.test(this.apiKey);
    if (!named || !this.apiPin) {
      const bare = await this.me({ bare: true });
      if (bare.scope === 'read' || !this.apiPin) return { scope: bare.scope ?? 'write', pinProved: false };
    }
    const me = await this.me();
    return me.scope === 'read' ? { scope: 'read', pinProved: false } : { scope: 'write', pinProved: true };
  }

  /**
   * GET /world — the key's validation + world identity in one read call
   * (keel's v2 tail, live 2026-07-12; replaced the v1 SDK worlds.get lane).
   * A prefixed key reads it bare, so it never checks a PIN: a door that holds
   * one asks `me()` too (`keyScope`). A legacy ten-digit key sends it here.
   */
  /** The world's public page address, read live (`core/public-page.ts`); null when it is off. */
  async publicPage(): Promise<string | null> {
    return publicPageUrl(await this.request('GET', '/world') as Record<string, unknown>);
  }

  async getWorld(): Promise<{ id: string; name: string; created_at?: string; updated_at?: string }> {
    const response = await this.request('GET', '/world') as {
      id?: string; name?: string; created_at?: string; updated_at?: string;
    };
    if (!response || typeof response.id !== 'string') {
      throw new Error('v2 /world response missing id');
    }
    return {
      id: response.id,
      name: typeof response.name === 'string' ? response.name : '',
      created_at: response.created_at,
      updated_at: response.updated_at,
    };
  }

  /**
   * GET /world in DISK names — the world-meta sync read. Same request
   * as getWorld() but returns the full 13-field body with the one rename
   * applied (wire `time_range_current` → disk `time_current`) and every
   * synced field canonicalized ('' / [] / null) so the engine's diff never
   * sees representational noise.
   */
  async getWorldMeta(): Promise<WorldMetaWire> {
    const response = await this.request('GET', '/world') as Record<string, unknown>;
    if (!response || typeof response.id !== 'string') {
      throw new Error('v2 /world response missing id');
    }
    return adaptWorldMetaBody(response);
  }

  /**
   * PATCH /world — partial world-meta write. `fields` arrive in DISK
   * names already canonicalized by the kernel; this renames to wire names
   * (disk `time_current` → wire `time_range_current`) and WHITELISTS to the
   * synced set — keel aborts the whole PATCH on one unknown field, so a
   * stray key must never ride along. Cleared ints go as explicit null
   * (omission means "no change"). Returns the full refreshed body.
   */
  async patchWorldMeta(fields: Record<string, unknown>): Promise<WorldMetaWire> {
    const wireBody: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(fields)) {
      // A profile's key on the World goes as given, null removing it.
      if (isWorldExtensionKey(k)) { wireBody[k] = v ?? null; continue; }
      const kind = META_SYNC_FIELDS[k];
      if (!kind) continue; // whitelist
      if (kind === 'picture' && isOwnPicture(v)) continue; // never said online, not even as an empty value
      wireBody[META_WIRE_RENAME[k] ?? k] = canonicalMetaValue(kind, v);
    }
    const response = await this.request('PATCH', '/world', wireBody) as Record<string, unknown>;
    if (!response || typeof response.id !== 'string') {
      throw new Error('v2 PATCH /world response missing id');
    }
    return adaptWorldMetaBody(response);
  }

  async createElement(type: ElementType, body: Record<string, unknown>): Promise<ServerRecord> {
    const wireBody = toV2WireShape(body, type, 'create');
    try {
      const response = await this.request('POST', `/${type}`, wireBody);
      return adaptV2Record(response, type);
    } catch (err) {
      logWireError('POST', type, undefined, wireBody, err);
      throw err;
    }
  }

  /**
   * PATCH. `opts.ifMatch`: keel's `If-Match` with the counter of the copy the caller
   * read; a moved element answers 412 with the live one as `current` (adapted here) and nothing is
   * written. Every update sends it where the copy it read came with a counter (`patchOver`).
   */
  async updateElement(type: ElementType, id: string, body: Record<string, unknown>, opts?: { ifMatch?: number }): Promise<ServerRecord> {
    const wireBody = toV2WireShape(body, type, 'update');
    try {
      const headers = typeof opts?.ifMatch === 'number' ? { 'If-Match': `"${opts.ifMatch}"` } : undefined;
      const response = await this.request('PATCH', `/${type}/${id}`, wireBody, headers);
      return adaptV2Record(response, type);
    } catch (err) {
      if (err instanceof OwV2Error && err.status === 412 && err.current) {
        try { err.current = adaptV2Record(err.current, type); } catch { err.current = null; }
      }
      logWireError('PATCH', type, id, wireBody, err);
      throw err;
    }
  }

  async deleteElement(type: ElementType, id: string): Promise<void> {
    // v2 DELETE is idempotent: missing id → 204, same as success.
    await this.request('DELETE', `/${type}/${id}`);
  }

  /**
   * keel's hide (`PUT /{type}/{id}/hidden`): 204, no body, idempotent; the element's
   * body and `updated_at` do not move. The owner's keys and co-builders only, anyone else 403
   * (folder spec 4.8, 2026-10-24; conv. 173). Atlas never sends the unhide.
   */
  async hideElement(type: ElementType, id: string): Promise<void> {
    await this.request('PUT', `/${type}/${id}/hidden`);
  }

  /**
   * keel's queue, the caller's own rows in every state
   * (`GET /world/proposals?state=all`, newest first; conv. 163, P5). A seat
   * sees its own; the walk stops at `pages` pages, newest first, which holds
   * every row an open entry can name (keel keeps 50 open per world).
   */
  async listProposals(pages = 5): Promise<{ rows: ProposalRow[]; complete: boolean }> {
    const rows: ProposalRow[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < pages; i++) {
      const q = `state=all&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
      const page = await this.request('GET', `/world/proposals?${q}`) as { data?: ProposalRow[]; has_more?: boolean; next_cursor?: string | null } | undefined;
      rows.push(...(page?.data ?? []));
      if (!page?.has_more || !page.next_cursor) return { rows, complete: true };
      cursor = page.next_cursor;
    }
    // Cut short: a row not reached is not a row withdrawn.
    return { rows, complete: false };
  }

  /** The proposer takes back its own open row (`DELETE …/proposals/{pid}`, 204; conv. 163, P3). */
  async withdrawProposal(type: ElementType, id: string, proposalId: string): Promise<void> {
    await this.request('DELETE', `/${type}/${id}/proposals/${proposalId}`);
  }

  async getElement(type: ElementType, id: string): Promise<ServerRecord | null> {
    try {
      const response = await this.request('GET', `/${type}/${id}`);
      return adaptV2Record(response, type);
    } catch (err) {
      if (isOwV2Error(err) && err.status === 404) return null;
      throw err;
    }
  }

  /**
   * Which of these ids keel holds as this type (`GET /{type}?ids=`, keel's list filter: at most 200 ids a
   * call, its pages 100 long unless `limit` says more), with each body as served: how a `/bulk`'s 409
   * slots are read together (conv. 192, R5), never a check before a batch. Its own walk, never
   * `listElements`: that one resets the type's incomplete flag the server-delete inference reads.
   * `complete` false when a page was left unread. A record that would not read is skipped and its id named in
   * `unread` (that id only; the rest of the answer stands), or, with no id to name, the call is incomplete.
   */
  async listByIds(type: ElementType, ids: readonly string[]): Promise<{ records: ServerRecord[]; complete: boolean; unread: string[] }> {
    const records: ServerRecord[] = [];
    const unread: string[] = [];
    let complete = true;
    for (let i = 0; i < ids.length; i += LIST_BY_IDS_MAX) {
      const chunk = ids.slice(i, i + LIST_BY_IDS_MAX);
      let cursor: string | null = null;
      for (let page = 0; page < 20; page++) {
        const q = new URLSearchParams({ ids: chunk.join(','), limit: String(LIST_BY_IDS_MAX) });
        if (cursor) q.set('cursor', cursor);
        const env = await this.request('GET', `/${type}?${q.toString()}`) as { data?: unknown[]; has_more?: boolean; next_cursor?: string | null } | undefined;
        for (const r of env?.data ?? []) {
          try { records.push(adaptV2Record(r, type)); } catch {
            const id = (r as { id?: unknown } | null)?.id;
            if (typeof id === 'string' && id) unread.push(id); else complete = false;
          }
        }
        if (!env?.has_more) { cursor = null; break; }
        const next = env.next_cursor ?? null;
        if (!next || next === cursor) { complete = false; cursor = null; break; }
        cursor = next;
      }
      if (cursor) complete = false;
    }
    return { records, complete, unread };
  }

  async listElements(type: ElementType): Promise<ServerRecord[]> {
    this.incompleteListTypes.delete(type);

    // Cursor walk until has_more:false. Safety cap far above real worlds; a
    // capped or non-advancing walk marks the type incomplete instead of
    // throwing — partial data is fine for pull-creates/updates, only the
    // server-delete inference must be suppressed.
    const SAFETY_CAP_PAGES = 500; // 500 × 100 = 50k elements per type
    const all: unknown[] = [];
    let cursor: string | null = null;
    let complete = false;

    for (let page = 0; page < SAFETY_CAP_PAGES; page++) {
      // limit=500 asks for the wire's max page (2026-07-19); the
      // server honors what it allows (currently caps at 250)
      // and silently ignores unknown params, so this can only shrink the
      // round-trip count vs the default 100 — never break the walk.
      const qs = `?limit=500${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
      const response = await this.request('GET', `/${type}${qs}`) as {
        data?: unknown[];
        has_more?: boolean;
        next_cursor?: string | null;
      } | unknown[];

      if (Array.isArray(response)) {
        // Defensive: a bare-array response is a complete single page.
        all.push(...response);
        complete = true;
        break;
      }
      const env = response as { data?: unknown[]; has_more?: boolean; next_cursor?: string | null };
      all.push(...(env.data ?? []));
      if (!env.has_more) {
        complete = true;
        break;
      }
      const next = env.next_cursor ?? null;
      if (!next || next === cursor) {
        // has_more claims more but the cursor is dead or not advancing —
        // treat the walk as incomplete rather than looping forever (the
        // silent-param-replay class from the 2026-07-12 probes).
        console.warn(`[ow-v2] list walk on ${type}: has_more with no advancing cursor — marking incomplete`);
        break;
      }
      cursor = next;
    }

    if (!complete) {
      this.incompleteListTypes.add(type);
      console.warn(`[ow-v2] list walk on ${type} INCOMPLETE (${all.length} fetched) — server-delete detection suppressed for this type`);
    }

    // A malformed item (missing id/updated_at) must not abort the whole
    // type's list — skip it AND mark the type incomplete so server-delete
    // detection can't act on the partial view (same hardening the /changes
    // path got against the brick-the-walk class).
    const adapted: ServerRecord[] = [];
    for (const r of all) {
      try {
        adapted.push(adaptV2Record(r, type));
      } catch (err) {
        this.incompleteListTypes.add(type);
        console.warn(`[ow-v2] skipping malformed ${type} list item — type marked incomplete`, {
          message: err instanceof Error ? err.message : String(err), // raw-error-ok: inside a console.warn object
        });
      }
    }
    return adapted;
  }

  /**
   * POST /bulk — atomic multi-element create with server-side fixpoint FK
   * resolution (cycles included). Items are DISK-shape elements; wire
   * conversion happens here. Response items are positional with the input.
   *
   * HTTP status is 200 even when items fail — consult `errors` + per-item
   * `status`. Under `atomic: true` and `errors: true`, NOTHING persisted
   * (server rolled back; a per-item 201 means "would have succeeded").
   */
  async bulkCreate(
    items: BulkItem[],
    opts: { atomic?: boolean; idempotencyKey?: string; createOnly: true }
  ): Promise<BulkResult> {
    const wireItems = items.map(it => ({
      type: it.type,
      element: toV2WireShape(it.element, it.type, 'create'),
    }));
    const headers: Record<string, string> = {};
    if (opts.idempotencyKey) headers['Idempotency-Key'] = opts.idempotencyKey;
    // keel's create_only: an item whose id keel holds answers 409 `id_conflict` in its
    // slot and is never replaced, as the single POST answers it (conv. 192, R5).
    const response = await this.request('POST', '/bulk', {
      atomic: opts.atomic ?? true,
      create_only: opts.createOnly,
      items: wireItems,
    }, headers) as {
      errors?: boolean;
      items?: Array<{ status: number; id: string; updated_at?: string; created_at?: string; error?: { code?: string; message?: string; param?: string | null; limit?: unknown; target_type?: unknown; target_id?: unknown } }>;
    };
    return {
      errors: !!response?.errors,
      items: (response?.items ?? []).map(it => ({
        status: it.status,
        id: it.id,
        // keel D46 (2026-07-12): success slots echo server-authoritative
        // timestamps — the engine stamps baselines directly from these and
        // only read-back-backfills items lacking them.
        updatedAt: typeof it.updated_at === 'string' ? it.updated_at : undefined,
        error: it.error
          ? { code: it.error.code ?? 'unknown', message: it.error.message ?? '', param: it.error.param ?? null, ...(typeof it.error.limit === 'string' ? { limit: it.error.limit } : {}), ...(typeof it.error.target_type === 'string' && typeof it.error.target_id === 'string' ? { targetType: it.error.target_type, targetId: it.error.target_id } : {}) }
          : undefined,
      })),
    };
  }

  /**
   * GET /changes — one page of the per-world change feed. Continuation is
   * `?since=<cursor>` (NOT `?cursor=` — unknown params are silently ignored
   * and the feed replays from the epoch; callers walking multiple pages MUST
   * verify the returned cursor advances).
   *
   * upsert ops carry the full element (adapted to disk shape here); delete
   * ops carry `{type, id, deleted_at}` only.
   */
  // Page size 250 (was 500): keel's DB-side pagination sized the
  // launch runbook around clients walking at ≤ a few hundred — same total
  // wire cost for atlas, flatter server memory under concurrent pulls.
  async pullChanges(since: string | null, limit = 250): Promise<ChangesPage> {
    const params = new URLSearchParams({ limit: String(limit) });
    if (since) params.set('since', since);
    const response = await this.request('GET', `/changes?${params.toString()}`) as {
      cursor?: string;
      has_more?: boolean;
      head?: number;
      changes?: Array<{
        op: string;
        type: string;
        id: string;
        change_seq: number;
        updated_at?: string;
        deleted_at?: string;
        reason?: unknown;
        element?: Record<string, unknown>;
      }>;
    };
    const ops = (response?.changes ?? []).map(op => {
      if (op.op === 'upsert' && op.element) {
        // The embedded element carries its own updated_at (probed byte-equal
        // to the op-level stamp, 2026-07-12) — but synthesize from the op
        // level if a future server ever omits it. Without this, one such op
        // would throw in adaptV2Record and permanently brick the walk at
        // this cursor.
        const element = op.element.updated_at === undefined && op.updated_at
          ? { ...op.element, updated_at: op.updated_at }
          : op.element;
        return {
          op: 'upsert' as const,
          type: op.type as ElementType,
          id: op.id,
          changeSeq: op.change_seq,
          updatedAt: op.updated_at ?? '',
          element: adaptV2Record(element, op.type as ElementType),
        };
      }
      return {
        op: 'delete' as const,
        type: op.type as ElementType,
        id: op.id,
        changeSeq: op.change_seq,
        deletedAt: op.deleted_at ?? '',
        // keel's word on why the row exists (`deleted`, `hidden`; one-rule §3).
        ...(typeof op.reason === 'string' ? { reason: op.reason } : {}),
      };
    });
    return {
      cursor: response?.cursor ?? null,
      hasMore: !!response?.has_more,
      // World's current change_seq (keel's v2 tail) — the engine's rewind
      // detector: persisted last-applied seq > head means the server was
      // restored from backup; re-baseline with a cold walk.
      head: typeof response?.head === 'number' ? response.head : null,
      changes: ops,
    };
  }
}

/**
 * Wire /world body → WorldMetaWire in DISK names, canonicalized. Shared by
 * getWorldMeta + patchWorldMeta (keel echoes the full GET body after a PATCH),
 * and the public reader's world read (`sync/public-reader.ts`).
 */
export function adaptWorldMetaBody(src: Record<string, unknown>): WorldMetaWire {
  const text = (v: unknown): string => canonicalMetaValue('text', v) as string;
  const list = (v: unknown): Array<string | number> => canonicalMetaValue('list', v) as Array<string | number>;
  // Names are words; a stray number in them reads as its digits.
  const words = (v: unknown): string[] => list(v).map(String);
  const int = (v: unknown): number | null => canonicalMetaValue('int', v) as number | null;
  // A profile's keys and the world's first import, as served: the
  // keys by name, never null (keel removes a key sent as null), the origin
  // only as the object keel serves.
  const extras: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(src)) {
    if (isWorldExtensionKey(k) && v !== null && v !== undefined) extras[k] = v;
  }
  if (src.origin && typeof src.origin === 'object' && !Array.isArray(src.origin)) extras.origin = src.origin;
  return {
    ...extras,
    id: src.id as string,
    name: text(src.name),
    description: text(src.description),
    image_url: canonicalMetaValue('picture', src.image_url) as string,
    time_basic_unit: text(src.time_basic_unit),
    time_format_names: words(src.time_format_names),
    time_format_equivalents: list(src.time_format_equivalents),
    time_range_min: int(src.time_range_min),
    time_range_max: int(src.time_range_max),
    time_current: int(src.time_range_current), // the one rename, wire → disk
    length_unit: text(src.length_unit),
    mass_unit: text(src.mass_unit),
    distance_unit: text(src.distance_unit),
    public_read: typeof src.public_read === 'boolean' ? src.public_read : undefined,
    public_page_on: src.public_read === true && !!src.public_page && typeof src.public_page === 'object'
      && (src.public_page as Record<string, unknown>).on === true,
    created_at: typeof src.created_at === 'string' ? src.created_at : undefined,
    updated_at: typeof src.updated_at === 'string' ? src.updated_at : '',
  };
}

/**
 * Log a failed write with the wire body for 4xx diagnosis. Mirrors the v1
 * adapter's behavior; relation refs are surfaced inline (bare schema names
 * on v2, so extract structured-envelope param instead of suffix-scanning).
 */
function logWireError(
  method: 'POST' | 'PATCH',
  type: ElementType,
  id: string | undefined,
  body: Record<string, unknown>,
  err: unknown
): void {
  const path = id ? `/${type}/${id}` : `/${type}`;
  const msg = err instanceof Error ? err.message : String(err); // raw-error-ok: the console line below
  const param = isOwV2Error(err) && err.param ? ` param=${err.param}` : '';
  console.warn(`[atlas:sync] ${method} ${path} failed — ${msg}${param}`, { body });
}
