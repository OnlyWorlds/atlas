/**
 * Filesystem utilities for the FS Access API-backed FolderStore.
 *
 * Write strategy: ONE writable per write, then a read-back verify. A
 * writable stream already stages into its own swap file and swaps it in on
 * `close()`, so a crash mid-write leaves the old file whole. The old
 * "write `<name>.tmp`, then write `<name>`" staging doubled the window in
 * which another program holding the file (a cloud sync client, antivirus)
 * makes the swap fail, and left stray `.tmp` files behind when it did.
 * Readers still skip `.tmp` names, which older versions may have left.
 *
 * JSON read is corruption-tolerant: a malformed file logs and returns null
 * rather than throwing. Callers decide how to handle missing/bad payloads.
 */

import type { LayoutDir } from '../core/constants';
import type { ElementType } from '../core/types';
import { parseBounded, TooDeepError } from './json-depth';
import { elementFileName, elementFileNameFullId, foldName } from '@onlyworlds/sdk/folder';

const TMP_SUFFIX = '.tmp';

// ---- Path resolution ----

/**
 * Where this type's element files live, in a STATED layout.
 *
 * There is deliberately no "work it out from the type" overload. The old
 * `elementDirSegments(type)` inferred `spatial/` for the four spatial types,
 * which made the layout an invisible property of the type rather than of the
 * FOLDER — so a folder written by another tool lost its maps with nobody
 * having decided that. Every caller now names the layout it means: the one
 * recorded for that element on disk, or the world's write layout.
 */
export function elementDirSegmentsIn(layout: LayoutDir, type: ElementType): [string, string] {
  return [layout, type];
}

/**
 * Filename for an element on disk — Folder Format naming rules.
 *
 * Canonical format: `<slug>--<id-tail>.json` where slug is a normalized
 * lowercase version of the element name and id-tail is the last 8 code points
 * of the element id. Browsable-by-name in the OS file picker; the short tail
 * keeps twins apart without the visual weight of a full uuid.
 *
 * THE INVARIANT (Folder Format spec line): the filename is PRESENTATION; the
 * `id` INSIDE the file is identity. Consumers MUST load every `*.json` in a
 * type folder and key on the internal id — never parse a filename for
 * meaning. `parseIdFromFilename` therefore recovers an id FRAGMENT (full id
 * only on legacy files), used for diagnostics — never for identity.
 *
 * The double-hyphen separator is deliberate: slugify() collapses non-alphanumeric
 * runs to a single `-`, so slugs can never produce `--`.
 *
 * Guards:
 * - `name` empty or unsluggable (all non-ASCII/emoji → empty slug) → bare
 *   `<full-id>.json`; renamed to slug form on the first update that supplies
 *   a SLUGGABLE name.
 * - A tail that would contain `--` or start with `-` (only possible with
 *   non-uuid ids) falls back to the hyphen-stripped tail.
 * - Same-dir filename collision between DIFFERENT ids (two same-named twins
 *   sharing a tail — ~2^-32 per pair) is handled by the store, which falls
 *   back to `elementFilenameFullId`.
 * - An id that cannot name a file (`elementIdFault`, folder spec §3.2) is
 *   never given one: the store keeps such an element in the file it came in.
 *
 * Stability: RUNTIME writes are STICKY — a file keeps its current name
 * whenever that name is any valid form for the element's (new) name,
 * compared by `foldName` (case-folding filesystems treat `Alice--x` and
 * `alice--x` as the SAME entry — renaming between them would delete the file
 * just written). Only the open-time tidy pass converges files toward the
 * short canonical form, with a full occupancy view and id-sorted determinism.
 * Net effect: filenames never churn because a sibling appeared or vanished;
 * version-controlled world folders stay quiet.
 */
export const SLUG_ID_SEP = '--';

/**
 * The short name, from the SDK's one implementation of folder spec §3.2
 * (since folder format 0.3.26): the tail is the id's last eight CODE POINTS,
 * dashes dropped first when the cut would begin with one or hold two. Bytes
 * are unchanged for every id Atlas or keel mints. It does not check the id:
 * the store asks `elementIdFault` before it makes a name from one.
 */
export function elementFilename(id: string, name?: string | null): string {
  return elementFileName(id, name ?? undefined);
}

