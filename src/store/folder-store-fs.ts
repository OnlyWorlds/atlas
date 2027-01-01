/**
 * FsFolderStore — the real FolderStore, backed by the File System Access API.
 *
 * The folder on disk IS the world. Every element is a file. Sync state, tombstones,
 * and the writer lock live under `.atlas/`. Layout matches DESIGN.md:
 *
 *   <root>/
 *     world.json
 *     .atlas/{sync-state.json, tombstones.json, lock}
 *     elements/<content-type>/<name-slug>--<id-tail>.json   (unnamed: <id>.json)
 *     spatial/<spatial-type>/<name-slug>--<id-tail>.json
 *     media/<element-id>/<folder>/<filename>
 *
 * Folder Format rule: the filename is PRESENTATION; the `id` inside the file
 * is identity. Any `*.json` in a type folder loads regardless of its name —
 * the index is built from file BODIES (see ensureIndexFor), and non-canonical
 * filenames converge via the lazy tidy pass.
 *
 * Same contract as MockFolderStore (see folder-store.ts). All writes stamp
 * `local_updated_at`. Deletes cascade per the documented rules.
 *
 * Writer lock (DESIGN_LAWS conv. 13): a single store "owns" the folder at a
 * time. Each open store holds a Web Lock of its own fresh name
 * (`atlas-writer:<uuid>`) and writes `.atlas/lock = { tab_id, browser_id,
 * web_lock, started_at, last_heartbeat }`, refreshing `last_heartbeat` every
 * LOCK_HEARTBEAT_MS while the file still names its own Web Lock. A peer
 * opening the same folder checks the lock: missing or older than
 * LOCK_STALE_MS → take it. A live lock of this browser asks the browser
 * whether the Web Lock it names is still held (the page that held it is gone
 * when it is granted). Otherwise `open()` throws `ELockHeld` and the caller
 * offers a consented take-over (`forceTakeLock`); there is no read-only
 * mode. A lock naming a Web Lock is never taken by a tab id match.
 * Without Web Locks, or where no browser id can be kept, the lock is
 * `{ tab_id, web_lock: null, started_at, last_heartbeat }` and is owned by
 * its `tab_id`; one with no `web_lock` key at all is the release before
 * Web Locks, and the update reload of that very tab takes it.
 * Every lock write runs on one chain (conv. 118).
 */

import { PlainError } from '../core/plain-error';
import { elementIdFault, foldName } from '@onlyworlds/sdk/folder';
import { refuseMisnamedFolder } from './fixed-names';
import {
  ATLAS_INTERNAL_DIR,
  ATLAS_LOCAL_ONLY_FIELDS,
  BROWSER_ID_STORAGE_KEY,
  ATLAS_WIRE_EXTENSION_FIELDS,
  CHARTS_FILE,
  REKEY_JOURNAL_FILE,
  STYLES_FILE,
  WORLD_PREFS_FILE,
  ELEMENTS_DIR,
  LOCK_CLAIM_WAIT_MS,
  LOCK_FILE,
  LOCK_HEARTBEAT_MS,
  LOCK_STALE_MS,
  MEDIA_DIR,
  SPATIAL_DIR,
  SPATIAL_TYPES,
  SYNC_STATE_FILE,
  TOMBSTONES_FILE,
  WORLD_META_FILE,
  FOLDER_FORMAT_VERSION,
} from '../core/constants';
import type { LayoutDir } from '../core/constants';
import { parseWorldStyles, type WorldStyles } from '../core/world-styles';
import { ALL_ELEMENT_TYPES } from '../core/types';
import { findDuplicatePin, DuplicatePinError } from '../core/pin-uniqueness';
import { codePointCompare } from './code-point-order';
import { FileIndex } from './file-index';
import { namesInNotes, removeUnusedFrom, unusedIn } from './unused-media';
import { peekFile } from './memory-dir';
import type {
  Element,
  ElementType,
  Marker,
  MediaItem,
  Pin,
  SyncState,
  Tombstone,
  WorldMap,
  WorldMeta,
  Zone,
} from '../core/types';
import type { FolderStore, ListElementsOptions, RekeyJournal, ApplyServerRecordOpts, DiskChange, RescanResult } from './folder-store';
import { FolderAwayError, journalIds, RekeyPendingError } from './folder-store';
import type { ChartConfig } from '../visualization/timeline/types';
import { newElementId, newId, nowIso } from './folder-store';
import { normalizeDiskLinks, denormalizeDiskLinks, type LinkSpelling } from './disk-link-names';
import { relationFieldsFor } from '../editor/field-schema';

/** One entry read off the world's own folder. Throws `FolderAwayError` when it is not there to answer. */
async function folderAnswers(root: FileSystemDirectoryHandle): Promise<void> {
  try {
    await (root as unknown as { values(): AsyncIterableIterator<unknown> }).values().next();
  } catch (err) {
    throw err instanceof Error && (isNotFound(err) || isUnreachableError(err)) ? new FolderAwayError(err) : err;
  }
}

/**
 * One file's binding: where it lives and how its link fields are spelled
 * there. `spelling` is per FILE, never per world: a folder can hold
 * pins from two writers, and each file keeps its own.
 */
interface IndexEntry {
  type: ElementType;
  layout: LayoutDir;
  filename: string;
  spelling: LinkSpelling;
}

/**
 * Bounded concurrency for the index-pass file reads. FS Access API calls
 * have per-op latency; batching turns sum-of-latencies into rounds. Kept
 * modest — the browser serializes some of this internally anyway, and the
 * dedupe/tidy pass after the reads is strictly sequential regardless.
 */
const INDEX_READ_CONCURRENCY = 64;

/**
 * How many times one claim may find a new Web Lock name in the file before
 * it reads the lock as held: each new name is a store that wrote meanwhile.
 */
const MAX_CLAIM_ROUNDS = 6;

/** One (type, layout) directory's scan result — see `scanLayoutFor`. */
interface LayoutScan {
  dir: FileSystemDirectoryHandle;
  /** id → the file that survived same-directory crash-twin dedupe. `spelling` null = the file declares none. */
  survivors: Map<string, { filename: string; body: Element; spelling: LinkSpelling | null; stamp: FileStamp }>;
}
import { PerIdWriteChain } from './write-chain';
import { stampedBody, editedBody, editedSince, isStill, laidBody, type LaidStory, type PageRead, type StampOpts } from './sync-stamp';
import { notTaken, sending, standsOn, storyOf } from '../core/page-base';
import { scrubReferrers } from './scrub-links';
import { isKnownOf, KNOWN_OF_DROPS_LOCAL, KNOWN_OF_REFUSAL, stubShape } from '../sync/known-of';
import { withoutSeatSecret } from '../core/seat';
import { HIDDEN_SHOWN_ONLINE } from '../core/hidden-mark';
import { BASELINE_UNKNOWN, isBaselineUnknown } from '../core/baseline-unknown';
import {
  createdOnDisk,
  elementDirSegmentsIn,
  elementFilename,
  elementFilenameFullId,
  getDir,
  idFromFilename,
  isFileBusyError,
  isNotFound,
  isUnreachableError,
  listFiles,
  readJson,
  readJsonStrict,
  CorruptFileError,
  removeFile,
  sameFsName,
  tryGetDir,
  validElementFilenames,
  writeJsonAtomic,
  openWritable,
  type FileStamp,
} from './fs-utils';
import { parseBounded } from './json-depth';
import { appWords } from '../core/app-words';

const DEFAULT_META: WorldMeta = { id: '', name: '' };
const DEFAULT_SYNC_STATE: SyncState = {
  last_pull_at: null,
  last_push_at: null,
  paused: false,
  conflicts: [],
};

interface LockPayload {
  tab_id: string;
  /** The browser profile (and storage partition) that wrote it: `atlas_browser_id` in its localStorage. Absent from a nameless lock. */
  browser_id?: string;
  /**
   * The writing store's own Web Lock name (`atlas-writer:<uuid>`): while the
   * browser holds it, that store lives. `null` from a store of this release
   * that holds none; the key absent only in a lock of the release before
   * Web Locks (1.124.35 and older).
   */
  web_lock?: string | null;
  started_at: string;
  last_heartbeat: string;
  /** Set while this tab moves the world to a folder (1.17, contract §4.2 step 3): no other tab may take it. */
  moving?: boolean;
}

/** The part of the Web Locks API (`navigator.locks`) the writer lock uses. */
export interface WriterLocks {
  request(name: string, opts: { ifAvailable?: boolean; signal?: AbortSignal }, cb: (lock: unknown) => unknown): Promise<unknown>;
}

export interface FsFolderStoreOptions {
  /** Override clock for tests. */
  clock?: () => string;
  /** Override the tab id used in the lock file (tests use a deterministic id). */
  tabId?: string;
  /** The Web Locks this store holds its own name in. Default `navigator.locks`; `null` = none (conv. 13's no-Web-Locks case). Tests pass one page of a fake. */
  locks?: WriterLocks | null;
  /** Override this browser's id (tests); `null` = none could be kept. Default: `atlas_browser_id` in localStorage, read once per page. */
  browserId?: string | null;
  /** Override how long a claim waits for a named Web Lock (tests). Default LOCK_CLAIM_WAIT_MS. */
  claimWaitMs?: number;
  /**
   * Called once, when the claim first asks whether another tab still holds
   * this world's lock: the ask can wait `claimWaitMs`, up to MAX_CLAIM_ROUNDS
   * times, so the opener may say what the wait is.
   */
  onOtherTabCheck?: () => void;
  /**
   * If true, opening with a stale lock is allowed and silently takes the lock.
   * If false and another tab holds a live lock, open() throws ELockHeld.
   * Default true (matches the "one writer per folder, with stale recovery" rule).
   */
  takeStaleLock?: boolean;
  /**
   * Take the lock even if another tab holds a LIVE one. Only set after
   * explicit user consent (the "take over" prompt in world activation) —
   * two live writers on one folder can produce conflicting writes.
   */
  forceTakeLock?: boolean;
  /** Disable heartbeat timer (tests that don't want the interval). */
  disableHeartbeat?: boolean;
  /**
   * The folder is on the disk (a world in a folder), not in browser storage:
   * a file there that refuses to be written is read-only, said as such and
   * never retried as busy (`openWritable`). Default false: browser storage's
   * behaviour.
   */
  onDisk?: boolean;
}

export class ELockHeld extends Error {
  constructor(public lock: LockPayload) {
    super(`folder lock held by tab ${lock.tab_id} (heartbeat ${lock.last_heartbeat})`);
    this.name = 'ELockHeld';
  }
  /** The other tab is moving this world to a folder: refused, never offered for take-over. */
  get moving(): boolean {
    return this.lock.moving === true;
  }
}

export class FsFolderStore implements FolderStore {
  private root: FileSystemDirectoryHandle | null = null;
  private clock: () => string;
  private tabId: string;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private opts: FsFolderStoreOptions;
  /** View-only world — UI mutations throw; sync channels bypass. */
  private viewOnly: boolean | 'copy' = false;
  /** Between `beginMove` and `endMove` (or the close): the files are being copied to a folder. */
  private moving = false;
  /**
   * This store's own Web Lock (conv. 13), held from `open()` to `close()`:
   * its fresh name, the release, and the request's promise, which settles
   * once the browser has released it. Null without Web Locks.
   */
  private webLock: { name: string; release: () => void; settled: Promise<unknown> } | null = null;
  /**
   * The name this store's lock writes and is owned by. Kept after the
   * release: a store that ever held one never owns a lock by its tab id.
   */
  private webLockName: string | null = null;
  private browserId: string | null;

  setViewOnly(viewOnly: boolean | 'copy'): void { this.viewOnly = viewOnly; }

  /** The view-only guard. Sits on the UI-facing mutators; the engine's write
   *  channels (applyServerRecord, silent deletes, fromSync meta) skip it.
   *  It also refuses edits while the world is being moved: the app is inert
   *  behind the move's modal, and this is the backstop, so nothing written
   *  after the copy's verify is lost when the browser copy goes (1.17). */
  private assertWritable(): void {
    // A copy (conv. 177) is already the person's own copy: its sentence says where the world itself is.
    if (this.viewOnly === 'copy') throw new PlainError('This is a view-only copy, so it cannot be changed here. Edit the world itself, in your list of worlds.');
    if (this.viewOnly) throw new PlainError('This world is view-only, so it cannot be changed here. Make your own copy to edit it.');
    if (this.moving) throw new PlainError('This world is being moved to a folder. Try again when that finishes.');
  }

  /**
   * Per-element file index. Maps `id → { type, layout, filename }` so reads
   * and writes can locate the on-disk file without scanning directories.
   * Critical because filenames are no longer derivable from id alone — they
   * encode the element's name as a slug prefix (`<slug>--<uuid>.json`).
   *
   * `layout` is the element's ACTUAL top-level directory, recorded from where
   * the file was found (the union read, 2026-07-28). Every write and unlink
   * goes back to the file it read — an element found in `spatial/map/` is
   * updated in `spatial/map/`, never copied into `elements/map/` behind the
   * user's back.
   *
   * Built lazily per type on first read/write that needs it. Updated in-place
   * on create/update/delete. Cleared in close().
   */
  private readonly fileIndex = new FileIndex<IndexEntry>();
  /**
   * Types whose files in THIS folder all use the bare (schema) link spelling.
   * A NEW file of such a type is written bare too, so a folder another
   * tool made stays one dialect after atlas adds a pin to it. Any other
   * folder (mixed, empty, atlas-made) gets atlas's spelling for new files.
   * Detected per type at index time; cleared in close().
   */
  private bareSpellingTypes = new Set<ElementType>();
  /** Set of types whose dirs have been scanned into fileIndex. */
  private indexedTypes: Set<ElementType> = new Set();
  /**
   * Parsed element bodies, id → body (2026-07-19). The index pass
   * already parses every file to key on body.id; keeping the bodies makes
   * listElements/getElement memory reads instead of a full disk re-walk
   * (measured 3.5s per call on a 1500-element world before this cache).
   *
   * Coherence: every body write funnels through this store (one writer per
   * folder via the lock file), so the cache is updated at the write sinks
   * (createElement / writeElementAndRename / stampServerUpdatedAt /
   * clearServerBaseline / resetSyncBaseline) and dropped in unlinkElement.
   * OWNERSHIP RULE: the cache stores objects nothing else holds a reference
   * to (parsed bodies, or clones at the write sinks) and SERVES clones —
   * callers can never mutate cache internals, preserving the old
   * fresh-objects-per-read semantics. Cleared in close().
   */
  private bodyCache: Map<string, Element> = new Map();
  /** Ids found in BOTH element layouts at index time: one copy served, the other untouched (the re-key refuses them). */
  private shadowedIds = new Set<string>();
  /**
   * Files in the element folders whose name is `.json` once folded but not as
   * written (`BOB--0000AAA1.JSON`): not read as elements, but their names are held
   * (conv. 201), since a case-folding disk would put a write of `bob--0000aaa1.json`
   * on them. Keyed as `otherFileStamps`; from the scan and each rescan's listing.
   */
  private unreadJsonNames = new Set<string>();
  /** Ids a file of another type had too as the index was built: one of the two is served, and nothing says what the other holds. */
  private idsInTwoTypes = new Set<string>();
  /** File name → its `foldName`, for the held-name checks (`holderOf`). */
  private foldCache = new Map<string, string>();
  /**
   * THE LIVE FOLDER: each served element's file as Atlas last saw it,
   * from the index read or from Atlas's own write (`writeJsonAtomic` returns
   * the verified file's stamp). A stat that differs means someone else wrote
   * the file. EQUALITY, never "newer than": clock skew cannot fool it.
   * Keyed by id; the filename is part of the value, so a stamp only vouches
   * for the file it was taken from. In memory only.
   */
  private fileStamps = new Map<string, { filename: string } & FileStamp>();
  /**
   * Files in the element folders that Atlas does not serve (a shadowed
   * layout copy, a second file claiming a served id, an unreadable file):
   * path → stamp, so the rescan reads each one once per change, not per pass.
   */
  private otherFileStamps = new Map<string, { stamp: string; id: string | null; type: ElementType }>();
  /**
   * Bodies adopted from disk OUTSIDE a pass (`readForWrite`: an Atlas write,
   * or a pull that backed off from an outside edit), id -> the body served
   * before. The cache already holds the new body, so no stat will show it
   * again: the next pass reports these.
   */
  private pendingAdoptions = new Map<string, Element>();
  /** Single-flight rescans: the run in progress, and at most one queued after it. */
  private rescanActive: Promise<RescanResult> | null = null;
  private rescanQueued: Promise<RescanResult> | null = null;
  private rescanQueuedFull = false;
  /** Ids named by an unfinished re-key journal, as last read or written: a UI delete of one is refused. */
  private rekeyPendingIds = new Set<string>();
  /** In-flight index builds, type → shared promise (concurrent-caller guard). */
  private indexBuilds: Map<ElementType, Promise<void>> = new Map();
  /** In-flight background tidy passes (awaitTidies drains them). */
  private pendingTidies: Set<Promise<void>> = new Set();
  /**
   * Store-level per-file tick during index builds. A LISTENER, not a param:
   * builds are shared across concurrent callers (indexBuilds), so a
   * per-call callback silently dies whenever another caller started the
   * build first (getElement's cold-start warm loop raced exactly this way).
   * Every build reports here; whoever holds the listener gets every tick.
   */
  private indexTick: (() => void) | null = null;