/**
 * Full-id variant, used by the store ONLY when the short-tail candidate is
 * already held by another file in the same directory.
 */
export function elementFilenameFullId(id: string, name?: string | null): string {
  return elementFileNameFullId(id, name ?? undefined);
}

/**
 * Every filename form that is "valid" for this (id, name) pair — the short
 * canonical first, then the full-id collision fallback (identical to short
 * when the name is unsluggable: both are the bare `<id>.json`). Used by the
 * store's sticky-write rule: a file already sitting at ANY of these forms
 * (case-insensitively) keeps its name on write.
 */
export function validElementFilenames(id: string, name?: string | null): string[] {
  const short = elementFilename(id, name);
  const full = elementFilenameFullId(id, name);
  return short === full ? [short] : [short, full];
}

/** One name as the folder format compares names (§3.2, OW-18): NFC, then
 * simple case folding (the SDK's `foldName`). Case-folding filesystems (NTFS,
 * APFS) resolve such names to the same physical entry, so the store must
 * never write one and delete the other. A foreign id can put any letter in a
 * name, so `toLowerCase` (which keeps σ and ς apart) is not enough. */
export function sameFsName(a: string, b: string): boolean {
  return a === b || foldName(a) === foldName(b);
}

/**
 * Normalize a name into a filename-safe slug. Lowercase, hyphenated, ASCII-only,
 * collapsed-hyphens, length-capped, suffix-trimmed. Empty input → empty string
 * (caller fallback decides what to do).
 *
 * - Lowercase
 * - Strip diacritics via NFKD then drop combining marks (José → jose)
 * - Spaces / underscores / non-alphanumeric → `-`
 * - Collapse consecutive `-`
 * - Trim leading/trailing `-`
 * - Cap at SLUG_MAX_LEN chars (re-trim trailing `-` after cap)
 */
export const SLUG_MAX_LEN = 40;

export function slugify(name: string): string {
  if (!name) return '';
  // NFKD decomposes accents into base + combining mark. Remove the marks
  // BEFORE the alphanumeric pass, otherwise `ü` (= `u` + U+0308) becomes
  // `u-` because the combining mark is treated as a separator.
  const ascii = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
  const trimmed = ascii
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (trimmed.length <= SLUG_MAX_LEN) return trimmed;
  return trimmed.slice(0, SLUG_MAX_LEN).replace(/-+$/g, '');
}

/**
 * Extract the id portion of an element filename.
 * Handles both formats:
 *   `<uuid>.json`                → `<uuid>`
 *   `<slug>--<uuid>.json`        → `<uuid>`
 * Returns null if the input isn't a .json file or stem is empty.
 *
 * Split on the LAST `--`: if present, the id is the part after; otherwise the
 * whole stem is the id. Slugs cannot contain `--` (slugify collapses runs of
 * non-alphanumerics), so this split is unambiguous.
 */
export function parseIdFromFilename(filename: string): string | null {
  if (!filename.endsWith('.json')) return null;
  const stem = filename.slice(0, -'.json'.length);
  if (!stem) return null;
  const sepIdx = stem.lastIndexOf(SLUG_ID_SEP);
  if (sepIdx < 0) return stem;
  return stem.slice(sepIdx + SLUG_ID_SEP.length);
}

// ---- Directory helpers ----

/**
 * Return a directory handle for the segment chain, creating intermediate
 * directories as needed. `await getDir(root, ['elements', 'character'])`.
 */
export async function getDir(
  root: FileSystemDirectoryHandle,
  segments: string[],
  opts: { create?: boolean; onDisk?: boolean } = { create: true }
): Promise<FileSystemDirectoryHandle> {
  const create = opts.create ?? true;
  let current = root;
  for (const seg of segments) {
    const parent = current;
    current = create
      ? await createdOnDisk(() => parent.getDirectoryHandle(seg, { create: true }), opts.onDisk === true)
      : await parent.getDirectoryHandle(seg, { create: false });
  }
  return current;
}

/**
 * Try to get a directory without creating; returns null if absent.
 */
export async function tryGetDir(
  root: FileSystemDirectoryHandle,
  segments: string[]
): Promise<FileSystemDirectoryHandle | null> {
  try {
    return await getDir(root, segments, { create: false });
  } catch (err) {
    if (isNotFound(err)) return null;
    throw err;
  }
}