  /** Cache an element body, cloning so the cache owns its entry outright. */
  private cacheSet(body: Element): void {
    this.mediaUnnamedYet.delete((body as { image_media_id?: unknown }).image_media_id as string);
    this.bodyCache.set(body.id, structuredClone(body));
  }
  /** Pictures put into `media/` in this session that no element has named yet: a Map about to be written is waiting for them. */
  private mediaUnnamedYet = new Set<string>();
  /** Per-id serialization for update/delete (convention #79 — lost-update class). */
  private writeChain = new PerIdWriteChain();
  /**
   * Store-global serialization for the single `tombstones.json` file. Append +
   * clear both read-modify-write it, and concurrent deletes on DIFFERENT ids
   * run on different per-id chains — without this they interleave and the
   * second write clobbers the first's tombstone (a lost server DELETE).
   */
  private tombstoneChain: Promise<unknown> = Promise.resolve();
  private runTombstoneOp<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.tombstoneChain.then(fn, fn); // run regardless of prior outcome
    this.tombstoneChain = next.then(() => undefined, () => undefined);
    return next;
  }
  /**
   * Store-global serialization for the single `sync-state.json` file. Every
   * mutation is a read-merge-write of one shared file; without the chain,
   * concurrent rounds (auto-pull tick, resolveConflict after its network
   * I/O, push-phase persistence) interleave and the second write clobbers
   * the first's conflict/server-delete entries.
   */
  private syncStateChain: Promise<unknown> = Promise.resolve();
  private runSyncStateOp<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.syncStateChain.then(fn, fn);
    this.syncStateChain = next.then(() => undefined, () => undefined);
    return next;
  }
  /**
   * Store-global serialization for `world.json` (2026-07-13). writeWorldMeta is a read-merge-write of one shared file with
   * writers that can genuinely race: the user's setNow / home identity edit
   * vs the sync engine's pull-apply. Without the chain, the pull's stale read
   * silently erases the user's just-written now-line. resetSyncBaseline's
   * api-strip rides the same chain — it rewrites the same file.
   */
  private worldMetaChain: Promise<unknown> = Promise.resolve();
  private runWorldMetaOp<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.worldMetaChain.then(fn, fn);
    this.worldMetaChain = next.then(() => undefined, () => undefined);
    return next;
  }
  /**
   * ONE WRITER PER FILE. Two overlapping writes of the same file fail
   * each other: the first write's read-back verify reads the second's bytes
   * and throws (the `.tmp` staging that made it worse is gone). The lock had four writers (claim,
   * heartbeat, park's staling, unpark) and park never waited for its own:
   * a tab switch under load came back "not revived" (lane C: 21 of 320).
   * Every lock read-modify-write runs here, in call order.
   */
  private lockChain: Promise<unknown> = Promise.resolve();
  private runLockOp<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.lockChain.then(fn, fn);
    this.lockChain = next.then(() => undefined, () => undefined);
    return next;
  }
  /**
   * One read of the lock and the write it decides, on the chain and in the lock section every world shares.
   * The drive is asked first, outside the section: one that fell silent under an open world would hold the
   * section for good, and no other world could open until it answered.
   */
  private lockStep<T>(fn: () => Promise<T>, late?: () => T): Promise<T> {
    return this.runLockOp(async () => {
      await this.lockFileAnswers();
      return this.inLockSection(fn, late);
    });
  }
  /** Settles once this world's drive has answered for its lock file. What it reads decides nothing: the section reads it again. */
  private async lockFileAnswers(): Promise<void> {
    if (!this.root) return;
    try {
      const atlasDir = await tryGetDir(this.root, [ATLAS_INTERNAL_DIR]);
      if (atlasDir) await (await (await atlasDir.getFileHandle(LOCK_FILE)).getFile()).text();
    } catch { /* an error is an answer: the step meets it itself */ }
  }
  /** The same rule for the other whole-file `.atlas/` writes (charts, styles, world prefs, the re-key journal), keyed by file name. */
  private atlasFileChain = new PerIdWriteChain();
  /** On the disk, not in browser storage (`FsFolderStoreOptions.onDisk`). */
  private readonly onDisk: boolean;

  /** Every JSON write of this store: `writeJsonAtomic`, told where the folder is. */
  private writeJson(dir: FileSystemDirectoryHandle, name: string, value: unknown): Promise<FileStamp> {
    return writeJsonAtomic(dir, name, value, { onDisk: this.onDisk });
  }

  constructor(opts: FsFolderStoreOptions = {}) {
    this.opts = opts;
    this.onDisk = opts.onDisk === true;
    this.clock = opts.clock ?? nowIso;
    this.tabId = opts.tabId ?? getOrCreateTabId();
    this.browserId = opts.browserId ?? null; // resolved at open()
  }

  // ---- Lifecycle ----

  async open(handle: FileSystemDirectoryHandle | null): Promise<void> {
    if (!handle) throw new Error('FsFolderStore.open requires a directory handle');
    this.root = handle;
    this.gaveUp = false;
    try {
      // Before anything is held or written: ensureLayout would make
      // `elements/` beside an `Elements/` it cannot see (folder spec 4.8).
      await refuseMisnamedFolder(handle);
      await this.resolveBrowserId();
      // Held before the file lock is written, so the file never names a
      // Web Lock nobody holds (conv. 13).
      await this.holdOwnWebLock();
      await this.ensureLayout();
      await this.runLockOp(() => this.claimLock());
    } catch (err) {
      // A failed open never keeps its Web Lock: the next store of this
      // page would meet it as another page's.
      await this.releaseOwnWebLock();
      throw err;
    }
    if (!this.opts.disableHeartbeat) {
      this.heartbeatTimer = setInterval(() => {
        this.refreshHeartbeat().catch(err => console.warn('[fs-folder-store] heartbeat:', err));
      }, LOCK_HEARTBEAT_MS);
    }
  }

  /** Its coming back found the lock section taken and gave up (`unpark`). */
  private gaveUp = false;

  async close(): Promise<void> {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    const root = this.root;
    try {
      if (root) {
        const atlasDir = await tryGetDir(root, [ATLAS_INTERNAL_DIR]);
        // Remove the lock only while it is still OURS. A parked store can be
        // evicted long after another tab legitimately took the world over
        // (stale-TTL takeover) — deleting unconditionally would destroy the
        // OTHER tab's live lock (2026-07-19).
        // One whose coming back gave up leaves its parked lock lying: it is anybody's to take, and whoever held
        // the section may be writing over it this moment.
        if (atlasDir && !this.gaveUp) {
          await this.lockStep(async () => {
            const lock = await readJson<LockPayload>(atlasDir, LOCK_FILE).catch(() => null);
            if (this.ownsLock(lock)) await removeFile(atlasDir, LOCK_FILE);
          });
        }
      }
    } finally {
      // Whatever the removal did (a file OneDrive holds can refuse it), the
      // store is closed: no root, no caches, so its queued work (a tidy, a
      // pass) stops at its next `this.root` check. Only then does its Web
      // Lock go. A write already past its root check can still land after
      // (DESIGN_FOLDER, the lock's known gaps).
      this.root = null;
      this.fileIndex.clear();
      this.fileStamps.clear();
      this.otherFileStamps.clear();
      this.unreadJsonNames.clear();
      this.idsInTwoTypes.clear();
      this.pendingAdoptions.clear();
      this.bareSpellingTypes.clear();
      this.shadowedIds.clear();
      this.foldCache.clear();
      this.rekeyPendingIds.clear();
      this.indexedTypes.clear();
      this.bodyCache.clear();
      this.indexBuilds.clear();
      this.moving = false;
      // The next open in this page must not meet this store's name as a
      // live page's. This waits for the browser's release: the request's
      // promise settles once the hold's callback has, which the release
      // above makes it do, so it cannot hang in a live page.
      await this.releaseOwnWebLock();
    }
  }

  /**
   * Park (2026-07-19): stop heartbeating but KEEP the root, lock
   * file, and all caches — the store can be revived near-instantly on
   * switch-back. The lock stays ON DISK deliberately: it goes stale after
   * LOCK_STALE_MS (90s), so another tab can take the world over exactly as
   * if this tab had crashed — and that takeover is precisely what unpark()
   * detects. Within the stale window another tab gets the normal consent
   * prompt, same as a live lock.
   */
  park(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    // Stale the on-disk heartbeat immediately (2026-07-19):
    // a parked lock with a fresh-looking heartbeat would make other tabs
    // (including a relaunch after tab close) sit behind the 90s wall with a
    // scary "open in another tab — take over?" prompt for worlds no tab is
    // using. Parked = takeable instantly, with no Web Lock asked (the parked
    // store keeps its own); unpark still verifies the lock is ours, so a
    // takeover is detected and forces the cold reopen. Best-effort.
    // On the lock chain: an unpark() right behind this waits for it,
    // instead of writing the same file through the same tmp at once.
    void this.lockStep(async () => {
      try {
        if (!this.root) return;
        const atlasDir = await getDir(this.root, [ATLAS_INTERNAL_DIR], { onDisk: this.onDisk });
        const lock = await readJson<LockPayload>(atlasDir, LOCK_FILE);
        if (this.ownsLock(lock)) {
          await this.writeJson(atlasDir, LOCK_FILE, { ...lock, last_heartbeat: new Date(0).toISOString() });
        }
      } catch { /* parked lock staling is best-effort */ }
    });
  }

  /**
   * Revive a parked store. Valid ONLY when the on-disk lock is still OURS
   * (it names our Web Lock; without one, our tab_id) — a missing or foreign
   * lock means another tab held the world
   * while we were parked (its writes bypassed our caches), so the caches
   * cannot be trusted: the caller must close() and re-open cold. External
   * (non-atlas) file edits made while parked are missed until a real
   * reopen — the same posture close/open always had for edits made while a
   * world sat inactive in the sidebar, now with a longer window.
   *
   * `lost` hears why it was not another tab: `err`, when the lock could not be
   * read or written (its drive away, its folder gone), or nothing, when there
   * is no lock any more or a damaged one. Never called for a lock somebody
   * else holds: only then may the person be told that another tab has it.
   */
  async unpark(lost?: (err?: unknown) => void): Promise<boolean> {
    if (!this.root) return false;
    const root = this.root;
    this.gaveUp = false;
    const ours = await this.lockStep(async () => {
      try {
        const atlasDir = await getDir(root, [ATLAS_INTERNAL_DIR], { onDisk: this.onDisk });
        const lock = await readJsonStrict<LockPayload>(atlasDir, LOCK_FILE);
        if (!lock) lost?.();
        if (!this.ownsLock(lock)) return false;
        await this.writeJson(atlasDir, LOCK_FILE, { ...lock, last_heartbeat: this.clock() });
        return true;
      } catch (err) {
        if (err instanceof CorruptFileError) lost?.(); else lost?.(err);
        return false;
      }
      // Coming back is a claim too: late, whoever holds the section may be opening this very world.
    }, () => { this.gaveUp = true; lost?.(new PlainError(COULD_NOT_OPEN_NOW)); return false; });
    if (!ours) return false;
    if (!this.opts.disableHeartbeat && !this.heartbeatTimer) {
      this.heartbeatTimer = setInterval(() => {
        this.refreshHeartbeat().catch(err => console.warn('[fs-folder-store] heartbeat:', err));
      }, LOCK_HEARTBEAT_MS);
    }
    return true;
  }

  /**
   * Move to a folder, step 3 (1.17, contract §4.2): keep this tab's lock,
   * heartbeating, marked `moving`, so no other tab opens the world while its
   * files are copied (closing would remove the lock). Edits are
   * refused until `endMove` or the close. Throws when the lock is not ours.
   */
  async beginMove(): Promise<void> {
    await this.setMovingMark(true);
    this.moving = true;
  }

  /** The move did not finish: the lock goes back to an ordinary one, and edits are taken again. */
  async endMove(): Promise<void> {
    this.moving = false;
    await this.setMovingMark(false);
  }

  private setMovingMark(on: boolean): Promise<void> {
    return this.lockStep(async () => {
      const atlasDir = await getDir(this.requireRoot(), [ATLAS_INTERNAL_DIR], { onDisk: this.onDisk });
      const lock = await readJsonStrict<LockPayload>(atlasDir, LOCK_FILE);
      if (!this.ownsLock(lock)) {
        if (on) throw new PlainError(import.meta.env.VITE_ATLAS_SHELL ? appWords('lock.moveHeld') : 'Another Atlas tab has this world open, so it cannot be moved from here.');
        return;
      }
      const { moving: _was, ...rest } = lock;
      await this.writeJson(atlasDir, LOCK_FILE, on ? { ...rest, moving: true, last_heartbeat: this.clock() } : { ...rest, last_heartbeat: this.clock() });
    });
  }

  // ---- Layout setup + lock ----

  private async ensureLayout(): Promise<void> {
    const root = this.requireRoot();
    // On the disk a folder that refuses them says read-only (`createdOnDisk`): a world opened from a read-only folder meets it here first.
    await getDir(root, [ATLAS_INTERNAL_DIR], { onDisk: this.onDisk });
    await getDir(root, [ELEMENTS_DIR], { onDisk: this.onDisk });
    await getDir(root, [MEDIA_DIR], { onDisk: this.onDisk });
    // `elements/<type>/` for all 22, and never `spatial/`: new elements go to
    // `elements/` in every folder, one with legacy `spatial/` files included
    // (folder spec v0.3.8 §4). Those legacy files are still read, and an edit
    // rewrites each where it was found.
    for (const t of ALL_ELEMENT_TYPES) await getDir(root, [ELEMENTS_DIR, t], { onDisk: this.onDisk });
  }

  /**
   * Claim the file lock (conv. 13).
   * - Missing, parked, or stale and not this browser's to ask about: taken,
   *   nothing asked.
   * - A lock this browser wrote, live or old, that names a Web Lock, met by a store
   *   holding one: that name is asked about. Granted within the wait, the
   *   store that held it is gone (its page closed, crashed, quit or reloaded,
   *   or sat in the back-forward cache, which the waiting ask evicts), and
   *   the lock is taken with no question, a moving one too (its mover is
   *   gone). The granted name is held until this store's own lock is
   *   written, so a second claimer of the same dead name waits, reads the
   *   new name, and meets `ELockHeld`. Not granted: the file is read again
   *   (parked or gone stale during the wait: taken), else `ELockHeld`.
   * - Any other lock naming a Web Lock is never taken by a tab id match.
   *   The tab id decides only between a lock naming none and a store
   *   holding none (no Web Locks here); a store holding one refuses every
   *   live lock it cannot ask about.
   * - The take-over (`forceTakeLock`) asks nothing, but never takes a live
   *   mover's lock.
   */
  private async claimLock(): Promise<void> {
    const atlasDir = await getDir(this.requireRoot(), [ATLAS_INTERNAL_DIR], { onDisk: this.onDisk });
    let dead: { name: string; release: () => void } | null = null;
    let refused: string | null = null;
    let asked = false;
    try {
      for (let round = 0; ; round++) {
        // Each read that can end in a take, and the take's write, run in the
        // lock section every page of this browser shares: two pages that both
        // read no lock (or a stale one) would otherwise both write their own
        // and both keep the world (2026-11-25). It is let go before any wait on
        // another page's name, so no claim waits behind that wait; nor is it
        // taken before the drive has answered (`lockStep`).
        await this.lockFileAnswers();
        const ask = await this.inLockSection(async () => {
          const existing = await readJson<LockPayload>(atlasDir, LOCK_FILE);
          const decided = existing ? this.decideOver(existing, dead, refused, round) : { take: true as const };
          if ('ask' in decided) return decided.ask;
          const fresh: LockPayload = {
            tab_id: this.tabId,
            ...(this.webLock && this.browserId ? { browser_id: this.browserId, web_lock: this.webLock.name } : { web_lock: null }),
            started_at: this.clock(),
            last_heartbeat: this.clock(),
          };
          await this.writeJson(atlasDir, LOCK_FILE, fresh);
          return null;
        }, () => { throw new PlainError(COULD_NOT_OPEN_NOW); });
        if (ask === null) return;
        // The file names another name now: start again on that one.
        dead?.release();
        dead = null;
        if (!asked) { asked = true; this.opts.onOtherTabCheck?.(); }
        dead = await this.askWebLock(ask);
        if (!dead) refused = ask;
        // read the file again: holding the dead name, or after the wait
      }
    } finally {
      // Only now, the own lock written (or the claim refused), the dead name goes.
      dead?.release();
    }
  }

  /**
   * One read of a live-or-stale lock file, decided: take it, the Web Lock
   * name to ask about, or `ELockHeld` thrown.
   */
  private decideOver(existing: LockPayload, dead: { name: string } | null, refused: string | null, round: number): { take: true } | { ask: string } {
    const take = { take: true as const };
    const heartbeat = Date.parse(existing.last_heartbeat);
    // Old, but not parked (that one is stamped 0), and its page can be asked: its beat may only be waiting for a
    // slow drive, or its tab be asleep over unsaved text. The browser says whether it lives, not the clock.
    const askable = heartbeat > 0 && this.opts.takeStaleLock !== false
      && !!this.webLock && !!existing.web_lock && !!this.browserId && existing.browser_id === this.browserId;
    if (!askable && !(Number.isFinite(heartbeat) && Date.now() - heartbeat < LOCK_STALE_MS)) return take;
    // The name this claim holds is still the one the file names: its store is gone.
    if (dead && existing.web_lock === dead.name) return take;
    const moving = existing.moving === true;
    // A world another tab is moving to a folder is never taken while its
    // mover lives, not even with the take-over consent: edits here would
    // be lost when the browser copy goes (1.17).
    if (this.opts.forceTakeLock && !moving) return take;
    if (this.opts.takeStaleLock === false) throw new ELockHeld(existing);
    if (this.webLock && existing.web_lock && this.browserId && existing.browser_id === this.browserId) {
      // Asked once already and not granted, and the file still names it live.
      if (refused === existing.web_lock) throw new ELockHeld(existing);
      if (round >= MAX_CLAIM_ROUNDS) throw new ELockHeld(existing);
      return { ask: existing.web_lock };
    }
    // The update reload: the new release reloads every open tab over the
    // lock its old page wrote in the old shape (no `web_lock` key at all,
    // no `browser_id`), of this very tab. Taken as the old release takes
    // it, in silence, a moving one too (recovery ran before the open).
    // This release's own nameless locks carry `web_lock: null`, so they
    // stay refused below.
    if (isOldReleaseLock(existing) && existing.tab_id === this.tabId) return take;
    // Never by a tab id match when either side names a Web Lock.
    if (existing.web_lock || this.webLock) throw new ELockHeld(existing);
    // Neither does (no Web Locks in this browser): the rule by tab id, a
    // moving lock included (this tab's own move, after a reload).
    if (existing.tab_id !== this.tabId) throw new ELockHeld(existing);
    return take;
  }

  /**
   * `fn`, a read of a world's lock file and the write it decides (a claim,
   * a heartbeat, park, unpark, the move mark, the removal at close), in the
   * lock section: one Web Lock, `atlas-lock-claim`, that every page of this
   * browser takes for every world, so no page writes between another's read
   * and its write. One name for all worlds: a name per world would have to
   * come from the folder, and two pages that read it differently (a file
   * held for a moment, a world still being made) would race again. Without
   * Web Locks it runs as it is. Its holder only reads and writes one file,
   * but a write another program holds is retried for about two seconds, so
   * the wait is three claim waits. Not granted by then: a claim (an open, a
   * coming back) gives up (`late`), since a take outside the section is the
   * race itself; the other writers, which write only a lock that is theirs,
   * run outside it, as before the section. They never wait longer: a beat
   * kept waiting lets the lock of a living page grow old.
   * Refused by the browser: `fn` runs as without Web Locks.
   */
  private async inLockSection<T>(fn: () => Promise<T>, late?: () => T): Promise<T> {
    // A page that can keep no browser id asks no Web Lock at all (`webLocks`).
    const l = this.webLocks();
    if (!l) return fn();
    const held = await requestHeldOrWhy(l, 'atlas-lock-claim', 3 * (this.opts.claimWaitMs ?? LOCK_CLAIM_WAIT_MS));
    if (held === 'late' && late) return late();
    if (typeof held === 'string') {
      console.warn(`[atlas-lock] the lock section was ${held} (atlas-lock-claim); this read and write of the lock run outside it`);
      return fn();
    }
    try { return await fn(); } finally { held.release(); }
  }

  /**
   * Is this lock ours? A store holding a Web Lock owns only a lock naming
   * it; a store holding none owns only a lock naming none, of its tab id
   * (conv. 13).
   */
  private ownsLock(lock: LockPayload | null): lock is LockPayload {
    if (!lock) return false;
    if (this.webLockName) return lock.web_lock === this.webLockName;
    return !lock.web_lock && lock.tab_id === this.tabId;
  }

  /** The Web Locks of this page as the browser gives them, or a test's. */
  private pageLocks(): WriterLocks | null {
    if (this.opts.locks !== undefined) return this.opts.locks;
    const l = (globalThis.navigator as unknown as { locks?: WriterLocks } | undefined)?.locks;
    return l && typeof l.request === 'function' ? l : null;
  }

  /**
   * The Web Locks the writer lock uses: none where this browser keeps no
   * browser id (localStorage refused), so the whole page behaves as without
   * Web Locks: no name written, none asked.
   */
  private webLocks(): WriterLocks | null {
    return this.browserId ? this.pageLocks() : null;
  }

  private async resolveBrowserId(): Promise<void> {
    if (this.opts.browserId !== undefined) { this.browserId = this.opts.browserId; return; }
    const l = this.pageLocks();
    this.browserId = l ? await browserIdOfThisPage(l, this.opts.claimWaitMs ?? LOCK_CLAIM_WAIT_MS) : null;
  }

  /**
   * Request `name` with the claim's time limit; the grant's callback is the
   * hold, until `release`. Null when it was not granted in time (or the
   * browser refused the request).
   */
  private async askWebLock(name: string): Promise<{ name: string; release: () => void; settled: Promise<unknown> } | null> {
    const l = this.webLocks();
    if (!l) return null;
    return requestHeld(l, name, this.opts.claimWaitMs ?? LOCK_CLAIM_WAIT_MS);
  }

  /**
   * K1: a Web Lock of this store's own, a fresh name nobody else holds, so
   * it is granted at once. None here (no Web Locks, or no browser id): the
   * store holds none and its lock names none. Web Locks here and the fresh
   * name not granted in time: the open fails, never a silent fallback to
   * the tab id.
   */
  private async holdOwnWebLock(): Promise<void> {
    if (this.webLock) return;
    this.webLockName = null;
    if (!this.webLocks()) return;
    const held = await this.askWebLock(`atlas-writer:${newId()}`);
    if (!held) throw new PlainError(COULD_NOT_OPEN_NOW);
    this.webLock = held;
    this.webLockName = held.name;
  }

  /** Release this store's own Web Lock, and wait until the browser has. */
  private async releaseOwnWebLock(): Promise<void> {
    const held = this.webLock;
    if (!held) return;
    this.webLock = null;
    held.release();
    await held.settled;
  }

  private refreshHeartbeat(): Promise<void> {
    return this.lockStep(async () => {
      if (!this.root) return;
      const atlasDir = await getDir(this.root, [ATLAS_INTERNAL_DIR], { onDisk: this.onDisk });
      // A lock another program holds for a moment (OneDrive, antivirus) is
      // not a lock another TAB took: skip this beat and try the next one
      // (a plain readJson read the held file as absent and
      // stopped the heartbeat for good, so the world read as stale in 90 s).
      let existing: LockPayload | null;
      try {
        existing = await readJsonStrict<LockPayload>(atlasDir, LOCK_FILE);
      } catch (err) {
        if (isFileBusyError(err)) return;
        existing = null;
      }
      if (!this.ownsLock(existing)) {
        // Lock was taken by another store (another tab, or a take-over in a
        // tab of the same id): stop heartbeating, and never write it again.
        if (this.heartbeatTimer) { clearInterval(this.heartbeatTimer); this.heartbeatTimer = null; }
        return;
      }
      await this.writeJson(atlasDir, LOCK_FILE, { ...existing, last_heartbeat: this.clock() });
    });
  }

  private requireRoot(): FileSystemDirectoryHandle {
    if (!this.root) throw new Error('FsFolderStore not open');
    return this.root;
  }

  // ---- File index ----

  /**
   * Ensure the in-memory filename index is populated for `type`. Idempotent —
   * subsequent calls for the same type return immediately.
   *
   * Identity lives INSIDE the file (Folder Format rule): the index is built by
   * reading every body and keying on `body.id` — filenames are never parsed
   * for identity. Unreadable or id-less files are skipped and left on disk,
   * never deleted.
   *
   * Two extra jobs ride the same pass:
   * - Rename-crash dedupe: multiple files whose BODIES carry the same id
   *   (a crash between two writes, or another tool's copy): the survivor is
   *   the first file in code-point name order, as every reader of the format
   *   serves it; a loser with the same content is unlinked, one that differs
   *   goes to quarantine. Grouping is by body id, so a same-named stranger
   *   can never be deleted as a "loser".
   * - Lazy tidy: a survivor whose filename isn't the canonical
   *   `<slug>--<tail>` form (legacy full-uuid files, hand-renamed files) is
   *   rewritten to the canonical name, once per type per open.
   */
  private ensureIndexFor(type: ElementType): Promise<void> {
    if (this.indexedTypes.has(type)) return Promise.resolve();
    // In-flight guard: type indexes build CONCURRENTLY across types,
    // so two callers racing the same type must share one build — a
    // duplicated build would run the tidy pass twice over the same dir.
    // Progress reporting rides the store-level indexTick listener, so it
    // survives regardless of which caller started the build.
    const inFlight = this.indexBuilds.get(type);
    if (inFlight) return inFlight;
    const build = this.buildIndexFor(type).finally(() => { this.indexBuilds.delete(type); });
    this.indexBuilds.set(type, build);
    return build;
  }

  /**
   * THE UNION READ (2026-07-28). A spatial type is scanned in BOTH layouts —
   * `elements/<type>/` (the format) and `spatial/<type>/` (atlas's legacy
   * home) — and the results merge into one index. Content types have only
   * ever had one home, so they scan one directory as before.
   *
   * When the same element id exists in both layouts, the `elements/` copy is
   * served (folder spec v0.3.8 §4).
   */
  private async buildIndexFor(type: ElementType): Promise<void> {
    const layouts: LayoutDir[] = SPATIAL_TYPES.has(type)
      ? [ELEMENTS_DIR, SPATIAL_DIR]
      : [ELEMENTS_DIR];
    const perLayout: Array<{ layout: LayoutDir; scan: LayoutScan }> = [];
    for (const layout of layouts) {
      const scan = await this.scanLayoutFor(type, layout);
      if (!this.root) return; // closed mid-scan — the scan already bailed
      if (scan) perLayout.push({ layout, scan });
    }

    // MERGE ACROSS LAYOUTS. Within one directory a duplicate id is a
    // rename-crash twin and the loser is deleted (scanLayoutFor's job).
    // Across directories it is nothing of the sort: two tools, or one tool
    // across a format change, each wrote a legitimate file. **Nothing is
    // deleted here** — atlas does not get to resolve someone else's folder by
    // destroying half of it. The `elements/` copy is served (folder spec
    // v0.3.8 §4, "One id, one file": never by stamp, since a conforming writer
    // stamps nothing and would lose to any old stamped copy), and the shadowed
    // copy is named in a warning so the state is discoverable rather than
    // mysterious.
    // New-file spelling for this type (BORN BARE): a new
    // file takes the format's bare `map`/`zone` unless some file of this
    // type already declares atlas's suffixed spelling, in which case the
    // folder keeps its dialect (sticky, like layouts and filenames). So a
    // fresh folder is born bare (a ruling of 2026-09-28: pre-1.3 atlas,
    // which cannot read a bare pin's map, is the only cost). Files that
    // declare no spelling (a mapless pin) cast no vote. Recomputed per index
    // build so a folder that changes hands re-detects on next open.
    let bare = 0;
    let total = 0;
    for (const { scan } of perLayout) {
      for (const rec of scan.survivors.values()) {
        if (rec.spelling === null) continue;
        total++;
        if (rec.spelling === 'bare') bare++;
      }
    }
    if (bare === total) this.bareSpellingTypes.add(type);
    else this.bareSpellingTypes.delete(type);

    for (const { layout, scan } of perLayout) {
      for (const [id, rec] of scan.survivors) {
        const existing = this.fileIndex.get(id);
        if (existing && existing.type !== type) this.idsInTwoTypes.add(id);
        if (existing && existing.type === type) {
          this.shadowedIds.add(id);
          const challengerWins = layout === ELEMENTS_DIR && existing.layout !== ELEMENTS_DIR;
          const paths = [`${existing.layout}/${existing.filename}`, `${layout}/${rec.filename}`];
          console.warn(
            `[fs-folder-store] index(${type}): id ${id} exists in BOTH layouts ` +
            `(${paths.join(' and ')}); ` +
            `serving the ${challengerWins ? layout : existing.layout} copy. Neither file was touched.`
          );
          if (!challengerWins) {
            this.otherFileStamps.set(otherFileKey(type, layout, rec.filename), { stamp: stampKey(rec.stamp), id, type });
            continue;
          }
          // The copy losing its seat stays on disk, unserved: the rescan must not read it as new.
          this.otherFileStamps.set(otherFileKey(type, existing.layout, existing.filename), { stamp: stampKey(this.fileStamps.get(id)), id, type });
        }
        this.fileIndex.set(id, { type, layout, filename: rec.filename, spelling: rec.spelling ?? this.writeSpellingFor(type) });
        this.fileStamps.set(id, { filename: rec.filename, ...rec.stamp });
        // The index pass owns these freshly-parsed bodies outright — cache
        // them without a clone (serve-side clones protect them from callers).
        this.bodyCache.set(id, rec.body);
      }
    }
    this.indexedTypes.add(type);
    // Tidy runs LAST, once the index is populated: its occupancy view is read
    // from `this.fileIndex`, so scheduling it inside the scan would hand it an
    // empty world and it would quietly converge nothing. Files shadowed by the
    // cross-layout merge are absent from the index and therefore never tidied,
    // which is the right answer — atlas does not rename what it did not serve.
    for (const { layout, scan } of perLayout) {
      this.scheduleTidy(type, layout, scan.dir);
    }
  }

  /**
   * Scan ONE (type, layout) directory: read every `*.json`, group by body id,
   * resolve rename-crash twins. Returns null when the directory does not exist.
   */
  private async scanLayoutFor(
    type: ElementType,
    layout: LayoutDir,
  ): Promise<LayoutScan | null> {
    const dir = await tryGetDir(this.requireRoot(), elementDirSegmentsIn(layout, type));
    if (!dir) return null;
    // Read pass (2026-07-19): ONE directory enumeration collects
    // file handles (no per-file getFileHandle round-trip), then bounded-
    // concurrency workers read + parse. 1500 serialized awaits used to
    // dominate first-open wall-time; results land at their file's index so
    // the grouping below stays order-deterministic.
    const files: Array<{ name: string; handle: FileSystemFileHandle }> = [];
    for await (const entry of (dir as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) {
      if (entry.kind === 'file' && entry.name.endsWith('.json')) {
        files.push({ name: entry.name, handle: entry as FileSystemFileHandle });
      } else if (entry.kind === 'file' && isUnreadJsonName(entry.name)) {
        this.unreadJsonNames.add(otherFileKey(type, layout, entry.name)); // not read, but held (conv. 201)
      }
    }
    // The format's one order (§4): by code point, never UTF-16 units or the platform's.
    files.sort((a, b) => codePointCompare(a.name, b.name));
    type Rec = { filename: string; body: Element; spelling: LinkSpelling | null; stamp: FileStamp };
    const bodies: Array<Element | null> = new Array(files.length);
    const stamps: FileStamp[] = new Array(files.length);
    const spellings: Array<LinkSpelling | null> = new Array(files.length).fill(null);
    let cursor = 0;
    const readWorker = async () => {
      while (cursor < files.length) {
        const i = cursor++;
        try {
          const file = await peekFile(files[i].handle);
          stamps[i] = { lastModified: file.lastModified, size: file.size };
          bodies[i] = parseBounded<Element>(await file.text()); // too deep is unreadable too (law 176)
        } catch {
          bodies[i] = null; // unreadable/corrupt — same null contract as readJson
        }
        this.indexTick?.();
      }
    };
    await Promise.all(Array.from({ length: Math.min(INDEX_READ_CONCURRENCY, files.length) }, readWorker));
    // ZOMBIE GUARD (2026-07-19): the store may have been
    // closed mid-read (rapid world switch closes the prior store without
    // awaiting builds). The captured dir handle keeps working after close,
    // so without this bail the build would repopulate the cleared maps and
    // run tidy WRITES on a folder whose lock was already released.
    if (!this.root) return null;
    const grouped = new Map<string, Rec[]>();
    for (let i = 0; i < files.length; i++) {
      const filename = files[i].name;
      const body = bodies[i];
      // An empty id stays id-less, unreadable and untouched (folder spec §3.2: it names no file and two
      // such files would be duplicates). A non-empty id `elementIdFault` refuses is read as any other and
      // pinned to this file (conv. 201).
      if (!body || typeof body.id !== 'string' || !body.id) {
        // Held by its name (conv. 201), so no name Atlas makes lands on it; the tidy reads the held set from here.
        // A file whose read threw has no stamp: it is recorded too (stamp ''), and stays held.
        this.otherFileStamps.set(otherFileKey(type, layout, filename), { stamp: stampKey(stamps[i]), id: null, type });
        console.warn(`[fs-folder-store] index(${type}@${layout}): skipping unreadable/id-less file ${filename}`);
        continue;
      }
      // TYPE FALLBACK (2026-07-28). A foreign writer (another OW tool, a
      // folder-export script, a hand-edited file) may omit the in-body `type`
      // — the directory already carries it, so the file is not ambiguous.
      // Stamp it rather than serving a type-less element, because a single
      // one used to take out the WHOLE elements sidebar and the home desk:
      // `renderElementRow` escapes `el.type` unguarded, so `undefined` threw
      // inside the list's `.map` and the room rendered EMPTY, console-only.
      // Silent blanking on one imperfect file is the wrong failure mode for a
      // format whose whole point is that other tools write it.
      //
      // Fill-only, never override: a body that DECLARES a type keeps it even
      // when it disagrees with its directory (the body is the schema —
      // convention #14).
      //
      // ⚑ Same SHAPE as `adaptV2Record`'s stamp, but not the same reason, and
      // that adapter's own comment is stale: probed 2026-07-28 against a demo
      // world, the v2 per-type list DOES return `type` in every body, so the
      // adapter's stamp is a harmless overwrite with an identical value rather
      // than a fill. Here the fill is load-bearing: a foreign writer really can
      // omit it, and nothing upstream of this line would supply it.
      if (typeof body.type !== 'string' || !body.type) {
        body.type = type;
      }
      coerceForeignShapes(body);
      // LINK SPELLING (§5): a pin written by the format carries `map`;
      // atlas keys on `map_id`. Normalise in memory and remember which
      // spelling the FILE used, so a write goes back the way it came.
      spellings[i] = normalizeDiskLinks(body);
      const list = grouped.get(body.id);
      const rec = { filename, body, spelling: spellings[i], stamp: stamps[i] };
      if (list) list.push(rec);
      else grouped.set(body.id, [rec]);
    }
    // Dedupe crash-twins FIRST for every group (grouping is by body id, so a
    // same-named stranger can never be a "loser"), building the survivor set.
    const survivors = new Map<string, Rec>();
    for (const [id, recs] of grouped) {
      if (!this.root) return null; // closed mid-dedupe — stop unlinking losers
      // The format's rule for a repeated id (§4, clarified 2026-10-27): the FIRST file in code-point
      // name order wins, as every other reader serves it. `recs` is already in that order (the files
      // were sorted above and grouped in it). Never Atlas's own stamp: `local_updated_at` is optional,
      // so preferring it serves a copy no other reader would. Atlas's own rename cannot leave two
      // different bodies (writeElementAndRename writes in place first), so this never costs an edit.
      const [survivor, ...losers] = recs;
      for (const loser of losers) {
        // A rename-crash twin carries the same content, and is safe to drop.
        // A file that merely SHARES the id (someone copied `aldric.json` to
        // `aldric-variant.json` and edited it) is somebody's work: it moves
        // to `.atlas/quarantine/<type>/` instead of being deleted (it
        // used to be unlinked on open, with only a console line).
        if (sameContentIgnoringStamps(loser.body, survivor.body)) {
          await removeFile(dir, loser.filename).catch(() => {});
        } else {
          await this.quarantineFile(dir, loser.filename, loser.body, type).catch((err) => {
            console.warn(`[fs-folder-store] could not quarantine ${loser.filename}; left in place`, err);
            // Left in place: somebody's work, unserved, and its name is held (conv. 201).
            this.otherFileStamps.set(otherFileKey(type, layout, loser.filename), { stamp: stampKey(loser.stamp), id, type });
            this.shadowedIds.add(id); // a second copy: the re-key refuses the id, as for a rescan's second copy
          });
        }
      }
      if (losers.length > 0) {
        console.warn(`[fs-folder-store] dedupe(${type}@${layout}): kept ${survivor.filename}, set aside ${losers.map(l => l.filename).join(', ')}`);
      }
      survivors.set(id, survivor);
    }

    // Index + cache happen in the caller AS THE FILES ARE — filenames are
    // presentation, the body id is identity, so nothing about serving needs
    // canonical names. The caller also schedules this directory's tidy.
    return { dir, survivors };
  }

  /**
   * Background filename-convergence pass (the lazy tidy, deferred OUT
   * of the open path 2026-07-19). Same contract as always: FULL occupancy
   * view before any write, equivalence by `foldName` (case-folding
   * filesystems), sorted by code point so two machines converge identically,
   * full-id fallback when the short form is taken, a pinned element never
   * renamed (conv. 201). New here: each rename rides the
   * per-id write chain, so a user edit landing mid-tidy serializes instead
   * of racing the write-new/remove-old pair; and every step re-checks
   * `this.root`, so a closed store stops writing immediately.
   */
  private scheduleTidy(type: ElementType, layout: LayoutDir, dir: FileSystemDirectoryHandle): void {
    const run = (async () => {
      await new Promise(r => setTimeout(r, 0)); // yield: never blocks the open
      {
        if (!this.root) return;
        // Occupancy from the LIVE index (user writes may have landed since
        // the build): foldName(filename) → EVERY id whose file folds to it
        // (two such files exist only on a case-sensitive disk), this type IN
        // THIS LAYOUT only. Two layouts are two directories, so their filename
        // spaces are disjoint and a name taken in one must never force a
        // fallback in the other. Files the index keeps out (unreadable, a
        // second copy, another type's id) are held too, by fold (conv. 201).
        const ids: string[] = [];
        const occupied = new Map<string, Set<string>>();
        const occupy = (name: string, id: string) => {
          const key = foldName(name);
          const owners = occupied.get(key);
          if (owners) owners.add(id); else occupied.set(key, new Set([id]));
        };
        const vacate = (name: string, id: string) => {
          const key = foldName(name);
          const owners = occupied.get(key);
          owners?.delete(id);
          if (owners && owners.size === 0) occupied.delete(key);
        };
        for (const [id, entry] of this.fileIndex) {
          if (entry.type !== type || entry.layout !== layout) continue;
          ids.push(id);
          occupy(entry.filename, id);
        }
        const heldOther = new Set(this.heldOtherNames(type, layout).map(n => foldName(n)));
        const isFree = (candidate: string, forId: string): boolean => {
          const key = foldName(candidate);
          const owners = occupied.get(key);
          return (!owners || [...owners].every(o => o === forId)) && !heldOther.has(key);
        };
        let tidied = 0;
        // The format's one order (§3.2): by code point, as the SDK's writer assigns names.
        for (const id of [...ids].sort(codePointCompare)) {
          if (!this.root) return;
          // A pinned element keeps the file it came in (conv. 201). So does an id with a second
          // copy left in this folder: renamed, the served file could sort after the copy, and the
          // next open would serve the copy instead of the person's edits.
          if (isPinnedId(id) || this.shadowedIds.has(id)) continue;
          await this.writeChain.run(id, async () => {
            if (!this.root) return;
            const entry = this.fileIndex.get(id);
            const cached = this.bodyCache.get(id);
            if (!entry || entry.type !== type || entry.layout !== layout || !cached) return; // deleted or re-homed meanwhile
            if (isPinnedId(id)) return;
            const filename = entry.filename;
            const targetFor = (name: unknown): string => {
              const short = elementFilename(id, name as string);
              const fullForm = elementFilenameFullId(id, name as string);
              return isFree(short, id) ? short
                : sameFsName(filename, fullForm) || isFree(fullForm, id) ? fullForm
                : filename; // both forms taken (pathological) — leave it alone
            };
            if (sameFsName(filename, targetFor(cached.name))) return;
            // A rename writes, so its body comes from DISK like every other
            // write (#89, conv. 92): the cache is the scan's copy, and an
            // outside edit since then would be written over and its file
            // removed. Only a file being renamed is read, so the deferred
            // open stays cheap. A file that will not parse throws here and
            // is left as it is (conv. 99).
            const body = await this.readForWrite(id);
            if (!body) return;
            const target = targetFor(body.name);
            if (sameFsName(filename, target)) return;
            // Distinct entries by construction (target is free, lc-equality
            // excluded), so write-new + remove-old cannot self-delete on a
            // case-folding filesystem.
            await this.writeElementFile(dir, target, body);
            await removeFile(dir, filename).catch(() => {});
            vacate(filename, id);
            occupy(target, id);
            this.setIndex(id, type, layout, target);
            tidied++;
          }).catch(err => console.warn(`[fs-folder-store] tidy(${type}@${layout}) skipped ${id}:`, err));
        }
        if (tidied > 0) {
          console.info(`[fs-folder-store] tidy(${type}@${layout}): ${tidied} file(s) renamed to canonical form (background)`);
        }
      }
    })();
    this.pendingTidies.add(run);
    void run.catch(() => {}).finally(() => this.pendingTidies.delete(run));
  }

  /** Resolve when all background tidy passes settle (tests + shutdown). */
  async awaitTidies(): Promise<void> {
    while (this.pendingTidies.size > 0) {
      await Promise.all([...this.pendingTidies]).catch(() => {});
    }
  }

  // ---- The live folder ----

  /** The files the index or a rescan left out as unreadable (conv. 176): derived from `otherFileStamps`, whose id is null only for those. */
  unreadableFiles(): string[] {
    const out = new Set<string>();
    for (const [key, rec] of this.otherFileStamps) {
      if (rec.id !== null) continue;
      const [, type, filename] = splitOtherFileKey(key);
      out.add(`${type}/${filename}`);
    }
    return [...out].sort();
  }

  /** The served elements whose id cannot name a file, each in the file it was read from (conv. 201), sorted by file. */
  pinnedFiles(): Array<{ type: ElementType; filename: string; id: string }> {
    const out: Array<{ type: ElementType; filename: string; id: string }> = [];
    for (const [id, entry] of this.fileIndex) {
      if (isPinnedId(id)) out.push({ type: entry.type, filename: entry.filename, id });
    }
    return out.sort((a, b) => codePointCompare(`${a.type}/${a.filename}`, `${b.type}/${b.filename}`));
  }

  /**
   * The files in one (type, layout) directory the index keeps out and that hold their
   * names (conv. 201): unreadable, a second copy, another type's id, mid-write, a read
   * that threw (no stamp: it stays held), and a name that is `.json` only once folded
   * (`.JSON`), never read. A file of 0 bytes holds no name: writing over it loses nothing
   * (an interrupted first write leaves one, and re-key recovery writes it).
   */
  private heldOtherNames(type: ElementType, layout: LayoutDir): string[] {
    const out: string[] = [];
    for (const [key, rec] of this.otherFileStamps) {
      const [l, t, filename] = splitOtherFileKey(key);
      if (l !== layout || t !== type) continue;
      if (rec.stamp !== '' && rec.stamp.endsWith(':0')) continue; // 0 bytes: holds no name
      out.push(filename);
    }
    for (const key of this.unreadJsonNames) {
      const [l, t, filename] = splitOtherFileKey(key);
      if (l === layout && t === type) out.push(filename);
    }
    return out;
  }

  /**
   * Who holds `name` in (type, layout), by `foldName`, other than `forId`'s own
   * file (conv. 201, rule 4): an indexed element (its id), or a file the index
   * keeps out (its name). Null when the name is free.
   */
  private holderOf(type: ElementType, layout: LayoutDir, name: string, forId: string): { id: string } | { file: string } | null {
    const key = this.fold(name);
    const own = this.fileIndex.get(forId);
    const ownKey = own && own.type === type && own.layout === layout ? this.fold(own.filename) : null;
    for (const otherId of this.fileIndex.holding(type, layout, name)) {
      if (otherId !== forId) return { id: otherId };
    }
    for (const filename of this.heldOtherNames(type, layout)) {
      const k = this.fold(filename);
      if (k === key && k !== ownKey) return { file: filename };
    }
    return null;
  }

  /** `foldName`, remembered per name: a write asks it of every file in a type folder. Cleared at close. */
  private fold(name: string): string {
    let k = this.foldCache.get(name);
    if (k === undefined) { k = foldName(name); this.foldCache.set(name, k); }
    return k;
  }

  rescanDisk(opts: { full?: boolean } = {}): Promise<RescanResult> {
    if (!this.rescanActive) {
      const root = this.root;
      this.rescanActive = this.rescanOnce(!!opts.full).catch(async (err: unknown) => {
        // A disk pulled halfway fails the pass wherever it stood: the folder says whether it was that.
        if (root && (isNotFound(err) || isUnreachableError(err))) await folderAnswers(root);
        throw err;
      }).finally(() => { this.rescanActive = null; });
      return this.rescanActive;
    }
    if (opts.full) this.rescanQueuedFull = true;
    if (!this.rescanQueued) {
      this.rescanQueued = this.rescanActive.catch(() => undefined).then(() => {
        this.rescanQueued = null;
        const full = this.rescanQueuedFull;
        this.rescanQueuedFull = false;
        return this.rescanDisk({ full });
      });
    }
    return this.rescanQueued;
  }

  /**
   * One pass. A STAT pass finds candidates (a served file whose stat differs
   * from the stamp Atlas recorded, a served file gone, a file nobody serves);
   * each candidate is then CONFIRMED inside its id's write chain, so a user
   * save, a sync stamp, a pull-apply or a tidy rename on the same id runs
   * wholly before or wholly after it, and a stamp that now matches (Atlas
   * wrote meanwhile) drops the candidate. Everything a slot decides on is
   * re-read INSIDE the slot: a decision taken on the
   * walk's snapshot raced Atlas's own renames. Only types already indexed are
   * scanned: a type nobody has listed yet is read fresh when it is. One file
   * that throws never sinks the pass: its id is left for the next one.
   *
   * What it never does, by design: write a file, write a tombstone (a
   * deletion outside Atlas is not a server DELETE), rename or quarantine a
   * file another tool may be halfway through writing, or touch the sync
   * stamps inside a body (the file's own stamps are served as they are).
   */
  private async rescanOnce(full: boolean): Promise<RescanResult> {
    const root = this.root;
    if (!root) return { changes: [], skipped: 'closed' };
    // Mid re-key the disk holds old/new pairs on purpose; recovery owns it.
    if (await this.hasRekeyJournal()) return { changes: [], skipped: 'rekey' };
    await this.awaitTidies();

    const changes: DiskChange[] = [];
    const changedReported = new Set<string>();
    const report = (c: DiskChange): void => {
      if (c.kind === 'changed') {
        if (changedReported.has(c.id)) return;
        changedReported.add(c.id);
      }
      changes.push(c);
    };
    const alive = (): boolean => this.root === root;
    const dirOf = (layout: LayoutDir, type: ElementType) => tryGetDir(root, elementDirSegmentsIn(layout, type));
    /** The file's current stat, or null when it is not there. */
    const statOf = async (layout: LayoutDir, type: ElementType, filename: string): Promise<{ handle: FileSystemFileHandle; stamp: FileStamp } | null> => {
      try {
        const dir = await dirOf(layout, type);
        if (!dir) return null;
        const handle = await dir.getFileHandle(filename);
        const f = await handle.getFile();
        return { handle, stamp: { lastModified: f.lastModified, size: f.size } };
      } catch (err) {
        if (isNotFound(err)) return null;
        throw err;
      }
    };
    /** Run one candidate's slot; a throw is logged and leaves the id for the next pass. */
    const slot = async (id: string, fn: () => Promise<void>): Promise<void> => {
      try {
        await this.writeChain.run(id, async () => { if (alive()) await fn(); });
      } catch (err) {
        console.warn(`[fs-folder-store] live folder: ${id} skipped this pass:`, err instanceof Error ? err.message : err);
      }
    };

    // 0. Bodies adopted from disk OUTSIDE a pass (readForWrite, including a
    //    pull that backed off from an outside edit): the cache already holds
    //    them, so no stat will ever show them again. Report them now.
    for (const [id, before] of this.pendingAdoptions) {
      const entry = this.fileIndex.get(id);
      if (entry) report({ id, type: entry.type, kind: 'changed', before: structuredClone(before) });
    }
    this.pendingAdoptions.clear();

    // 1. The stat pass: every *.json in every indexed (type, layout) dir.
    type Seen = { type: ElementType; layout: LayoutDir; filename: string; handle: FileSystemFileHandle; stamp?: FileStamp };
    const seen: Seen[] = [];
    const unreadJsonNow = new Set<string>();
    const scannedTypes = [...this.indexedTypes];
    for (const type of scannedTypes) {
      const layouts: LayoutDir[] = SPATIAL_TYPES.has(type) ? [ELEMENTS_DIR, SPATIAL_DIR] : [ELEMENTS_DIR];
      for (const layout of layouts) {
        const dir = await dirOf(layout, type);
        if (!dir) continue;
        for await (const entry of (dir as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) {
          if (entry.kind === 'file' && entry.name.endsWith('.json')) {
            seen.push({ type, layout, filename: entry.name, handle: entry as FileSystemFileHandle });
          } else if (entry.kind === 'file' && isUnreadJsonName(entry.name)) {
            unreadJsonNow.add(otherFileKey(type, layout, entry.name));
          }
        }
      }
    }
    let cursor = 0;
    const statWorker = async (): Promise<void> => {
      while (cursor < seen.length) {
        const s = seen[cursor++];
        try {
          const f = await s.handle.getFile();
          s.stamp = { lastModified: f.lastModified, size: f.size };
        } catch { /* vanished between listing and stat: not seen */ }
      }
    };
    await Promise.all(Array.from({ length: Math.min(INDEX_READ_CONCURRENCY, seen.length) }, statWorker));
    if (!alive()) return { changes: [], skipped: 'closed' };
    // A folder that is away lists as empty, type by type, and an unplugged disk is no delete: ask the folder
    // itself before an absence says anything. It throws, and the pass ends with nothing changed.
    await folderAnswers(root);

    // 2. Classify against the index.
    const byPath = new Map<string, Seen>();
    for (const s of seen) if (s.stamp) byPath.set(otherFileKey(s.type, s.layout, s.filename), s);
    const servedPaths = new Set<string>();
    let changedIds: string[] = [];
    const goneIds = new Set<string>();
    for (const [id, entry] of this.fileIndex) {
      if (!this.indexedTypes.has(entry.type)) continue;
      const key = otherFileKey(entry.type, entry.layout, entry.filename);
      servedPaths.add(key);
      const s = byPath.get(key);
      if (!s) { goneIds.add(id); continue; }
      // A served file already reported unreadable at this very stat.
      if (!full && this.otherFileStamps.get(key)?.stamp === stampKey(s.stamp)) continue;
      const known = this.fileStamps.get(id);
      // FULL ("Reload from disk"): every served file is confirmed by content,
      // which also catches an overwrite that kept its mtime and size.
      if (full || !known || known.filename !== entry.filename || stampKey(known) !== stampKey(s.stamp)) changedIds.push(id);
    }
    const strangers: Seen[] = [];
    for (const [key, s] of byPath) {
      if (servedPaths.has(key)) continue;
      if (!full && this.otherFileStamps.get(key)?.stamp === stampKey(s.stamp)) continue; // known, unserved, unchanged
      strangers.push(s);
    }
    // Paths remembered as unserved that are no longer there: absent from the LISTING, not merely
    // unstatted this pass (a file another program holds still holds its name, conv. 201).
    const scanned = new Set<string>(scannedTypes);
    const listed = new Set(seen.map(s => otherFileKey(s.type, s.layout, s.filename)));
    const droppedIds = new Set<string>();
    for (const [key, rec] of this.otherFileStamps) {
      if (scanned.has(rec.type) && !listed.has(key)) {
        this.otherFileStamps.delete(key);
        if (rec.id !== null) droppedIds.add(rec.id);
      }
    }
    // An id whose last other copy is gone is no longer shadowed: a re-key may run again (conv. 201).
    for (const id of droppedIds) {
      if (![...this.otherFileStamps.values()].some(r => r.id === id)) this.shadowedIds.delete(id);
    }
    // Names held but never read: this listing's, for every scanned type (conv. 201).
    for (const key of [...this.unreadJsonNames]) {
      if (scanned.has(splitOtherFileKey(key)[1]) && !unreadJsonNow.has(key)) this.unreadJsonNames.delete(key);
    }
    for (const key of unreadJsonNow) this.unreadJsonNames.add(key);

    // FULL: read the served files 64-way OUTSIDE the chain and enter a slot
    // only for those that differ (a serial full pass cost seconds at 12k).
    if (full && changedIds.length > 0) {
      const differ: string[] = [];
      let c = 0;
      const readWorker = async (): Promise<void> => {
        while (c < changedIds.length) {
          const id = changedIds[c++];
          const entry = this.fileIndex.get(id);
          const cached = this.bodyCache.get(id);
          const s = entry ? byPath.get(otherFileKey(entry.type, entry.layout, entry.filename)) : undefined;
          if (!entry || !cached || !s) { differ.push(id); continue; }
          let body: Awaited<ReturnType<typeof this.readForRescan>>;
          try { body = await this.readForRescan(entry.type, s.handle); } catch { differ.push(id); continue; }
          const known = this.fileStamps.get(id);
          const sameStamp = !!known && known.filename === entry.filename && stampKey(known) === stampKey(s.stamp);
          if (body && body !== 'gone' && body.elem.id === id && sameStamp && sameContentIgnoringStamps(cached, body.elem)) continue;
          differ.push(id);
        }
      };
      await Promise.all(Array.from({ length: Math.min(INDEX_READ_CONCURRENCY, changedIds.length) }, readWorker));
      if (!alive()) return { changes, skipped: 'closed' };
      changedIds = differ;
    }

    /** Serve `filename` in (layout, type) as id's file: index, stamp, cache; report when the content moved. */
    const rehome = (id: string, type: ElementType, layout: LayoutDir, filename: string, stamp: FileStamp, elem: Element, spelling: LinkSpelling | null): void => {
      const entry = this.fileIndex.get(id);
      const before = this.bodyCache.get(id);
      this.fileIndex.set(id, { type, layout, filename, spelling: spelling ?? entry?.spelling ?? this.writeSpellingFor(type) });
      this.fileStamps.set(id, { filename, ...stamp });
      this.bodyCache.set(id, elem);
      this.otherFileStamps.delete(otherFileKey(type, layout, filename));
      if (!before || !sameContentIgnoringStamps(before, elem)) {
        report({ id, type, kind: 'changed', ...(before ? { before: structuredClone(before) } : {}), ...pinnedPart(id, filename) });
      }
    };
    /** A pinned element's change names its file, so the notice can say where it is kept (conv. 201). */
    const pinnedPart = (id: string, filename: string): Partial<DiskChange> =>
      (isPinnedId(id) ? { pinned: true, filename } : {});
    /** Is id's served file still where the index says? */
    const servedExists = async (id: string): Promise<boolean> => {
      const entry = this.fileIndex.get(id);
      return !!entry && (await statOf(entry.layout, entry.type, entry.filename)) !== null;
    };

    /**
     * A file nobody serves: created outside, the served file renamed or moved
     * between layouts, a second copy of a served id, or another type's id.
     * Read once outside the chain to learn its id, then RE-READ inside the
     * slot, and the served file's absence re-checked there too.
     */
    const handleStranger = async (s: Pick<Seen, 'type' | 'layout' | 'filename' | 'handle'>): Promise<void> => {
      const key = otherFileKey(s.type, s.layout, s.filename);
      const first = await this.readForRescan(s.type, s.handle);
      if (!alive() || first === 'gone') return; // gone before we could read it: nothing to say
      if (!first) {
        const now = await statOf(s.layout, s.type, s.filename).catch(() => null);
        if (!now) return;
        const prev = this.otherFileStamps.get(key);
        this.otherFileStamps.set(key, { stamp: stampKey(now.stamp), id: null, type: s.type });
        if (!prev || prev.stamp !== stampKey(now.stamp)) report({ id: '', type: s.type, kind: 'unreadable', filename: s.filename });
        return;
      }
      const id = first.elem.id;
      await slot(id, async () => {
        const now = await statOf(s.layout, s.type, s.filename);
        if (!now) return; // removed meanwhile (an Atlas rename's old file, an agent's temp)
        const body = await this.readForRescan(s.type, now.handle);
        if (!alive() || !body || body === 'gone' || body.elem.id !== id) return; // moved under us: the next pass decides
        // Atlas's own new file, caught between its write and its index entry.
        const own = this.fileStamps.get(id);
        if (own && own.filename === s.filename && stampKey(own) === stampKey(now.stamp)) return;
        const entry = this.fileIndex.get(id);
        if (entry && entry.type === s.type) {
          if (!(await servedExists(id))) {
            // The served file moved: renamed (slug), or between elements/ and spatial/.
            goneIds.delete(id);
            if (!alive()) return;
            rehome(id, s.type, s.layout, s.filename, now.stamp, body.elem, body.spelling);
            return;
          }
          // A second copy of a served id (an agent copying, then editing).
          // Serve what is served; never quarantine or rename live, under
          // another tool's feet; remember the copy (its id too) and mark
          // the id shadowed so a re-key refuses it.
          this.otherFileStamps.set(key, { stamp: stampKey(now.stamp), id, type: s.type });
          this.shadowedIds.add(id);
          console.warn(`[fs-folder-store] live folder: ${s.layout}/${s.type}/${s.filename} claims id ${id}, already served from ${entry.layout}/${entry.filename}; left alone`);
          return;
        }
        if (entry) {
          this.otherFileStamps.set(key, { stamp: stampKey(now.stamp), id, type: s.type });
          console.warn(`[fs-folder-store] live folder: ${s.layout}/${s.type}/${s.filename} claims id ${id}, which is a ${entry.type}; left alone`);
          return;
        }
        if (!alive()) return;
        this.fileIndex.set(id, { type: s.type, layout: s.layout, filename: s.filename, spelling: body.spelling ?? this.writeSpellingFor(s.type) });
        this.fileStamps.set(id, { filename: s.filename, ...now.stamp });
        this.bodyCache.set(id, body.elem);
        this.otherFileStamps.delete(key);
        report({ id, type: s.type, kind: 'created', ...pinnedPart(id, s.filename) });
      });
    };

    // 3. Strangers, BEFORE deletions, so a rename is never reported as a delete.
    for (const s of strangers) {
      try { await handleStranger(s); } catch (err) {
        console.warn(`[fs-folder-store] live folder: ${s.filename} skipped this pass:`, err instanceof Error ? err.message : err);
      }
      if (!alive()) return { changes, skipped: 'closed' };
    }

    // 4. Served files whose stat moved: confirm, then serve the disk's body.
    const movedAway: Array<Pick<Seen, 'type' | 'layout' | 'filename' | 'handle'>> = [];
    for (const id of changedIds) {
      if (goneIds.has(id)) continue;
      await slot(id, async () => {
        const entry = this.fileIndex.get(id);
        if (!entry) return; // deleted meanwhile
        const now = await statOf(entry.layout, entry.type, entry.filename);
        if (!now) { goneIds.add(id); return; }
        const known = this.fileStamps.get(id);
        if (!full && known && known.filename === entry.filename && stampKey(known) === stampKey(now.stamp)) return; // Atlas wrote it meanwhile
        const body = await this.readForRescan(entry.type, now.handle);
        if (!alive()) return;
        if (body === 'gone') { goneIds.add(id); return; }
        const key = otherFileKey(entry.type, entry.layout, entry.filename);
        if (!body) {
          // Half-written by a non-atomic writer, or conflict markers: keep
          // serving the cached body, say so once per version of the file.
          if (this.otherFileStamps.get(key)?.stamp !== stampKey(now.stamp)) {
            this.otherFileStamps.set(key, { stamp: stampKey(now.stamp), id, type: entry.type });
            report({ id, type: entry.type, kind: 'unreadable', filename: entry.filename });
          }
          return;
        }
        if (body.elem.id !== id) {
          // Another element's file was moved onto this one's name: this
          // id has lost its file, and the file is a stranger for the other id.
          goneIds.add(id);
          movedAway.push({ type: entry.type, layout: entry.layout, filename: entry.filename, handle: now.handle });
          return;
        }
        this.otherFileStamps.delete(key); // readable again
        rehome(id, entry.type, entry.layout, entry.filename, now.stamp, body.elem, body.spelling ?? entry.spelling);
      });
    }
    for (const s of movedAway) {
      try { await handleStranger(s); } catch (err) {
        console.warn(`[fs-folder-store] live folder: ${s.filename} skipped this pass:`, err instanceof Error ? err.message : err);
      }
    }

    // 5. Served files that are gone. Before calling it a delete, look for a
    //    copy of the same id we left unserved (an agent's copy-then-delete
    //    move across two passes, a shadowed layout copy): promote the one
    //    the index rule would serve (§4: elements/ over spatial/, then the first by code-point name).
    for (const id of goneIds) {
      await slot(id, async () => {
        const entry = this.fileIndex.get(id);
        if (!entry) return;
        // The file is back (or Atlas wrote it meanwhile), unless another
        // element now owns that path (a file moved onto this one's name).
        const takenByOther = [...this.fileIndex].some(([other, e]) =>
          other !== id && e.type === entry.type && e.layout === entry.layout && e.filename === entry.filename);
        if (!takenByOther && (await servedExists(id))) return;
        const copies: Array<{ layout: LayoutDir; filename: string; stamp: FileStamp; elem: Element; spelling: LinkSpelling | null }> = [];
        for (const [key, rec] of this.otherFileStamps) {
          if (rec.id !== id || rec.type !== entry.type) continue;
          const [layout, , filename] = splitOtherFileKey(key);
          const now = await statOf(layout, entry.type, filename);
          if (!now) continue;
          const body = await this.readForRescan(entry.type, now.handle);
          if (body && body !== 'gone' && body.elem.id === id) copies.push({ layout, filename, stamp: now.stamp, elem: body.elem, spelling: body.spelling });
        }
        if (!alive()) return;
        if (copies.length > 0) {
          copies.sort((a, b) =>
            ((a.layout === ELEMENTS_DIR ? 0 : 1) - (b.layout === ELEMENTS_DIR ? 0 : 1)) || codePointCompare(a.filename, b.filename));
          const [winner] = copies;
          rehome(id, entry.type, winner.layout, winner.filename, winner.stamp, winner.elem, winner.spelling);
          if (copies.length === 1) this.shadowedIds.delete(id);
          return;
        }
        // Again, for a disk pulled while this pass ran: a throw keeps the element for the next one.
        await folderAnswers(root);
        if (!alive()) return;
        const before = this.bodyCache.get(id);
        this.fileIndex.delete(id);
        this.fileStamps.delete(id);
        this.bodyCache.delete(id);
        this.shadowedIds.delete(id);
        report({ id, type: entry.type, kind: 'deleted', ...(before ? { before: structuredClone(before) } : {}) });
      });
    }
    return { changes };
  }

  /**
   * Read + normalise one file the way the index pass does. `'gone'` when the
   * file is no longer there (never "unreadable"); null when it will not
   * parse or has no id.
   */
  private async readForRescan(type: ElementType, handle: FileSystemFileHandle): Promise<{ elem: Element; spelling: LinkSpelling | null } | 'gone' | null> {
    let text: string;
    try {
      text = await (await handle.getFile()).text();
    } catch (err) {
      if (isNotFound(err)) return 'gone';
      throw err; // held open by another program: the slot retries next pass
    }
    try {
      const elem = parseBounded<Element>(text);
      if (!elem || typeof elem.id !== 'string' || !elem.id) return null;
      if (typeof elem.type !== 'string' || !elem.type) elem.type = type;
      coerceForeignShapes(elem);
      const spelling = normalizeDiskLinks(elem);
      return { elem, spelling };
    } catch {
      return null;
    }
  }

  /** Cheap .json count for a not-yet-indexed type dir (progress totals). */
  private async countPendingFiles(type: ElementType): Promise<number> {
    if (this.indexedTypes.has(type)) return 0;
    const layouts: LayoutDir[] = SPATIAL_TYPES.has(type) ? [ELEMENTS_DIR, SPATIAL_DIR] : [ELEMENTS_DIR];
    let total = 0;
    for (const layout of layouts) {
      const dir = await tryGetDir(this.requireRoot(), elementDirSegmentsIn(layout, type));
      if (!dir) continue;
      total += (await listFiles(dir)).filter(f => f.endsWith('.json')).length;
    }
    return total;
  }

  /** Link spelling for a NEW file of `type` in this folder. */
  private writeSpellingFor(type: ElementType): LinkSpelling {
    return this.bareSpellingTypes.has(type) ? 'bare' : 'atlas';
  }

  /**
   * THE ONE ELEMENT-FILE WRITE. Every element body reaches disk
   * through here so the file's own link spelling is honoured: an existing
   * file keeps the spelling it was read with, a new file takes the folder's.
   * The cache keeps the in-memory spelling; only the bytes on disk differ.
   *
   * `heldIsMade` (`createElement`): a new file that another program holds as soon as it is there is made all the same
   * (`held`, `writeJsonAtomic`). It has no stamp then, so the next look at the folder reads it, and says nothing
   * where it holds what was written.
   */
  private async writeElementFile(dir: FileSystemDirectoryHandle, filename: string, body: Element, heldIsMade = false): Promise<void> {
    const spelling = this.fileIndex.get(body.id)?.spelling ?? this.writeSpellingFor(body.type);
    let held = false;
    const stamp = await writeJsonAtomic(dir, filename, denormalizeDiskLinks(body, spelling), { onDisk: this.onDisk, ...(heldIsMade ? { held: () => { held = true; } } : {}) });
    if (held) this.fileStamps.delete(body.id); else this.fileStamps.set(body.id, { filename, ...stamp });
  }

  /**
   * A body just read from disk OUTSIDE the index pass (cache miss): bring it
   * to the in-memory spelling and record what the file used, so a later
   * write of this element does not silently change its dialect.
   */
  private adoptDiskBody(id: string, elem: Element): void {
    const entry = this.fileIndex.get(id);
    // The folder names the type when the body does not (as the index pass fills it), so the shape rules below,
    // which read the type, run on a cache-miss read too.
    if ((typeof elem.type !== 'string' || !elem.type) && entry) elem.type = entry.type;
    coerceForeignShapes(elem); // every disk read path passes here
    const spelling = normalizeDiskLinks(elem);
    if (spelling && entry && entry.spelling !== spelling) this.fileIndex.set(id, { ...entry, spelling });
  }

  /** The layout an element ACTUALLY lives in: its recorded one, else `elements/`, where every new file goes. */
  private layoutOf(id: string, type: ElementType): LayoutDir {
    return this.fileIndex.get(id)?.layout ?? ELEMENTS_DIR;
  }

  /** Directory handle for an existing element, created if the layout dir is absent. */
  private async dirForElement(id: string, type: ElementType): Promise<FileSystemDirectoryHandle> {
    // An indexed element's folder is the one its file was found in, never its body's type (conv. 201).
    const dirType = this.fileIndex.get(id)?.type ?? type;
    return getDir(this.requireRoot(), elementDirSegmentsIn(this.layoutOf(id, dirType), dirType), { onDisk: this.onDisk });
  }

  /**
   * Filename for a NEW write of (id, name): the short canonical unless another
   * file of the same type IN THE SAME LAYOUT holds it (by `foldName`: an indexed
   * element, or a file the index keeps out) — then the full-id fallback, checked
   * the same way. `{ heldBy }` when both are held (conv. 201): the caller keeps
   * the element's own file, or a create throws. Runtime stickiness for EXISTING
   * files is handled by writeElementAndRename, not here. An id with no index
   * entry is asked `elementIdFault` first: no name is ever made from a refused id.
   */
  private resolveFilename(type: ElementType, layout: LayoutDir, id: string, name: string | null | undefined): string | { heldBy: { id: string } | { file: string } } {
    if (!this.fileIndex.has(id)) assertIdNamesFile(id);
    const short = elementFilename(id, name);
    if (!this.holderOf(type, layout, short, id)) return short;
    const full = elementFilenameFullId(id, name);
    const heldBy = this.holderOf(type, layout, full, id);
    return heldBy ? { heldBy } : full;
  }

  /** The name a CREATE writes, or the create's sentence when both forms are held (conv. 201). */
  private createFilename(type: ElementType, layout: LayoutDir, id: string, name: string | null | undefined): string {
    const resolved = this.resolveFilename(type, layout, id, name);
    if (typeof resolved === 'string') return resolved;
    const other = 'id' in resolved.heldBy ? resolved.heldBy.id : resolved.heldBy.file;
    throw new PlainError(`Atlas cannot give ${quoteId(id)} a file name of its own: ${quoteId(other)} holds it.`);
  }

  /** Resolve the on-disk location for an id. Returns undefined if not indexed. */
  private indexEntry(id: string): IndexEntry | undefined {
    return this.fileIndex.get(id);
  }

  /**
   * Record a new or updated file binding. The spelling is STICKY: an entry
   * that already exists keeps the spelling its file was read with; only a
   * brand-new binding takes the folder's default for the type.
   */
  private setIndex(id: string, type: ElementType, layout: LayoutDir, filename: string): void {
    const spelling = this.fileIndex.get(id)?.spelling ?? this.writeSpellingFor(type);
    this.fileIndex.set(id, { type, layout, filename, spelling });
    // Atlas wrote this file (over an empty one, conv. 201): it is served now, not left out.
    this.otherFileStamps.delete(otherFileKey(type, layout, filename));
  }

  // ---- World meta ----

  async readWorldMeta(opts?: { strict?: boolean }): Promise<WorldMeta> {
    const meta = opts?.strict
      ? await readJsonStrict<WorldMeta>(this.requireRoot(), WORLD_META_FILE)
      : await this.readWorldMetaFile();
    if (!meta) return { ...DEFAULT_META };
    // THE NOW, UNDER EITHER SPELLING (folder-format v0.3.5, 2026-07-28).
    //
    // Canonical `schema/world.yaml` names this field `time_current`, which is
    // what atlas has always written — the deviation is keel's, which renamed
    // the column in its v1→v2 migration and never updated the standard. A
    // capture written straight from the v2 wire therefore carries
    // `time_range_current`, and its world would open here with no now at all:
    // no now-line on the charts, and a "set now time" button offering to set a
    // value the folder already holds. Measured against a real capture from
    // another implementation before this line existed.
    //
    // FILL ONLY, NEVER REWRITE. The foreign key stays exactly where it was:
    // spec v0.3.5 rules that a reader MUST NOT rewrite an existing file's key
    // spelling to the canonical one as a side effect of opening it, and
    // `writeWorldMeta` is a read-merge-write of this whole object — so
    // normalizing by DELETING the old key would silently rename a key inside
    // somebody's frozen capture on the next unrelated meta write.
    const raw = meta as WorldMeta & { time_range_current?: number | null };
    if (raw.time_current === undefined && raw.time_range_current !== undefined) {
      return { ...raw, time_current: raw.time_range_current ?? undefined };
    }
    return meta;
  }

  async writeWorldMeta(patch: Partial<WorldMeta>, opts?: { fromSync?: boolean }): Promise<WorldMeta> {
    if (!opts?.fromSync) this.assertWritable(); // engine pull-apply bypasses
    // Serialized read-merge-write: the read and the
    // write happen atomically relative to every other meta writer, so a
    // background pull-apply can never erase a concurrent user edit.
    return this.runWorldMetaOp(() => this.mergeWorldMeta(patch));
  }

  async writeWorldMetaWith(mutate: (current: WorldMeta) => Partial<WorldMeta> | null): Promise<WorldMeta | null> {
    this.assertWritable();
    return this.runWorldMetaOp(async () => {
      const patch = mutate(await this.readWorldMeta({ strict: true }));
      return patch === null ? null : this.mergeWorldMeta(patch);
    });
  }

  /** The body of a meta write; runs only inside `runWorldMetaOp`. */
  private async mergeWorldMeta(patch: Partial<WorldMeta>): Promise<WorldMeta> {
    // Strict: a world.json that exists but will not parse must stop this
    // write, or the merge below starts from nothing and the world loses its
    // id (a git conflict in world.json was one save from that).
    const born = (await readJsonStrict<WorldMeta>(this.requireRoot(), WORLD_META_FILE)) === null;
    const current = await this.readWorldMeta();
    // THE BIRTH STAMP (folder-format §4.2): a folder atlas creates
    // records the spec version it was written against. Only when no
    // world.json existed yet; a folder from another tool keeps whatever it
    // carries, absent included (opening or editing is not capturing).
    const stamp = born && patch.format_version === undefined
      ? { format_version: FOLDER_FORMAT_VERSION }
      : {};
    // THE PRODUCER LINE (§4.2, v0.3.14): taken at birth only. After that the
    // line the folder was born with stays, whoever writes (an import into
    // this world, a pull, a restore): it says who made the folder, never who
    // touched it last.
    const { producer: offered, ...rest } = patch;
    const producer = born && offered !== undefined ? { producer: offered } : {};
    // A seat's secret never reaches the folder (#104): the folder travels.
    const next: WorldMeta = withoutSeatSecret({ ...current, ...stamp, ...rest, ...producer });
    await this.writeJson(this.requireRoot(), WORLD_META_FILE, next);
    return next;
  }

  /** The file as it is on disk, or null when the folder has no world.json yet. */
  private readWorldMetaFile(): Promise<WorldMeta | null> {
    return readJson<WorldMeta>(this.requireRoot(), WORLD_META_FILE);
  }

  // ---- Elements (unified content + spatial) ----

  async listElements(type?: ElementType, opts?: ListElementsOptions): Promise<Element[]> {
    const types = type ? [type] : (ALL_ELEMENT_TYPES as readonly ElementType[]);
    // Progress plumbing: totals come from a cheap pre-count of
    // pending dirs (directory enumeration only, no parse) so the caller can
    // show "N of M" while the expensive body reads run.
    const onProgress = opts?.onProgress;
    const pending = types.filter(t => !this.indexedTypes.has(t));
    if (onProgress && pending.length > 0) {
      const counts = await Promise.all(pending.map(t => this.countPendingFiles(t)));
      const total = counts.reduce((a, b) => a + b, 0);
      let done = 0;
      onProgress(0, total);
      // Listen for every build's ticks — including builds another caller
      // already started (done can end short of total then; it's a courtesy
      // counter, the caller clears it on resolve).
      const tick = () => onProgress(++done, total);
      this.indexTick = tick;
      try {
        await Promise.all(pending.map(t => this.ensureIndexFor(t)));
      } finally {
        // Only clear our OWN listener — a concurrent progress caller may
        // have replaced it, and nulling theirs would freeze their counter
        // (2026-07-19).
        if (this.indexTick === tick) this.indexTick = null;
      }
    } else {
      await Promise.all(types.map(t => this.ensureIndexFor(t)));
    }
    // Serve from the body cache in one pass over the index, bucketed so the
    // result keeps the historical grouped-by-type order. Misses (shouldn't
    // happen; resilience only) fall back to a disk read and re-warm.
    const buckets = new Map<ElementType, Element[]>();
    for (const t of types) buckets.set(t, []);
    const misses: Array<IndexEntry & { id: string }> = [];
    for (const [id, entry] of this.fileIndex) {
      const bucket = buckets.get(entry.type);
      if (!bucket) continue;
      const body = this.bodyCache.get(id);
      if (body) bucket.push(structuredClone(body));
      else misses.push({ id, ...entry });
    }
    for (const miss of misses) {
      const dir = await tryGetDir(this.requireRoot(), elementDirSegmentsIn(miss.layout, miss.type));
      if (!dir) continue;
      const elem = await readJson<Element>(dir, miss.filename);
      if (elem) {
        this.adoptDiskBody(miss.id, elem);
        this.bodyCache.set(miss.id, elem);
        buckets.get(miss.type)!.push(structuredClone(elem));
      }
    }
    const out: Element[] = [];
    for (const t of types) out.push(...buckets.get(t)!);
    return out;
  }

  async getElement(id: string): Promise<Element | null> {
    let entry = this.indexEntry(id);
    if (!entry) {
      // Cache miss — could be a never-indexed type, or an unknown id. Warm
      // every type's index, then retry. Most read paths hit listElements
      // first so the cache is usually warm; this branch covers cold-start
      // direct getElement calls.
      for (const t of ALL_ELEMENT_TYPES) {
        if (this.indexedTypes.has(t)) continue;
        await this.ensureIndexFor(t);
        entry = this.indexEntry(id);
        if (entry) break;
      }
    }
    if (!entry) return null;
    const cached = this.bodyCache.get(id);
    if (cached) return structuredClone(cached);
    const dir = await tryGetDir(this.requireRoot(), elementDirSegmentsIn(entry.layout, entry.type));
    if (!dir) return null;
    const elem = await readJson<Element>(dir, entry.filename);
    if (!elem) {
      // File vanished out from under us — drop the stale index entry.
      this.fileIndex.delete(id);
      this.bodyCache.delete(id);
      return null;
    }
    this.adoptDiskBody(id, elem);
    this.bodyCache.set(id, elem);
    return structuredClone(elem);
  }

  /**
   * THE READ BEFORE A READ-MODIFY-WRITE: the element as it is ON
   * DISK now, not as it was cached. Every chained write path (update,
   * updateWith, the sync stamps) merges into this, so a field another tool
   * edited in the file while atlas held the world survives atlas's next
   * write to that element instead of being overwritten by the cached body.
   * Found reviewing the toolkit's in-place editing rules: the cache is
   * filled at open and atlas does not watch the folder, so before this every
   * atlas edit wrote its stale copy over an outside edit to the same
   * element. One file read per write; a file that vanished falls back to the
   * cache (the earlier behaviour), and a file that will not parse throws
   * `CorruptFileError` (conv. 99): it is never written over.
   * Seeing outside edits WITHOUT an atlas write (lists, the open element) is
   * a separate question: the reopen/revive bout.
   */
  private async readForWrite(id: string): Promise<Element | null> {
    const cached = await this.getElement(id); // warms the index; the fallback
    if (!cached) return null;
    const entry = this.indexEntry(id);
    if (!entry) return cached;
    try {
      const dir = await tryGetDir(this.requireRoot(), elementDirSegmentsIn(entry.layout, entry.type));
      // STRICT: a file that exists and will not parse (git
      // conflict markers) must stop the write. Falling back to the cache here
      // wrote atlas's copy over it, the one damaged-file case an earlier fix left open.
      const disk = dir ? await readJsonStrict<Element>(dir, entry.filename) : null;
      if (!disk || disk.id !== id) return cached;
      // Same fill as the scan: a foreign writer may omit `type`.
      if (typeof disk.type !== 'string' || !disk.type) disk.type = entry.type;
      this.adoptDiskBody(id, disk);
      // Someone else changed the file since Atlas last served it: the next
      // live-folder pass says so, since no stat will show it now.
      const before = this.bodyCache.get(id);
      if (before && !this.pendingAdoptions.has(id) && !sameContentIgnoringStamps(before, disk)) {
        this.pendingAdoptions.set(id, structuredClone(before));
      }
      this.bodyCache.set(id, disk);
      return structuredClone(disk);
    } catch (err) {
      if (err instanceof CorruptFileError) throw err;
      return cached;
    }
  }

  async createElement(type: ElementType, data: Partial<Element>, opts: { heldIsMade?: boolean } = {}): Promise<Element> {
    this.assertWritable();
    const id = (data.id as string) ?? newElementId();
    assertIdNamesFile(id); // before any handle (conv. 201)
    // ONE ELEMENT, ONE PIN, ONE MAP. Guarded HERE and not in
    // `createPin`, because the import applier bypasses that wrapper. Reads
    // the in-memory bodies rather than re-listing: a positive match is proof
    // the duplicate exists, so this cannot reject a legitimate create, and an
    // incomplete corpus merely under-fires (today's behaviour).
    if (type === 'pin') {
      const dupe = findDuplicatePin(data as Partial<Pin>, this.bodyCache.values(), id);
      if (dupe) {
        throw new DuplicatePinError(dupe.id);
      }
    }
    // created_at is stamped locally at birth from the SAME instant as
    // local_updated_at, so "never edited since creation" is a plain equality
    // check (home's Created/Edit verb). It never reaches the wire (the
    // adapter strips server-managed fields) and a pull's server value
    // overwrites it — locally true until the server has a truer one.
    const now = this.clock();
    const elem: Element = {
      created_at: now,
      ...data,
      id,
      type,
      name: (data.name as string) ?? '',
      local_updated_at: now,
    };
    await this.ensureIndexFor(type);
    // In the id's chain: a live-folder pass that finds
    // the new file between its write and its index entry waits for both.
    return this.writeChain.run(id, async () => {
      const layout = ELEMENTS_DIR;
      const filename = this.createFilename(type, layout, id, elem.name);
      const dir = await getDir(this.requireRoot(), elementDirSegmentsIn(layout, type), { onDisk: this.onDisk });
      await this.writeElementFile(dir, filename, elem, opts.heldIsMade === true);
      this.setIndex(id, type, layout, filename);
      this.cacheSet(elem);
      return elem;
    });
  }

  async createElementVerbatim(
    type: ElementType,
    body: Element,
    opts?: { bindingFrom?: string },
  ): Promise<{ created: boolean; element: Element }> {
    this.assertWritable();
    const id = body.id;
    assertIdNamesFile(id); // before any handle (conv. 201)
    await this.ensureIndexFor(type);
    return this.writeChain.run(id, async () => {
      // Recovery reruns this step: a present file is a complete one (atomic
      // writes), so it is never rewritten and never loses a baseline it got.
      const existing = await this.getElement(id);
      if (existing) return { created: false, element: existing };
      const now = this.clock();
      const { server_updated_at: _drop, ...rest } = body;
      const elem: Element = standsOn({
        ...rest,
        created_at: body.created_at ?? now,
        id,
        type,
        name: body.name ?? '',
        local_updated_at: now,
      }, undefined);
      // The old element's binding: same directory layout, same link spelling,
      // so a re-key in someone else's folder changes names, not dialect.
      const from = opts?.bindingFrom ? this.fileIndex.get(opts.bindingFrom) : undefined;
      const inherit = !!from && from.type === type;
      const layout = inherit ? from!.layout : ELEMENTS_DIR;
      const spelling = inherit ? from!.spelling : this.writeSpellingFor(type);
      const filename = this.createFilename(type, layout, id, elem.name);
      const dir = await getDir(this.requireRoot(), elementDirSegmentsIn(layout, type), { onDisk: this.onDisk });
      const stamp = await this.writeJson(dir, filename, denormalizeDiskLinks(elem, spelling));
      this.fileStamps.set(id, { filename, ...stamp });
      this.fileIndex.set(id, { type, layout, filename, spelling });
      this.otherFileStamps.delete(otherFileKey(type, layout, filename));
      this.cacheSet(elem);
      return { created: true, element: structuredClone(elem) };
    });
  }

  async updateElement(id: string, patch: Partial<Element>): Promise<Element> {
    this.assertWritable();
    // Per-id serialization (convention #79): two concurrent updates to the
    // same element race the read-merge-write below — the second call's read
    // predates the first call's write, silently reverting its fields.
    return this.writeChain.run(id, () => this.updateElementUnchained(id, patch));
  }

  async updateElementWith(
    id: string,
    mutate: (existing: Element) => Partial<Element> | null,
  ): Promise<Element | null> {
    this.assertWritable();
    // Same chain as updateElement; the read happens INSIDE the lock so the
    // mutate callback always sees the latest committed state (no TOCTOU).
    return this.writeChain.run(id, async () => {
      const existing = await this.readForWrite(id);
      if (!existing) return null;
      // keel's stub is left as it is: never changed here, never thrown on (the rekey kernel calls this).
      if (isKnownOf(existing)) return existing;
      const patch = mutate(existing);
      if (patch === null || Object.keys(patch).length === 0) return existing;
      return this.applyPatchUnchained(existing, patch);
    });
  }

  private async updateElementUnchained(id: string, patch: Partial<Element>): Promise<Element> {
    const existing = await this.readForWrite(id);
    if (!existing) throw new Error(`element ${id} not found`);
    // keel's stub is never changed here (conv. 155, I5).
    if (isKnownOf(existing)) throw new PlainError(KNOWN_OF_REFUSAL);
    return this.applyPatchUnchained(existing, patch);
  }

  private async applyPatchUnchained(existing: Element, patch: Partial<Element>): Promise<Element> {
    const next = editedBody(existing, patch, this.clock());
    await this.writeElementAndRename(existing.type, existing.id, next);
    return next;
  }

  /**
   * Write an element body, renaming the file only when the name (and
   * therefore the slug) genuinely changed since the last write.
   *
   * STICKY RULE (2026-07-03): the file keeps its current name
   * whenever that name is any valid form for the NEW name, compared
   * case-insensitively. This covers three hazards at once: (a) name
   * unchanged — plain overwrite; (b) a foreign case-variant of a valid form —
   * on a case-folding filesystem (NTFS/APFS) the lowercase twin IS the same
   * physical entry, so write-new + delete-old would delete the file just
   * written; (c) a full-id fallback file whose tail collision has since
   * cleared — body-only edits must not churn it (filenames never change
   * because a sibling vanished; convergence is the open-time tidy's job).
   */
  private async writeElementAndRename(
    type: ElementType,
    id: string,
    next: Element,
  ): Promise<void> {
    // An existing element is rewritten WHERE IT LIVES — a map found in a
    // legacy `spatial/` folder stays there rather than silently migrating to
    // `elements/` on its next edit. Only a brand-new element uses the world's
    // write layout.
    const entry = this.indexEntry(id);
    // A PINNED element (conv. 201) is saved into the file it was read from and keeps that name,
    // whatever its new name: no name is ever made from its id. So is an element with a second
    // copy in the world (shadowed): renamed, its served file could sort after the copy, and the
    // next open would serve the copy, not the edit just saved.
    if (entry && (isPinnedId(id) || this.shadowedIds.has(id))) {
      const dir = await getDir(this.requireRoot(), elementDirSegmentsIn(entry.layout, entry.type), { onDisk: this.onDisk });
      await this.writeElementFile(dir, entry.filename, next);
      this.setIndex(id, entry.type, entry.layout, entry.filename);
      this.cacheSet(next);
      return;
    }
    // NO INDEX ENTRY MEANS A CREATE (conv. 201; a pull of a record not yet here): one name,
    // chosen against every file the folder holds, written alone; nothing is removed. It once
    // wrote a made-up `<id>.json` first and then removed it, over a file of that name.
    if (!entry) {
      const filename = this.createFilename(type, ELEMENTS_DIR, id, next.name);
      const dir = await getDir(this.requireRoot(), elementDirSegmentsIn(ELEMENTS_DIR, type), { onDisk: this.onDisk });
      await this.writeElementFile(dir, filename, next);
      this.setIndex(id, type, ELEMENTS_DIR, filename);
      this.cacheSet(next);
      return;
    }
    // The FOLDER the file was found in, never the type its body declares (conv. 201, conv. 14:
    // a body saying "location" inside elements/character/ is written and renamed there).
    const layout = entry.layout;
    const dirType = entry.type;
    const dir = await getDir(this.requireRoot(), elementDirSegmentsIn(layout, dirType), { onDisk: this.onDisk });
    const currentFilename = entry.filename;
    if (validElementFilenames(id, next.name).some(f => sameFsName(f, currentFilename))) {
      await this.writeElementFile(dir, currentFilename, next);
      this.setIndex(id, dirType, layout, currentFilename);
      this.cacheSet(next);
      return;
    }
    // Both forms held by other files (conv. 201): the element keeps the file it has.
    const resolved = this.resolveFilename(dirType, layout, id, next.name);
    if (typeof resolved !== 'string') {
      await this.writeElementFile(dir, currentFilename, next);
      this.setIndex(id, dirType, layout, currentFilename);
      this.cacheSet(next);
      return;
    }
    // Name genuinely changed: the new body goes into the CURRENT file first, then the new name gets
    // the same body, then the old file goes. resolveFilename outputs are valid forms and lc-equality
    // with the current name was excluded above, so old and new are DISTINCT physical entries even on
    // case-folding filesystems. A crash at any step leaves either one file with the new body (the
    // open-time tidy renames it) or two files with the same body (the dedupe drops one, whichever
    // order serves): never two different bodies, so the format's first-by-name rule can never serve
    // the version from before the edit.
    const newFilename = resolved;
    await this.writeElementFile(dir, currentFilename, next);
    await this.writeElementFile(dir, newFilename, next);
    this.setIndex(id, dirType, layout, newFilename);
    this.cacheSet(next);
    await removeFile(dir, currentFilename).catch(err => {
      console.warn(`[fs-folder-store] rename: failed to remove old file ${currentFilename}`, err);
    });
  }

  async findDependents(id: string): Promise<Element[]> {
    const target = await this.getElement(id);
    if (!target) return [];
    if (target.type === 'pin' || target.type === 'marker') return [];
    if (target.type === 'zone') {
      // Markers carry the zone relationship; the zone has no children otherwise.
      const markers = (await this.listElements('marker')) as Array<Element & { zone_id?: string }>;
      return markers.filter(m => m.zone_id === id);
    }
    if (target.type === 'map') {
      // Pins + markers carry map_id. Zones do NOT (see DESIGN_ZONES.md §1):
      // a zone whose only markers were on the deleted map becomes "orphan"
      // metadata, preserved for potential re-acquisition of geometry.
      const out: Element[] = [];
      for (const t of ['pin', 'marker'] as const) {
        const list = (await this.listElements(t)) as Array<Element & { map_id?: string }>;
        for (const e of list) if (e.map_id === id) out.push(e);
      }
      return out;
    }
    if (target.type === 'narrative') {
      // Narratives form a parent_narrative chain (writing tree). Deleting a
      // book/chapter must cascade-delete its descendant narratives too —
      // otherwise children become orphaned with a dangling parent_narrative
      // FK and re-surface as loose roots in the writing tree. Plus pins.
      const allNarratives = (await this.listElements('narrative')) as Array<Element & { parent_narrative?: string }>;
      const descendantIds = new Set<string>();
      const queue: string[] = [id];
      while (queue.length > 0) {
        const cur = queue.shift()!;
        for (const n of allNarratives) {
          if (n.parent_narrative === cur && n.id !== id && !descendantIds.has(n.id)) {
            descendantIds.add(n.id);
            queue.push(n.id);
          }
        }
      }
      const descendants = allNarratives.filter(n => descendantIds.has(n.id));
      const pins = (await this.listElements('pin')) as Array<Element & { element_id?: string }>;
      const targetIds = new Set([id, ...descendantIds]);
      const pinsForCascade = pins.filter(p => p.element_id != null && targetIds.has(p.element_id));
      return [...descendants, ...pinsForCascade];
    }
    // Content element: pins that reference it
    const pins = (await this.listElements('pin')) as Array<Element & { element_id?: string }>;
    return pins.filter(p => p.element_id === id);
  }

  async deleteElement(id: string, opts: { cascade?: boolean; silent?: boolean } = {}): Promise<{ tombstones: Tombstone[] }> {
    // Silent deletes are the ENGINE's channel (server-side deletes applying
    // locally) — they bypass the view-only guard; UI deletes never pass silent.
    if (!opts.silent) this.assertWritable();
    if (!opts.silent && this.rekeyPendingIds.has(id)) throw new RekeyPendingError();
    if (!opts.silent && isKnownOf(await this.getElement(id))) throw new PlainError(KNOWN_OF_REFUSAL);
    // Same chain as updateElement: an in-flight update to this id lands (or
    // fails) before the file disappears — no "element not found" tail errors.
    const result = await this.writeChain.run(id, () => this.deleteElementUnchained(id, opts));
    // Links to what just died are removed from every other element, as keel
    // does (`store/scrub-links.ts`). Outside the target's slot: each
    // referrer goes through its own chain. Silent deletes are the engine's
    // and Route 2's channel (the server already scrubbed, or the id is being
    // swapped), so they never scrub.
    if (!opts.silent) await scrubReferrers(this, new Set(result.tombstones.map(t => t.id)));
    return result;
  }

  async deleteSilentlyIfUnchanged(
    id: string, expected: { local_updated_at: string | null; server_updated_at: string | null },
  ): Promise<boolean> {
    return this.writeChain.run(id, async () => {
      // The file AS IT IS ON DISK, as in applyServerRecordIfUnchanged: an
      // outside edit with a fresh stamp keeps the file. Both stamps: a Keep
      // clears `server_updated_at` and leaves the edit time alone.
      const current = await this.readForWrite(id);
      if ((current?.local_updated_at ?? null) !== expected.local_updated_at) return false;
      if (current && (current.server_updated_at ?? null) !== expected.server_updated_at) return false;
      if (current) await this.deleteElementUnchained(id, { silent: true });
      return true;
    });
  }

  private async deleteElementUnchained(id: string, opts: { cascade?: boolean; silent?: boolean } = {}): Promise<{ tombstones: Tombstone[] }> {
    const silent = opts.silent ?? false;
    const cascade = silent ? false : (opts.cascade ?? true);
    const existing = await this.getElement(id);
    if (!existing) return { tombstones: [] };

    const written: Tombstone[] = [];
    if (cascade) {
      const deps = await this.findDependents(id);
      for (const dep of deps) {
        const tomb: Tombstone = { id: dep.id, type: dep.type, deleted_at: this.clock() };
        // EACH DEPENDENT GOES THROUGH ITS OWN WRITE CHAIN.
        //
        // `deleteElement` serializes on the TARGET's id only. The cascade used
        // to unlink descendants directly from inside that slot, and
        // `PerIdWriteChain` is per-id by design ("operations on DIFFERENT
        // elements stay concurrent"), so a concurrent `updateElement(dep.id)`
        // was NOT serialized against that dependent's deletion.
        //
        // The interleaving that loses data: the update's read resolves before
        // `unlinkElement(dep)` removes the file, and its `writeJsonAtomic`
        // lands after — RECREATING the file and restoring it to `fileIndex`
        // and `bodyCache`, while the tombstone is already logged. The next
        // sync round then pushes a DELETE for an element that still exists
        // locally: permanent divergence, and atlas has no undo.
        //
        // Realistic trigger: the writing workspace flushes a debounced save
        // for the narrative you just switched away from (`flushPendingSave` is
        // fired-and-forgotten on switch and unmount), and a subtree delete
        // lands in that window. Found by an integration review — the
        // keeper had noticed the bypass and moved on without following it.
        //
        // The guard below matters: we are already INSIDE `run(id, ...)`, so
        // re-entering the same id would await our own tail and deadlock.
        // `findDependents` never returns the target today; this keeps that
        // from becoming a silent hang if it ever does.
        const unlinkDep = async (): Promise<void> => {
          await this.appendTombstone(tomb);
          await this.unlinkElement(dep);
        };
        if (dep.id === id) await unlinkDep();
        else await this.writeChain.run(dep.id, unlinkDep);
        written.push(tomb);
      }
    }
    if (!silent) {
      const primary: Tombstone = { id, type: existing.type, deleted_at: this.clock() };
      await this.appendTombstone(primary);
      written.push(primary);
    }
    await this.unlinkElement(existing);
    return { tombstones: written };
  }

  private async unlinkElement(elem: Element): Promise<void> {
    const entry = this.indexEntry(elem.id);
    // The DIRECTORY the file was found in, never the type its body declares:
    // a body saying "location" inside elements/character/ used to be "deleted"
    // from elements/location/ (not found = success) and came back on the next
    // open.
    // No entry: no file is known to be this element's, and a name made up from its id could be
    // another's (a tail twin), so nothing is removed (conv. 201).
    if (!entry) return;
    const dir = await tryGetDir(this.requireRoot(), elementDirSegmentsIn(entry.layout, entry.type));
    if (!dir) return;
    await removeFile(dir, entry.filename);
    this.fileIndex.delete(elem.id);
    this.fileStamps.delete(elem.id);
    this.bodyCache.delete(elem.id);
  }

  /** An element's own file, or (no index entry) the name its id makes, asked `elementIdFault` first (conv. 201). */
  private fileOrMadeName(id: string, name: string | null | undefined): string {
    const entry = this.indexEntry(id);
    if (entry) return entry.filename;
    assertIdNamesFile(id);
    return elementFilename(id, name);
  }

  // ---- Spatial wrappers (typed accessors over the unified element store) ----

  async listMaps(): Promise<WorldMap[]> { return (await this.listElements('map')) as WorldMap[]; }
  async getMap(id: string): Promise<WorldMap | null> { return (await this.getElement(id)) as WorldMap | null; }
  async createMap(data: Partial<WorldMap>): Promise<WorldMap> { return (await this.createElement('map', data)) as WorldMap; }
  async updateMap(id: string, patch: Partial<WorldMap>): Promise<WorldMap> { return (await this.updateElement(id, patch)) as WorldMap; }
  async deleteMap(id: string, opts?: { cascade?: boolean }) { return this.deleteElement(id, opts); }

  async listPins(mapId?: string): Promise<Pin[]> {
    const all = (await this.listElements('pin')) as Pin[];
    return mapId ? all.filter(p => p.map_id === mapId) : all;
  }
  async getPin(id: string): Promise<Pin | null> { return (await this.getElement(id)) as Pin | null; }
  async createPin(data: Partial<Pin>): Promise<Pin> { return (await this.createElement('pin', data)) as Pin; }
  async updatePin(id: string, patch: Partial<Pin>): Promise<Pin> { return (await this.updateElement(id, patch)) as Pin; }
  async deletePin(id: string) { return this.deleteElement(id); }

  async listZones(): Promise<Zone[]> {
    return (await this.listElements('zone')) as Zone[];
  }
  async getZone(id: string): Promise<Zone | null> { return (await this.getElement(id)) as Zone | null; }
  async createZone(data: Partial<Zone>): Promise<Zone> { return (await this.createElement('zone', data)) as Zone; }
  async updateZone(id: string, patch: Partial<Zone>): Promise<Zone> { return (await this.updateElement(id, patch)) as Zone; }
  async deleteZone(id: string) { return this.deleteElement(id); }

  async listMarkers(filter?: { mapId?: string; zoneId?: string }): Promise<Marker[]> {
    const all = (await this.listElements('marker')) as Marker[];
    if (!filter) return all;
    return all.filter(m =>
      (filter.mapId === undefined || m.map_id === filter.mapId) &&
      (filter.zoneId === undefined || m.zone_id === filter.zoneId),
    );
  }
  async getMarker(id: string): Promise<Marker | null> { return (await this.getElement(id)) as Marker | null; }
  async createMarker(data: Partial<Marker>): Promise<Marker> { return (await this.createElement('marker', data)) as Marker; }
  async updateMarker(id: string, patch: Partial<Marker>): Promise<Marker> { return (await this.updateElement(id, patch)) as Marker; }
  async deleteMarker(id: string) { return this.deleteElement(id); }

  // ---- Media ----

  async addMedia(elementId: string, file: File, folder = 'default'): Promise<MediaItem> {
    this.assertWritable();
    // The id is a folder name here: refused up front, before any handle (conv. 201).
    const why = elementIdFault(elementId);
    if (why !== null) throw new PlainError(`Atlas cannot keep files for the element whose id is ${quoteId(elementId)}: ${why}.`);
    const mediaRoot = await getDir(this.requireRoot(), [MEDIA_DIR, elementId, folder], { onDisk: this.onDisk });
    const id = newId();
    // Use the original filename to keep the folder browsable; collisions get suffixed.
    let filename = file.name;
    // A note left without its file holds that name too: a second note of it would say the new file is two people's.
    const existingNames = [...await listFiles(mediaRoot), ...await namesInNotes(mediaRoot)];
    // One name by `foldName`, as a case-folding disk sees it (conv. 201): `Photo.PNG` beside `photo.png`.
    if (existingNames.some(n => foldName(n) === foldName(filename))) {
      const dot = filename.lastIndexOf('.');
      const stem = dot >= 0 ? filename.slice(0, dot) : filename;
      const ext = dot >= 0 ? filename.slice(dot) : '';
      filename = `${stem}-${id.slice(0, 8)}${ext}`;
    }
    const fh = await createdOnDisk(() => mediaRoot.getFileHandle(filename, { create: true }), this.onDisk);
    const writer = await openWritable(fh, { onDisk: this.onDisk });
    await writer.write(file);
    await writer.close();

    const item: MediaItem = {
      id,
      element_id: elementId,
      folder,
      filename,
      mime: file.type,
      size_bytes: file.size,
      added_at: this.clock(),
    };
    // Sidecar metadata so we don't have to re-stat every file to enumerate items.
    const metaName = `${id}.meta.json`;
    this.mediaUnnamedYet.add(id);
    await this.writeJson(mediaRoot, metaName, item);
    return item;
  }

  async listMedia(elementId: string): Promise<MediaItem[]> {
    const elementDir = await this.mediaDirOf(elementId);
    if (!elementDir) return [];
    const out: MediaItem[] = [];
    // scan folder/* for *.meta.json
    // @ts-expect-error — values() is FS Access API, not in lib.dom
    for await (const folderEntry of elementDir.values()) {
      if (folderEntry.kind !== 'directory') continue;
      const folderHandle = folderEntry as FileSystemDirectoryHandle;
      const files = await listFiles(folderHandle);
      for (const name of files) {
        if (!name.endsWith('.meta.json')) continue;
        const item = await readJson<MediaItem>(folderHandle, name);
        if (item) out.push(item);
      }
    }
    return out;
  }

  async getMediaBlob(mediaId: string): Promise<Blob | null> {
    // Scan element folders for a matching meta sidecar, then return the blob.
    const mediaRoot = await tryGetDir(this.requireRoot(), [MEDIA_DIR]);
    if (!mediaRoot) return null;
    // @ts-expect-error — values()
    for await (const elementEntry of mediaRoot.values()) {
      if (elementEntry.kind !== 'directory') continue;
      const elementDir = elementEntry as FileSystemDirectoryHandle;
      // @ts-expect-error — values()
      for await (const folderEntry of elementDir.values()) {
        if (folderEntry.kind !== 'directory') continue;
        const folderHandle = folderEntry as FileSystemDirectoryHandle;
        const meta = await readJson<MediaItem>(folderHandle, `${mediaId}.meta.json`);
        if (!meta) continue;
        try {
          const fh = await folderHandle.getFileHandle(meta.filename);
          return await fh.getFile();
        } catch (err) {
          if (isNotFound(err)) return null;
          throw err;
        }
      }
    }
    return null;
  }

  async listUnusedMedia(elementId?: string): Promise<MediaItem[]> {
    const inUse = await this.mediaInUse();
    const mediaRoot = inUse && await tryGetDir(this.requireRoot(), [MEDIA_DIR]);
    return mediaRoot ? unusedIn(mediaRoot, inUse, elementId) : [];
  }

  async removeUnusedMedia(elementId: string, mediaId: string): Promise<boolean> {
    this.assertWritable();
    // In the element's own chain: a write that names this picture is either seen here or comes after.
    return this.writeChain.run(elementId, async () => {
      // From the disk, so that what another tool wrote counts; a file that will not parse stops this.
      await this.readForWrite(elementId);
      const inUse = await this.mediaInUse();
      const mediaRoot = inUse && await tryGetDir(this.requireRoot(), [MEDIA_DIR]);
      return mediaRoot && !inUse(mediaId) ? removeUnusedFrom(mediaRoot, elementId, mediaId) : false;
    });
  }

  /**
   * Which pictures an element names, or is about to (put here in this session, its element not written yet), or a copy
   * set aside names. Null while that can't be told: a file Atlas does not serve may name any of them, be it one that
   * can't be read, a second copy, one whose id another type has too, or a `.JSON`.
   */
  private async mediaInUse(): Promise<((mediaId: string) => boolean) | null> {
    await this.listElements();
    if (this.otherFileStamps.size > 0 || this.unreadJsonNames.size > 0 || this.shadowedIds.size > 0 || this.idsInTwoTypes.size > 0) return null;
    const named = new Set<string>();
    for (const body of this.bodyCache.values()) {
      const media = (body as { image_media_id?: unknown }).image_media_id;
      if (typeof media === 'string') named.add(foldName(media));
    }
    const aside = await this.quarantinedTexts();
    return id => named.has(foldName(id)) || this.mediaUnnamedYet.has(id) || aside.some(t => t.includes(id));
  }

  /** The files set aside in `.atlas/quarantine/<type>/`, as text: a copy somebody may still want back. */
  private async quarantinedTexts(): Promise<string[]> {
    const root = await tryGetDir(this.requireRoot(), [ATLAS_INTERNAL_DIR, 'quarantine']);
    if (!root) return [];
    const out: string[] = [];
    // @ts-expect-error — values() is FS Access API, not in lib.dom
    for await (const type of root.values()) {
      if (type.kind !== 'directory') continue;
      for (const name of await listFiles(type as FileSystemDirectoryHandle)) out.push(await (await (await (type as FileSystemDirectoryHandle).getFileHandle(name)).getFile()).text());
    }
    return out;
  }

  async copyMediaDir(fromElementId: string, toElementId: string): Promise<number> {
    this.assertWritable();
    const fromDir = await this.mediaDirOf(fromElementId);
    if (!fromDir) return 0;
    // EVERYTHING under media/<from>/, at any depth: the
    // old directory is removed whole afterwards, so a file this copy skips is
    // a file deleted. Atlas writes media/<id>/<folder>/<file>, but a copied
    // or imported folder may hold loose files or deeper folders. The one
    // exception is another element's: on a case-folding disk an id that folds
    // to <from> shares the folder, its sidecars name it, and its files are
    // neither copied nor removed (`removeMediaDir`; 1.125.55, conv. 201).
    const copyTree = async (src: FileSystemDirectoryHandle, destPath: string[]): Promise<number> => {
      const dest = await getDir(this.requireRoot(), destPath, { onDisk: this.onDisk });
      const files: string[] = [];
      const dirs: FileSystemDirectoryHandle[] = [];
      // @ts-expect-error — values() is FS Access API, not in lib.dom
      for await (const entry of src.values()) {
        if (entry.kind === 'directory') dirs.push(entry as FileSystemDirectoryHandle);
        else if (!entry.name.endsWith('.tmp')) files.push(entry.name);
      }
      let n = 0;
      const others = await othersInFolder(src, files, fromElementId);
      // Blobs before sidecars: `getMediaBlob` gives up on the
      // first sidecar whose blob is missing, so a sidecar never lands first.
      const sidecar = (name: string) => name.endsWith('.meta.json');
      for (const name of [...files.filter(f => !sidecar(f)), ...files.filter(sidecar)]) {
        if (others.has(foldName(name))) continue;
        const file = await (await src.getFileHandle(name)).getFile();
        if (sidecar(name)) {
          let item: MediaItem | null = null;
          try { item = JSON.parse(await file.text()) as MediaItem; } catch { item = null; }
          if (item && typeof item === 'object') {
            await this.writeJson(dest, name, { ...item, element_id: toElementId });
            n++;
            continue;
          }
          // A sidecar that will not parse is copied byte for byte, never dropped.
        }
        const writer = await openWritable(await createdOnDisk(() => dest.getFileHandle(name, { create: true }), this.onDisk), { onDisk: this.onDisk });
        await writer.write(file);
        await writer.close();
        n++;
      }
      for (const d of dirs) n += await copyTree(d, [...destPath, d.name]);
      return n;
    };
    return copyTree(fromDir, [MEDIA_DIR, toElementId]);
  }

  hasShadowCopy(id: string): boolean {
    return this.shadowedIds.has(id);
  }

  async removeMediaDir(elementId: string): Promise<void> {
    this.assertWritable();
    // A lone surrogate is converted, not refused: the folder the browser found would be another id's (conv. 201).
    if (!isWellFormedId(elementId)) return;
    const mediaRoot = await tryGetDir(this.requireRoot(), [MEDIA_DIR]);
    if (!mediaRoot) return;
    // Shared with an id that folds to this one (a case-folding disk): only this
    // element's own files go, its sidecars first, then the blobs they name (1.125.55).
    const own = await this.mediaDirOf(elementId);
    if (own && await holdsOthers(own, elementId)) { await removeOwnMedia(own, elementId); return; }
    try {
      await mediaRoot.removeEntry(elementId, { recursive: true });
    } catch (err) {
      // For an id that cannot name a file, any error is no folder here: giving up keeps the files (conv. 201).
      if (!isNotFound(err) && !isRefusedName(err, elementId, true)) throw err;
    }
  }

  /**
   * `media/<id>/`, or null when there is none. Asked even for an id that cannot name a
   * new file (conv. 201): one refused only for Windows (`con`) names a legal folder on
   * mac and Linux, which an older Atlas made, and the browser's refusal of the name
   * (a TypeError) reads as no folder.
   */
  private async mediaDirOf(elementId: string): Promise<FileSystemDirectoryHandle | null> {
    // A lone surrogate is converted, not refused: the folder found would be another id's (conv. 201).
    if (!isWellFormedId(elementId)) return null;
    try {
      return await tryGetDir(this.requireRoot(), [MEDIA_DIR, elementId]);
    } catch (err) {
      // Only the browser's refusal of the name (or not found, which `tryGetDir` reads) is no folder:
      // any other error throws, so a re-key keeps its journal and recovery retries the copy.
      if (isRefusedName(err, elementId)) return null;
      throw err;
    }
  }

  async readRekeyJournal(): Promise<RekeyJournal | null> {
    const atlasDir = await getDir(this.requireRoot(), [ATLAS_INTERNAL_DIR], { onDisk: this.onDisk });
    const journal = await readJsonStrict<RekeyJournal>(atlasDir, REKEY_JOURNAL_FILE);
    this.rekeyPendingIds = journalIds(journal);
    return journal;
  }

  async writeRekeyJournal(journal: RekeyJournal): Promise<void> {
    this.assertWritable();
    const atlasDir = await getDir(this.requireRoot(), [ATLAS_INTERNAL_DIR], { onDisk: this.onDisk });
    await this.atlasFileChain.run(REKEY_JOURNAL_FILE, () => this.writeJson(atlasDir, REKEY_JOURNAL_FILE, journal));
    this.rekeyPendingIds = journalIds(journal);
  }

  async clearRekeyJournal(): Promise<void> {
    const atlasDir = await getDir(this.requireRoot(), [ATLAS_INTERNAL_DIR], { onDisk: this.onDisk });
    await this.atlasFileChain.run(REKEY_JOURNAL_FILE, () => removeFile(atlasDir, REKEY_JOURNAL_FILE));
    this.rekeyPendingIds = new Set();
  }

  async hasRekeyJournal(): Promise<boolean> {
    const atlasDir = await tryGetDir(this.requireRoot(), [ATLAS_INTERNAL_DIR]);
    if (!atlasDir) return false;
    try {
      await atlasDir.getFileHandle(REKEY_JOURNAL_FILE);
      return true;
    } catch (err) {
      if (isNotFound(err)) return false;
      throw err;
    }
  }

  // ---- Sync-relevant reads ----

  async listLocallyChangedSince(baseline: string | null): Promise<Element[]> {
    const all = await this.listElements();
    return all.filter(elem => {
      if (isKnownOf(elem)) return false; // keel's stub never waits to be sent (conv. 155, I4)
      if (!elem.server_updated_at) return true;
      if (isBaselineUnknown(elem)) return true; // no record of what OnlyWorlds held: changed (conv. 192)
      // By instant; an absent or unreadable stamp reads as changed (conv. 190, R3).
      return editedSince(elem.local_updated_at, baseline ?? elem.server_updated_at);
    });
  }

  async listTombstonesSince(baseline: string | null): Promise<Tombstone[]> {
    const all = await this.readTombstoneList();
    if (baseline === null) return all;
    return all.filter(t => editedSince(t.deleted_at, baseline));
  }

  async clearTombstone(id: string): Promise<void> {
    return this.runTombstoneOp(async () => {
      const all = await this.readTombstoneList();
      const next = all.filter(t => t.id !== id);
      await this.writeTombstoneList(next);
    });
  }

  async readSyncState(): Promise<SyncState> {
    const atlasDir = await getDir(this.requireRoot(), [ATLAS_INTERNAL_DIR], { onDisk: this.onDisk });
    const state = await readJson<SyncState>(atlasDir, SYNC_STATE_FILE);
    return state ?? { ...DEFAULT_SYNC_STATE };
  }

  async writeSyncState(patch: Partial<SyncState>): Promise<SyncState> {
    return this.updateSyncState(() => patch);
  }

  async updateSyncState(mutate: (current: SyncState) => Partial<SyncState>): Promise<SyncState> {
    return this.runSyncStateOp(async () => {
      // Strict on the write path: merging into a corrupt file's null
      // would reset the cursor, conflicts and pending server deletes.
      const atlasDirR = await getDir(this.requireRoot(), [ATLAS_INTERNAL_DIR], { onDisk: this.onDisk });
      const current = (await readJsonStrict<SyncState>(atlasDirR, SYNC_STATE_FILE)) ?? { ...DEFAULT_SYNC_STATE };
      const next: SyncState = { ...current, ...mutate(current) };
      const atlasDir = await getDir(this.requireRoot(), [ATLAS_INTERNAL_DIR], { onDisk: this.onDisk });
      await this.writeJson(atlasDir, SYNC_STATE_FILE, next);
      return next;
    });
  }

  async readCharts(): Promise<ChartConfig[]> {
    const atlasDir = await getDir(this.requireRoot(), [ATLAS_INTERNAL_DIR], { onDisk: this.onDisk });
    const payload = await readJson<{ charts: ChartConfig[] }>(atlasDir, CHARTS_FILE);
    return payload?.charts ?? [];
  }

  async writeCharts(charts: ChartConfig[]): Promise<void> {
    this.assertWritable();
    const atlasDir = await getDir(this.requireRoot(), [ATLAS_INTERNAL_DIR], { onDisk: this.onDisk });
    await this.atlasFileChain.run(CHARTS_FILE, async () => {
      // The caller's list came from a tolerant read; a corrupt file read as
      // "no charts" must not be replaced by it.
      await readJsonStrict(atlasDir, CHARTS_FILE);
      await this.writeJson(atlasDir, CHARTS_FILE, { charts });
    });
  }

  async readStyles(): Promise<WorldStyles> {
    const atlasDir = await getDir(this.requireRoot(), [ATLAS_INTERNAL_DIR], { onDisk: this.onDisk });
    return parseWorldStyles(await readJson<unknown>(atlasDir, STYLES_FILE));
  }

  async writeStyles(styles: WorldStyles): Promise<void> {
    this.assertWritable();
    const atlasDir = await getDir(this.requireRoot(), [ATLAS_INTERNAL_DIR], { onDisk: this.onDisk });
    await this.atlasFileChain.run(STYLES_FILE, async () => {
      // Same guard as writeCharts: never replace a file we could not read.
      await readJsonStrict(atlasDir, STYLES_FILE);
      await this.writeJson(atlasDir, STYLES_FILE, styles);
    });
  }

  async readWorldPrefs(): Promise<Record<string, unknown> | null> {
    const atlasDir = await tryGetDir(this.requireRoot(), [ATLAS_INTERNAL_DIR]);
    if (!atlasDir) return null;
    const raw = await readJsonStrict<unknown>(atlasDir, WORLD_PREFS_FILE);
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : null;
  }

  async writeWorldPrefs(prefs: Record<string, unknown>): Promise<void> {
    this.assertWritable();
    const atlasDir = await getDir(this.requireRoot(), [ATLAS_INTERNAL_DIR], { onDisk: this.onDisk });
    await this.atlasFileChain.run(WORLD_PREFS_FILE, async () => {
      await readJsonStrict(atlasDir, WORLD_PREFS_FILE); // never replace a file we could not read
      await this.writeJson(atlasDir, WORLD_PREFS_FILE, prefs);
    });
  }

  /**
   * Move a file out of the element folders into `.atlas/quarantine/<type>/`,
   * keeping its name (numbered if taken). The body is re-serialised, not
   * byte-copied: the content is what matters and the original was valid JSON.
   */
  private async quarantineFile(dir: FileSystemDirectoryHandle, filename: string, body: Element, type: ElementType): Promise<void> {
    if (!this.root) return;
    const qdir = await getDir(this.root, [ATLAS_INTERNAL_DIR, 'quarantine', type], { onDisk: this.onDisk });
    let name = filename;
    for (let n = 2; await qdir.getFileHandle(name).then(() => true, () => false); n++) {
      name = filename.replace(/\.json$/i, '') + `-${n}.json`;
    }
    await this.writeJson(qdir, name, body);
    await removeFile(dir, filename);
  }

  async stampServerUpdatedAt(id: string, _type: ElementType, server_updated_at: string, sentLocalUpdatedAt?: string | null, kept?: Readonly<Record<string, unknown>>, opts?: StampOpts): Promise<void> {
    // Serialize with update/delete on the same id (#79). The SyncEngine calls
    // this after a push; without the chain a concurrent local edit could land
    // between this read and write, and the stamp would revert it to a stale body.
    return this.writeChain.run(id, async () => {
      const existing = await this.readForWrite(id);
      if (!existing) return;
      const next = stampedBody(existing, server_updated_at, sentLocalUpdatedAt, kept, opts);
      const filename = this.fileOrMadeName(id, existing.name);
      const dir = await this.dirForElement(id, existing.type);
      await this.writeElementFile(dir, filename, next);
      this.cacheSet(next);
    });
  }

  async clearServerBaseline(id: string): Promise<void> {
    return this.writeChain.run(id, async () => {
      const existing = await this.readForWrite(id);
      if (!existing) return;
      // The mark says what the baseline is (conv. 192): it goes with it.
      const { server_updated_at: _drop, [BASELINE_UNKNOWN]: _mark, ...rest } = existing as Element & Record<string, unknown>;
      const filename = this.fileOrMadeName(id, existing.name);
      const dir = await this.dirForElement(id, existing.type);
      await this.writeElementFile(dir, filename, rest as Element);
      this.cacheSet(rest as Element);
    });
  }

  async resetSyncBaseline(): Promise<void> {
    // 1. Strip server_updated_at from every element (across every type bucket).
    //    Touching only files that ACTUALLY had a baseline keeps churn minimal
    //    on never-synced folders. Iteration is sequential — atomic writes per
    //    file matter more than parallelism here.
    //    Each clear rides the per-id chain and merges into the file AS IT IS
    //    ON DISK (rewriting from the cache reverted outside
    //    edits and raced a save landing during the unlink).
    const all = await this.listElements();
    let cleared = 0;
    for (const elem of all) {
      if (!elem.server_updated_at) continue;
      await this.clearServerBaseline(elem.id);
      cleared++;
    }
    // 2. Drop every tombstone — they target ids on the now-defunct api world.
    //    On the tombstone chain: a delete appending at this moment
    //    must not race this write through the same tmp.
    await this.runTombstoneOp(() => this.writeTombstoneList([]));
    // 3. Reset sync-state.json to the default empty-history shape. This also
    //    clears any persisted conflicts + server_deletes from the old world.
    //    On the sync-state chain: a round recording state right now
    //    otherwise overlaps this write (one tmp, two writers).
    await this.runSyncStateOp(async () => {
      const atlasDir = await getDir(this.requireRoot(), [ATLAS_INTERNAL_DIR], { onDisk: this.onDisk });
      await this.writeJson(atlasDir, SYNC_STATE_FILE, { ...DEFAULT_SYNC_STATE });
    });
    // 4. Strip the api block from world.json so a future reload-and-rescan
    //    (e.g., handle re-permission, fresh atlas root setup) doesn't try to
    //    auto-attach against dead credentials. Rides the world-meta chain —
    //    it rewrites the same file writeWorldMeta serializes.
    let hadApi = false;
    await this.runWorldMetaOp(async () => {
      // Strict: a world.json that will not parse must not be replaced
      // by the empty default minus its api block.
      const meta = await this.readWorldMeta({ strict: true });
      hadApi = !!meta.api;
      const { api: _dropApi, ...metaRest } = meta;
      await this.writeJson(this.requireRoot(), WORLD_META_FILE, metaRest as WorldMeta);
    });
    console.info('[atlas:folder] resetSyncBaseline complete', {
      elementsCleared: cleared,
      apiStripped: hadApi,
    });
  }

  /**
   * Pull-apply rides the per-id write chain: it used to be
   * the one element write outside it, so a user save landing between the
   * engine's race check and this write was overwritten and read as synced.
   */
  async applyServerRecord(
    type: ElementType, record: Record<string, unknown>, server_updated_at: string,
    opts: ApplyServerRecordOpts = {},
  ): Promise<Element> {
    const id = record.id as string;
    if (!id) throw new Error('applyServerRecord: record missing id');
    return this.writeChain.run(id, () => this.applyServerRecordUnchained(type, record, server_updated_at, opts));
  }

  /**
   * Apply only if the element's `local_updated_at` still equals the one the
   * caller decided on (null = the element did not exist). The check and the
   * write happen inside ONE chain slot, so an edit can no longer land between
   * them. Returns false when the element moved (the next round reconciles).
   */
  async applyServerRecordIfUnchanged(
    type: ElementType, record: Record<string, unknown>, server_updated_at: string,
    expectedLocalUpdatedAt: string | null, page?: PageRead,
  ): Promise<boolean> {
    const id = record.id as string;
    if (!id) throw new Error('applyServerRecord: record missing id');
    return this.writeChain.run(id, async () => {
      // The file AS IT IS ON DISK: an outside edit that followed the
      // toolkit's rule (a fresh `local_updated_at`) moved the stamp the engine
      // decided on, so the pull backs off instead of overwriting it, even
      // when no live-folder pass has adopted the edit yet. `readForWrite`
      // adopts the disk body into the cache; a file that will not parse
      // throws CorruptFileError, which pauses the round with the file named.
      const current = await this.readForWrite(id);
      if (!isStill(current, expectedLocalUpdatedAt, page)) return false;
      await this.applyServerRecordUnchained(type, record, server_updated_at);
      return true;
    });
  }

  async layStory(id: string, from: PageRead & { local_updated_at: string | null }, laid: LaidStory): Promise<Element | null> {
    return this.writeChain.run(id, async () => {
      const current = await this.readForWrite(id);
      if (!current || !isStill(current, from.local_updated_at, from)) return null;
      const next = laidBody(current, laid, this.clock());
      await this.writeElementAndRename(current.type, id, next);
      return structuredClone(next);
    });
  }

  noteSent(id: string, story: string): Promise<boolean> { return this.rewrite(id, el => sending(el, story)); }
  async forgetSent(id: string, story: string): Promise<void> { await this.rewrite(id, el => notTaken(el, story)); }

  /** Sync's own note on an element, over the file as it is: no edit, no stamp. False where there is nothing to write. */
  private rewrite(id: string, note: (el: Element) => Element | null): Promise<boolean> {
    return this.writeChain.run(id, async () => {
      const current = await this.readForWrite(id);
      const next = current && note(current);
      if (next) await this.writeElementAndRename(next.type, id, next);
      return !!next;
    });
  }

  private async applyServerRecordUnchained(
    type: ElementType, served: Record<string, unknown>, server_updated_at: string,
    opts: ApplyServerRecordOpts = {},
  ): Promise<Element> {
    // keel's stub is written as a stub, its unset fields left out (conv. 155, I1); a
    // whole record over a stub file drops `known_of` with the rest of the old file (I2).
    const stub = isKnownOf(served);
    const record = stub ? stubShape(served) : served;
    const id = record.id as string;

    // Preserve atlas-extension fields from the existing local file per the
    // split policy:
    //   - LOCAL_ONLY fields (image_media_id, page blocks, richtext, ...):
    //     ALWAYS preserved — the server never knows them, so its response
    //     carries none; overlaying directly would silently destroy the local
    //     binding (e.g. a Map's locally-uploaded image pointer).
    //   - WIRE extension fields (zone visual prefs): the server round-trips
    //     them under v2, so a server value LANDS like any normal field.
    //     Preserved from local only when the server record lacks the field
    //     entirely (last written by a v1-era or non-atlas client).
    // Sync metadata (local_updated_at, server_updated_at) is set
    // authoritatively below, so we don't carry it over from existing.
    const existing = await this.getElement(id);
    const preserved: Record<string, unknown> = {};
    if (existing) {
      for (const field of ATLAS_LOCAL_ONLY_FIELDS) {
        if (opts.dropLocal?.includes(field)) continue;
        if (field === HIDDEN_SHOWN_ONLINE) continue; // the record is keel's word on the mark (conv. 170)
        if (field === BASELINE_UNKNOWN) continue; // keel's record is a known history (conv. 192)
        if (stub && KNOWN_OF_DROPS_LOCAL.includes(field)) continue; // a mirror of a field the stub leaves unset
        const value = (existing as Record<string, unknown>)[field];
        if (value !== undefined) preserved[field] = value;
      }
      // keel's feed serves no `doors`: the echo of the write this copy already holds keel's
      // answer for (the same stamp) keeps that answer's door record, so the trail reads whole
      // with no signal (core/door-trail.ts).
      const held = (existing as Record<string, unknown>).doors;
      if (!stub && !('doors' in record) && held !== undefined && existing.server_updated_at === server_updated_at) preserved.doors = held;
      // A stub's wire fields are unknown, not kept from the whole copy (I1).
      for (const field of stub ? [] : ATLAS_WIRE_EXTENSION_FIELDS) {
        if (field in record) continue; // server value wins when present
        const value = (existing as Record<string, unknown>)[field];
        if (value !== undefined) preserved[field] = value;
      }
    }

    const elem = standsOn({
      ...record,
      ...preserved,
      id,
      type,
      name: (record.name as string) ?? '',
      local_updated_at: server_updated_at,
      server_updated_at,
    } as Element, stub ? undefined : storyOf(record));
    // Pull-side rename: the server may have changed the name, which changes
    // the slug-prefix filename. writeElementAndRename handles the rename +
    // dedupe path; a record not yet here is a create (conv. 201).
    await this.writeElementAndRename(type, id, elem);

    return elem;
  }

  // ---- Internals ----

  private async readTombstoneList(): Promise<Tombstone[]> {
    const atlasDir = await getDir(this.requireRoot(), [ATLAS_INTERNAL_DIR], { onDisk: this.onDisk });
    // Strict: every append/clear writes this list back whole, so a
    // corrupt file read as empty would silently drop every pending delete.
    const payload = await readJsonStrict<{ deletions: Tombstone[] }>(atlasDir, TOMBSTONES_FILE);
    return payload?.deletions ?? [];
  }

  private async writeTombstoneList(deletions: Tombstone[]): Promise<void> {
    const atlasDir = await getDir(this.requireRoot(), [ATLAS_INTERNAL_DIR], { onDisk: this.onDisk });
    await this.writeJson(atlasDir, TOMBSTONES_FILE, { deletions });
  }

  private appendTombstone(t: Tombstone): Promise<void> {
    return this.runTombstoneOp(async () => {
      const existing = await this.readTombstoneList();
      existing.push(t);
      await this.writeTombstoneList(existing);
    });
  }

  // ---- Test introspection ----

  __debug_tabId(): string { return this.tabId; }

  /** The Web Lock this store holds (null when none is held). */
  __debug_webLock(): string | null { return this.webLock?.name ?? null; }

  async __debug_readLock(): Promise<LockPayload | null> {
    if (!this.root) return null;
    const atlasDir = await tryGetDir(this.root, [ATLAS_INTERNAL_DIR]);
    if (!atlasDir) return null;
    return await readJson<LockPayload>(atlasDir, LOCK_FILE);
  }

  /**
   * Manually trigger a heartbeat refresh. Tests use this to bump the lock
   * without waiting for the interval timer.
   */
  async __debug_heartbeat(): Promise<void> {
    await this.refreshHeartbeat();
  }
}

// idFromFilename re-export so consumers can roundtrip ids without importing fs-utils.
export { idFromFilename };

/**
 * Per-tab stable id. Persists across reloads (sessionStorage) so a reloaded
 * tab can reclaim its own lock instead of seeing it as held by a stranger.
 * Each genuinely-new browser tab gets a fresh id.
 *
 * Tests that need a deterministic id pass `opts.tabId` directly and bypass this.
 */
/** This tab's id, as its locks carry it (a move's recovery asks whether a lock is ours). */
export function currentTabId(): string {
  return getOrCreateTabId();
}

/** Said when a store cannot take its Web Lock, or make this browser's id, in time (conv. 13). */
export const COULD_NOT_OPEN_NOW = 'Atlas could not open this world just now. Try again in a moment.';

/**
 * A lock in the shape of the release before Web Locks (1.124.35 and older):
 * `{ tab_id, started_at, last_heartbeat }`, with no `web_lock` key at all and
 * no `browser_id`. A nameless lock of this release carries `web_lock: null`.
 */
function isOldReleaseLock(lock: LockPayload): boolean {
  return !Object.prototype.hasOwnProperty.call(lock, 'web_lock') && !Object.prototype.hasOwnProperty.call(lock, 'browser_id');
}

type Held = { name: string; release: () => void; settled: Promise<unknown> };

/**
 * Request `name` within `waitMs`; the grant's callback is the hold, until
 * `release`, and `settled` resolves once the browser has released it.
 * `'late'` when not granted in time, `'refused'` when the browser refused
 * the request outright.
 */
async function requestHeldOrWhy(l: WriterLocks, name: string, waitMs: number): Promise<Held | 'late' | 'refused'> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), waitMs);
  let release: () => void = () => {};
  let settled: Promise<unknown> = Promise.resolve();
  const outcome = await new Promise<'granted' | 'late' | 'refused'>(resolve => {
    try {
      settled = l.request(name, { signal: ac.signal }, () => {
        resolve('granted');
        return new Promise<void>(r => { release = r; });
      });
      settled.catch(() => resolve(ac.signal.aborted ? 'late' : 'refused'));
    } catch {
      resolve('refused');
    }
  });
  clearTimeout(timer);
  return outcome === 'granted' ? { name, release, settled: settled.catch(() => undefined) } : outcome;
}