// ---- File ops ----

/** A file's stat as Atlas last saw it: what the live folder compares. */
export interface FileStamp {
  lastModified: number;
  size: number;
}

/**
 * A file another program holds open, as the File System Access API reports
 * it (the Discord report). On Windows the swap-in at `close()` fails
 * while OneDrive, Dropbox, antivirus or the search indexer has the file open,
 * and Chromium words every such failure as an `InvalidStateError` ("An
 * operation that depends on state cached in an interface object was made but
 * the state had changed since it was read from disk."). `NotReadableError` is
 * the same hold met by the read-back. All three pass once the hold ends.
 */
export function isFileBusyError(err: unknown): boolean {
  const name = (err as { name?: unknown } | null)?.name;
  return name === 'InvalidStateError' || name === 'NoModificationAllowedError' || name === 'NotReadableError';
}

/**
 * A file on the disk that refuses to be written: it, or the folder it is in,
 * is read-only. Never busy: no wait makes it writable, so it is never retried.
 */
export class FileReadOnlyError extends Error {
  /** The refusal as the disk said it (its name and message), as the standard `cause`. */
  readonly cause: unknown;
  constructor(cause: unknown) {
    super('A file in this folder is read-only.');
    this.name = 'FileReadOnlyError';
    this.cause = cause;
  }
}

export function isFileReadOnlyError(err: unknown): boolean {
  return (err as { name?: unknown } | null)?.name === 'FileReadOnlyError';
}

/**
 * A local write the disk refused, for a moment (a held file) or until the
 * person changes it (a read-only one). Sync's rounds go on past either as one
 * failure of the step, as they did before read-only had a name of its own.
 */
export function isFileHeldOrReadOnly(err: unknown): boolean {
  return isFileBusyError(err) || isFileReadOnlyError(err) || isShellRefusal(err);
}

/**
 * In the desktop app, a write the app refused: its answer for every refusal by
 * attributes, access list or permissions is NotAllowedError
 * (desktop/src-tauri/src/errors.rs), never a busy name, and so is its answer for
 * a path outside the folders it was given and a file beside its program (a
 * fault of its bridge is OperationError, desktop/bridge/adapter.js). Sync keeps each as the
 * step's failure and goes on, and says it in the general words, never as
 * read-only (`isReadOnlyFailure`), since the name alone does not say which.
 * In a browser the same name is a permission the browser did not give, and
 * passes as it was.
 */
export function isShellRefusal(err: unknown): boolean {
  return !!import.meta.env.VITE_ATLAS_SHELL && (err as { name?: unknown } | null)?.name === 'NotAllowedError';
}

/**
 * Make a new file or folder (`getFileHandle` or `getDirectoryHandle` with
 * `create`). On the disk, a NoModificationAllowedError here is the folder
 * refusing a new entry: asked once more after a short wait, then thrown as
 * FileReadOnlyError; in browser storage it passes as it was. The one wait is for
 * a name whose delete is still pending (Windows answers it as a refusal while
 * another handle holds the deleted entry, on FAT and exFAT drives and network
 * shares; measured natively), which clears by itself.
 *
 * Measured in Chrome 158 on Windows (desktop/measurements/chrome-readonly-folder.json,
 * desktop/scripts/chrome-busy/measure-folder.mjs), in a folder read-only by its
 * access list (read and run only, or Deny Write): a new file and a new folder
 * answer NoModificationAllowedError; a file or folder already there answers
 * nothing at a create; a file another program holds answers nothing at a create,
 * in each of three holds. So the name at a create says read-only and only that.
 * A folder's read-only attribute refuses nothing on Windows. Chrome on Linux
 * and macOS: not measured; a refusal there that answers another name passes
 * as it did before.
 *
 * A remove (`removeEntry`) and a move are not typed so, and stay busy: there
 * Chrome answers InvalidStateError both for the refusing folder and for a held
 * file (the same measure), one name for two causes, and a hold passes.
 *
 * The desktop shell answers its own name for every refusal, a new entry and a
 * remove included: NotAllowedError (desktop/src-tauri/src/fsops.rs, measured
 * on Windows and Linux), never a busy name, so the editor says the folder's
 * permissions (problems.ts, `disk-permission`) at once and never waits on it.
 * A sync round keeps it as that step's failure and goes on (`isShellRefusal`).
 */
export async function createdOnDisk<T>(make: () => Promise<T>, onDisk: boolean): Promise<T> {
  const refused = (err: unknown) => onDisk && (err as { name?: unknown } | null)?.name === 'NoModificationAllowedError';
  try {
    return await make();
  } catch (err) {
    if (!refused(err)) throw err;
  }
  await new Promise(resolve => setTimeout(resolve, busyRetryDelays[1] ?? 250));
  try {
    return await make();
  } catch (err) {
    if (refused(err)) throw new FileReadOnlyError(err);
    throw err;
  }
}

/**
 * Open a file for writing (a fresh writable: the old bytes are never kept).
 *
 * On the disk (`onDisk`: a world in a folder, or a file the person picked),
 * a NoModificationAllowedError at the open is read as the file or its folder
 * refusing to be written, and thrown as FileReadOnlyError, never retried.
 *
 * Measured: in the desktop shell on Linux and on Windows, a read-only file
 * answers it at the open, and a file another program holds opens fine and
 * fails at `close()` (InvalidStateError) or at a read (NotReadableError).
 * In Chrome 158 on Windows, a read-only file (desktop/measurements/chrome-busy.json)
 * and a file in a folder read-only by its access list
 * (desktop/measurements/chrome-readonly-folder.json) answer it at the open; a
 * held file opens fine there (only an open that copies the existing data, which
 * this one never asks for, answers the same name under a hold).
 *
 * Not measured, and read as read-only here with no retry: the desktop shell
 * staging its journal record or its staging file while another program holds
 * one (desktop/src-tauri/src/errors.rs names a sharing violation while staging
 * NoModificationAllowedError), and Chrome while its own `removeEntry` or
 * `move` of the same file holds it.
 *
 * In browser storage the same name stays as it is: there another Atlas tab's
 * write, or a stale writer, refuses an open as well, and it passes.
 */
export async function openWritable(handle: FileSystemFileHandle, opts: { onDisk: boolean }): Promise<FileSystemWritableFileStream> {
  try {
    return await handle.createWritable();
  } catch (err) {
    if (opts.onDisk && (err as { name?: unknown } | null)?.name === 'NoModificationAllowedError') throw new FileReadOnlyError(err);
    throw err;
  }
}

/** So often a new file that is held is looked at again: within a second. */
const HELD_LOOKS = 3;

/** Waits between attempts while a file is busy: about two seconds in all. */
let busyRetryDelays: readonly number[] = [100, 250, 500, 1000];
/** Test seam: shorter waits (`null` restores the defaults). */
export function setBusyRetryDelaysForTests(delays: readonly number[] | null): void {
  busyRetryDelays = delays ?? [100, 250, 500, 1000];
}

/**
 * Write JSON: one writable, then a read-back verify. A write refused because
 * another program holds the file is retried whole (same bytes, so a retry is
 * safe) for about two seconds before the error reaches the caller. On the
 * disk (`opts.onDisk`), a file that refuses at the open is read-only
 * (`openWritable`): it throws FileReadOnlyError at once, never retried.
 *
 * `opts.held`: for a file that is new and nobody else's. A sync service or a
 * virus scanner can hold a file it has just seen, so the read-back is refused
 * though the write was closed. The look is then tried again for a moment, and
 * if the file is still held, `held` is told and the write counts: only bytes
 * that were READ and are others overrule a write that was closed. Never for a
 * write after which something else is removed: that one needs the look.
 *
 * Returns the final file's stamp, read from the verify pass it already does:
 * a later stat of an untouched file equals it (measured, Chromium OPFS), so
 * the live folder can tell Atlas's own writes from anyone else's for free.
 */