/** `requestHeldOrWhy`, null for either refusal. */
async function requestHeld(l: WriterLocks, name: string, waitMs: number): Promise<Held | null> {
  const r = await requestHeldOrWhy(l, name, waitMs);
  return typeof r === 'string' ? null : r;
}

/**
 * This browser profile's id (conv. 13), made once per browser: under the
 * Web Lock `atlas-browser-id`, read it, make and write it when absent, and
 * read it back, using what was read back, so two first pages never keep two
 * ids. Null when localStorage refuses (or the browser refuses the lock
 * outright): the page then behaves as without Web Locks. The lock not
 * granted in time throws `COULD_NOT_OPEN_NOW`, as a late own name does:
 * never a silent fallback to the tab id.
 */
export async function makeBrowserId(l: WriterLocks, waitMs: number = LOCK_CLAIM_WAIT_MS): Promise<string | null> {
  const held = await requestHeldOrWhy(l, 'atlas-browser-id', waitMs);
  if (held === 'late') throw new PlainError(COULD_NOT_OPEN_NOW);
  if (held === 'refused') return null;
  try {
    let id = localStorage.getItem(BROWSER_ID_STORAGE_KEY);
    if (!id) {
      localStorage.setItem(BROWSER_ID_STORAGE_KEY, newId());
      id = localStorage.getItem(BROWSER_ID_STORAGE_KEY);
    }
    return id || null;
  } catch {
    return null;
  } finally {
    held.release();
    await held.settled;
  }
}

/**
 * The id, read once per page and kept in memory: a storage clear while the
 * page lives must not make its own lock read as another browser's. Only an
 * id is kept; a null is asked again at the next open.
 */
let pageBrowserId: string | null = null;
async function browserIdOfThisPage(l: WriterLocks, waitMs: number): Promise<string | null> {
  if (pageBrowserId) return pageBrowserId;
  const id = await makeBrowserId(l, waitMs);
  if (id && !pageBrowserId) pageBrowserId = id;
  return pageBrowserId ?? id;
}

function getOrCreateTabId(): string {
  const KEY = 'atlas_tab_id';
  try {
    let id = sessionStorage.getItem(KEY);
    if (!id) {
      id = newId();
      sessionStorage.setItem(KEY, id);
    }
    return id;
  } catch {
    // No sessionStorage (e.g. private mode under strict settings). Best-effort: fresh id.
    return newId();
  }
}

/** The live folder's key for an element file Atlas does not serve. */
function otherFileKey(type: ElementType, layout: LayoutDir, filename: string): string {
  return `${layout}|${type}|${filename}`;
}

/**
 * PINNED (folder spec §3.2, conv. 201): an id that is a non-empty string `elementIdFault`
 * refuses (since SDK 4.227.1 that includes an id holding half of a surrogate pair). Such an element, read from a file another tool wrote, is shown as any other
 * and saved only into the file it was read from; no name is ever made from its id. A
 * pure test asked at the write, so it cannot go stale.
 */