export async function writeJsonAtomic(
  dir: FileSystemDirectoryHandle,
  name: string,
  value: unknown,
  opts: { onDisk?: boolean; held?: () => void } = {},
): Promise<FileStamp> {
  // Trailing newline (the git hop of the migration bout): every other
  // writer of the format ends a file with one, and git shows "no newline at
  // end of file" plus a phantom last-line change for each atlas edit in a
  // world repo without it. Key order and two-space indent were already the
  // same; this was the only byte-level difference an edit introduced.
  const json = JSON.stringify(value, null, 2) + '\n';

  // Quick read of the existing file (if any) so we can detect "write succeeded
  // but content didn't actually change" — a Chromium FS Access API quirk
  // observed in the wild. Diagnostic only; doesn't change behavior on success.
  // (`return await`: a held file's read rejects in `text()`, which must land
  // in this catch, not escape the write before its retries.)
  const before = await (async () => {
    try {
      const h = await dir.getFileHandle(name);
      return await (await h.getFile()).text();
    } catch { return null; }
  })();

  for (let attempt = 0; ; attempt++) {
    try {
      return await writeJsonOnce(dir, name, json, before, opts.onDisk === true, opts.held);
    } catch (err) {
      // Only a refused WRITE retries. A NotReadableError at the read-back
      // means the file changed after our close succeeded: someone else wrote
      // it, and writing our bytes again would put them over theirs.
      const name = (err as { name?: unknown } | null)?.name;
      const writeRefused = name === 'InvalidStateError' || name === 'NoModificationAllowedError';
      if (!writeRefused || attempt >= busyRetryDelays.length) throw err;
      await new Promise(resolve => setTimeout(resolve, busyRetryDelays[attempt]));
    }
  }
}

async function writeJsonOnce(
  dir: FileSystemDirectoryHandle,
  name: string,
  json: string,
  before: string | null,
  onDisk: boolean,
  held?: () => void,
): Promise<FileStamp> {
  // Truncate first: a writable opened with keepExistingData would otherwise
  // leave the old tail behind a shorter body (malformed JSON on the next read).
  const handle = await createdOnDisk(() => dir.getFileHandle(name, { create: true }), onDisk);
  const writer = await openWritable(handle, { onDisk });
  try {
    await writer.truncate(0);
    await writer.write(json);
    await writer.close();
  } catch (err) {
    // Release the swap file so the retry (or the next save) starts clean.
    await (writer as { abort?: () => Promise<void> }).abort?.().catch(() => {});
    throw err;
  }

  // Read-back verify. Catches the silent-write quirk where close() reports
  // success but the on-disk content didn't actually change. If this fires,
  // we throw rather than letting the caller believe the write succeeded.
  const look = async () => { const file = await handle.getFile(); return { file, text: await file.text() }; };
  let seen: Awaited<ReturnType<typeof look>> | null = null;
  for (let attempt = 0; !seen; attempt++) {
    try {
      seen = await look();
    } catch (err) {
      if (!held || (err as { name?: unknown } | null)?.name !== 'NotReadableError') throw err;
      if (attempt >= HELD_LOOKS) { held(); return { lastModified: -1, size: -1 }; }
      await new Promise(resolve => setTimeout(resolve, busyRetryDelays[attempt] ?? 0));
    }
  }
  const { file: finalFile, text: finalVerify } = seen;
  if (finalVerify !== json) {
    console.warn(`[fs-utils] writeJsonAtomic final read-back diverges from intent`, {
      name,
      beforeLength: before?.length ?? null,
      expectedLength: json.length,
      gotLength: finalVerify.length,
      expectedPreview: json.slice(0, 200),
      gotPreview: finalVerify.slice(0, 200),
      sameAsBefore: before !== null && finalVerify === before,
    });
    throw new Error(`writeJsonAtomic: final file does not match intent for ${name} (silent-write quirk?)`);
  }
  return { lastModified: finalFile.lastModified, size: finalFile.size };
}

/**
 * Read and parse JSON. Returns null on missing file, malformed JSON, or
 * unreadable file. Logs malformed cases to console for debugging.
 */
export async function readJson<T = unknown>(
  dir: FileSystemDirectoryHandle,
  name: string
): Promise<T | null> {
  let fileHandle: FileSystemFileHandle;
  try {
    fileHandle = await dir.getFileHandle(name);
  } catch (err) {
    if (isNotFound(err)) return null;
    throw err;
  }
  try {
    const file = await fileHandle.getFile();
    const text = await file.text();
    if (!text) return null;
    return parseBounded<T>(text);
  } catch (err) {
    console.warn(`[fs-utils] failed to read/parse ${name}:`, err);
    return null;
  }
}