export function isPinnedId(id: unknown): boolean {
  return typeof id === 'string' && id !== '' && elementIdFault(id) !== null;
}

/** A media sidecar's element and blob, or null for a file that is not one (it will not parse, or is no object). */
async function sidecarOf(dir: FileSystemDirectoryHandle, name: string): Promise<{ owner: unknown; filename: unknown } | null> {
  if (!name.endsWith('.meta.json')) return null;
  try {
    const item = JSON.parse(await (await (await dir.getFileHandle(name)).getFile()).text()) as Partial<MediaItem> | null;
    return item && typeof item === 'object' ? { owner: item.element_id, filename: item.filename } : null;
  } catch {
    return null;
  }
}

/**
 * The files of one folder under `media/<id>/` that are ANOTHER element's, by `foldName`: on a
 * case-folding disk an id that folds to `<id>` (`Ab1`, `ab1`) shares the folder, and only a
 * sidecar's `element_id` says whose a picture is. Such a sidecar and the blob it names, unless a
 * sidecar that is not another's names that blob too (one file both sidecars point at, which only a
 * hand-made folder holds: it is copied, so no sidecar lands without its blob). A loose file or a
 * sidecar that will not parse is nobody's here, so it is never counted another's (1.125.55).
 */
async function othersInFolder(dir: FileSystemDirectoryHandle, files: readonly string[], elementId: string): Promise<Set<string>> {
  const others = new Set<string>();
  const othersBlobs: string[] = [];
  const keptBlobs = new Set<string>();
  for (const name of files) {
    const s = await sidecarOf(dir, name);
    if (!s) continue;
    const another = typeof s.owner === 'string' && s.owner !== elementId && foldName(s.owner) === foldName(elementId);
    if (!another) { if (typeof s.filename === 'string') keptBlobs.add(foldName(s.filename)); continue; }
    others.add(foldName(name));
    if (typeof s.filename === 'string') othersBlobs.push(foldName(s.filename));
  }
  for (const b of othersBlobs) if (!keptBlobs.has(b)) others.add(b);
  return others;
}

/** The files and subfolders of one folder, `.tmp` files left out. */
async function entriesOf(dir: FileSystemDirectoryHandle): Promise<{ files: string[]; dirs: FileSystemDirectoryHandle[] }> {
  const files: string[] = [];
  const dirs: FileSystemDirectoryHandle[] = [];
  // @ts-expect-error — values() is FS Access API, not in lib.dom
  for await (const entry of dir.values()) {
    if (entry.kind === 'directory') dirs.push(entry as FileSystemDirectoryHandle);
    else if (!entry.name.endsWith('.tmp')) files.push(entry.name);
  }
  return { files, dirs };
}

/** `media/<id>/` holds, at any depth, a file another element whose id folds to `elementId` owns. */
async function holdsOthers(dir: FileSystemDirectoryHandle, elementId: string): Promise<boolean> {
  const { files, dirs } = await entriesOf(dir);
  if ((await othersInFolder(dir, files, elementId)).size > 0) return true;
  for (const d of dirs) if (await holdsOthers(d, elementId)) return true;
  return false;
}

/**
 * A shared `media/<id>/` (1.125.55): removes only the media whose sidecar names `elementId`, each
 * sidecar before its blob (`getMediaBlob` gives up on a sidecar whose blob is missing), and a blob
 * only when no other sidecar there names it. Every other file stays, and so do the folders.
 */