/**
 * What the user reads about a damaged file: the file name and the fix,
 * never the parser's own text. Shared by the sync pill and `core/problems.ts`.
 */
export function damagedFileSentence(fileName: string, where: 'folder' | 'browser' = 'folder'): string {
  // In this browser no person or tool can reach the file to fix it (1.17).
  if (where === 'browser') return `${fileName} in this world is damaged, so Atlas will not write over it. Send the details as feedback.`;
  return `${fileName} in this world's folder is damaged, so Atlas will not write over it. A git merge or an interrupted copy can do this. Once you fix or remove the file, reload it from disk.`;
}

/** A file exists but will not parse: never treat it as absent and write over it. */
export class CorruptFileError extends Error {
  /** Refused for its depth (the folder format's bound), not for its syntax. */
  readonly tooDeep: boolean;
  constructor(public readonly fileName: string, cause: unknown) {
    super(`${fileName} exists but cannot be read (${cause instanceof Error ? cause.message : String(cause)}). Atlas will not overwrite it; fix or remove the file (a git merge conflict leaves markers like <<<<<<<).`);
    this.name = 'CorruptFileError';
    this.tooDeep = cause instanceof TooDeepError;
  }
}

/**
 * `readJson` for READ-MERGE-WRITE paths: null when the file is missing
 * or empty, but a file that exists and will not parse THROWS. `readJson`
 * returns null for both, and a save that merged into that null wrote over the
 * damaged file (a git-conflicted world.json lost its id; tombstones and world
 * styles were replaced wholesale).
 */
export async function readJsonStrict<T = unknown>(
  dir: FileSystemDirectoryHandle,
  name: string
): Promise<T | null> {
  let fileHandle: FileSystemFileHandle;
  try {
    fileHandle = await dir.getFileHandle(name);
  } catch (err) {
    if (isNotFound(err)) return null;
    throw err;
  }
  const text = await (await fileHandle.getFile()).text();
  if (!text.trim()) return null;
  try {
    return parseBounded<T>(text);
  } catch (err) {
    throw new CorruptFileError(name, err);
  }
}

/**
 * Remove a file. Returns true if removed, false if not present.
 */
export async function removeFile(
  dir: FileSystemDirectoryHandle,
  name: string
): Promise<boolean> {
  try {
    await dir.removeEntry(name);
    return true;
  } catch (err) {
    if (isNotFound(err)) return false;
    throw err;
  }
}

/**
 * List file names (not directories) in the given directory. Filters out
 * `.tmp` stragglers from interrupted writes.
 */
export async function listFiles(dir: FileSystemDirectoryHandle): Promise<string[]> {
  const names: string[] = [];
  // FS Access API uses async iteration on the handle itself for entries.
  // @ts-expect-error — `values()` is part of the FS Access API but not in lib.dom yet
  for await (const entry of dir.values()) {
    if (entry.kind === 'file' && !entry.name.endsWith(TMP_SUFFIX)) {
      names.push(entry.name);
    }
  }
  return names;
}

/**
 * List subdirectory names.
 */
export async function listDirs(dir: FileSystemDirectoryHandle): Promise<string[]> {
  const names: string[] = [];
  // @ts-expect-error — see listFiles
  for await (const entry of dir.values()) {
    if (entry.kind === 'directory') {
      names.push(entry.name);
    }
  }
  return names;
}

// ---- Misc ----

/**
 * In the desktop app: the drive, share or machine a folder is on is not there (`FsError::unreachable`,
 * desktop/src-tauri/src/errors.rs). Never `isNotFound`: what is on it is not gone. A browser has no such name.
 */
export function isUnreachableError(err: unknown): boolean {
  return (err as { name?: unknown } | null)?.name === 'UnreachableError';
}

export function isNotFound(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const name = err.name;
  return name === 'NotFoundError' || /not found/i.test(err.message);
}

/** @deprecated Use parseIdFromFilename — handles both legacy and slug-prefix formats. */
export function idFromFilename(name: string): string {
  return parseIdFromFilename(name) ?? (name.endsWith('.json') ? name.slice(0, -'.json'.length) : name);
}