async function removeOwnMedia(dir: FileSystemDirectoryHandle, elementId: string): Promise<void> {
  const { files, dirs } = await entriesOf(dir);
  const keep = new Set<string>();
  const mine: Array<{ sidecar: string; blob: string | null }> = [];
  for (const name of files) {
    const s = await sidecarOf(dir, name);
    if (!s) continue;
    if (s.owner === elementId) mine.push({ sidecar: name, blob: typeof s.filename === 'string' ? s.filename : null });
    else if (typeof s.filename === 'string') keep.add(foldName(s.filename));
  }
  for (const m of mine) {
    await removeFile(dir, m.sidecar);
    if (m.blob === null || keep.has(foldName(m.blob))) continue;
    try {
      await removeFile(dir, m.blob);
    } catch (err) {
      // A blob name the browser refuses (`sub/a.png`, '') names no file here: nothing to remove.
      if (!(err instanceof TypeError)) throw err;
    }
  }
  for (const d of dirs) await removeOwnMedia(d, elementId);
}

/** An id (or a file name) as the folder writer names it in a refusal: JSON text, its quotes included. */
function quoteId(id: string): string {
  return JSON.stringify(id);
}

/** Before any handle: an id that cannot name a file is never given one (folder spec §3.2, conv. 201). */
function assertIdNamesFile(id: string): void {
  const why = elementIdFault(id);
  if (why !== null) throw new PlainError(`Atlas cannot make a file for the element whose id is ${quoteId(id)}: ${why}.`);
}

/**
 * For an id that cannot name a file, the browser's refusal of the name when its media folder is
 * asked for (a TypeError in Chromium) reads as no folder. `anyError` widens it to every error,
 * for a removal, which keeps the files when it gives up. For any other id an error is a real one.
 */
function isRefusedName(err: unknown, id: string, anyError = false): boolean {
  if (elementIdFault(id) === null) return false;
  return anyError || err instanceof TypeError || (err as { name?: unknown } | null)?.name === 'TypeError';
}

/**
 * Mirrors the SDK's `LONE_SURROGATE` rule (`elementIdFault` since 4.227.1, "it holds half of
 * a surrogate pair"); keep the two the same.
 * Whether the browser hands this id to the disk as written. One holding half of a surrogate
 * pair (`elementIdFault` refuses it) is converted to U+FFFD instead of refused, so the media
 * calls must not ask for its folder at all: they would find another id's (conv. 201).
 */
function isWellFormedId(id: string): boolean {
  return !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(id);
}

/** A name that is `.json` once folded but not as written (`.JSON`): never read, but held (conv. 201). */
function isUnreadJsonName(name: string): boolean {
  return !name.endsWith('.json') && foldName(name).endsWith('.json');
}

/** The inverse of `otherFileKey`. */
function splitOtherFileKey(key: string): [LayoutDir, ElementType, string] {
  const a = key.indexOf('|');
  const b = key.indexOf('|', a + 1);
  return [key.slice(0, a) as LayoutDir, key.slice(a + 1, b) as ElementType, key.slice(b + 1)];
}

/** A stamp as one comparable string ('' when unknown, which never matches a real stat). */
function stampKey(stamp: FileStamp | undefined): string {
  return stamp ? `${stamp.lastModified}:${stamp.size}` : '';
}

/** Two bodies are the same element state when they differ only in the sync stamps (a rename-crash twin). */
function sameContentIgnoringStamps(a: Element, b: Element): boolean {
  const canon = (e: Element): string => {
    const { local_updated_at: _l, server_updated_at: _s, ...rest } = e as Element & Record<string, unknown>;
    // Top-level keys sorted; nested values stringified whole. (A replacer
    // ARRAY would also filter nested keys and call differing bodies equal.)
    // A key holding `undefined` is dropped, as JSON drops it on disk: a body
    // Atlas wrote with one looked "changed" against its own file.
    const keys = Object.keys(rest).filter(k => (rest as Record<string, unknown>)[k] !== undefined).sort();
    return JSON.stringify(keys.map(k => [k, (rest as Record<string, unknown>)[k]]));
  };
  return canon(a) === canon(b);
}

/**
 * SHAPE FALLBACK, the sibling of the type fallback above: a foreign
 * writer can put a number where the schema says string, or a numeric string
 * where it says number. Coerce the few fields atlas's own code assumes, in
 * memory, so one converter's `"name": 1453` does not blank the element list
 * and search (every sort and filter calls string methods on `name`), and a
 * `"x": "120"` pin still lands on its map. Written back as the schema's type
 * only if atlas later saves the element.
 */
function coerceForeignShapes(body: Element): void {
  const rec = body as unknown as Record<string, unknown>;
  const name: unknown = rec.name;
  if (name !== undefined && name !== null && typeof name !== 'string') {
    rec.name = typeof name === 'number' || typeof name === 'boolean' ? String(name)
      : Array.isArray(name) ? name.filter((v: unknown) => typeof v === 'string').join(', ')
      : '';
  }
  for (const k of ['x', 'y', 'z', 'order'] as const) {
    const v = rec[k];
    if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) rec[k] = Number(v);
  }
  // A single link whose value is the empty string is no link (serial 126, the layout profile's reading H): read
  // as null, under either spelling (`map` or `map_id`), so the element shows no target and an edit never sends
  // "" back to keel, which refuses it.
  if (typeof rec.type === 'string') {
    for (const f of relationFieldsFor(rec.type as ElementType)) {
      if (f.kind !== 'single') continue;
      for (const k of new Set([f.schemaField, f.diskField])) if (rec[k] === '') rec[k] = null;
    }
  }
}
