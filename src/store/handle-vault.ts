/**
 * Handle vault — IDB persistence of FileSystemDirectoryHandle.
 *
 * Browsers retain handle objects across reloads but require a user gesture to
 * re-grant write permission per session. We persist by `handle_key` (a stable
 * id chosen at world creation) so registry entries can re-link to their folder
 * on next session.
 *
 * The vault is one of Atlas's two IndexedDB databases; the other is the
 * registry's landed copy (`src/registry/registry-copy.ts`). World data lives
 * in the folder.
 */

import { HANDLE_VAULT_DB, HANDLE_VAULT_STORE } from '../core/constants';
import { openDb, idbGet, idbPut, idbDelete, idbList } from './idb';

const DB_VERSION = 1;

async function db(): Promise<IDBDatabase> {
  return openDb(HANDLE_VAULT_DB, DB_VERSION, [{ name: HANDLE_VAULT_STORE }]);
}

/**
 * The desktop shell's own handles (its File System Access adapter) cannot be
 * cloned into IndexedDB: its build keeps a token the shell minted from the
 * handle instead, and asks the shell to rebuild the handle from it.
 */
interface ShellVault {
  isAdapterHandle(h: unknown): boolean;
  vault: {
    keep(h: FileSystemDirectoryHandle): Promise<string>;
    rebuild(token: string): Promise<FileSystemDirectoryHandle | undefined>;
    drop(token: string): Promise<void>;
  };
}
function shellVault(): ShellVault | undefined {
  return (window as unknown as { __owShell?: ShellVault }).__owShell;
}

/**
 * The test door's stand-in for a picked folder is a folder in the origin private file system,
 * and WebKit clones no file system handle into IndexedDB (DataCloneError). In a dev or test-door
 * build only, such a handle is kept as its path there and walked back on load, so the specs run
 * in Safari's engine. A person's build never takes this road: Safari has no folder picker, and
 * a browser world's handle is derived, never stored.
 */
const TEST_DOOR_PREFIX = 'opfs-path:';
async function testDoorToken(err: unknown, handle: FileSystemDirectoryHandle): Promise<string | undefined> {
  if (!(import.meta.env.DEV || import.meta.env.VITE_ATLAS_TEST_DOOR)) return undefined;
  if ((err as { name?: unknown } | null)?.name !== 'DataCloneError') return undefined;
  const path = await (await navigator.storage.getDirectory()).resolve(handle).catch(() => null);
  return path ? TEST_DOOR_PREFIX + JSON.stringify(path) : undefined;
}
async function fromTestDoorToken(token: string): Promise<FileSystemDirectoryHandle | undefined> {
  if (!(import.meta.env.DEV || import.meta.env.VITE_ATLAS_TEST_DOOR) || !token.startsWith(TEST_DOOR_PREFIX)) return undefined;
  try {
    let dir = await navigator.storage.getDirectory();
    for (const name of JSON.parse(token.slice(TEST_DOOR_PREFIX.length)) as string[]) dir = await dir.getDirectoryHandle(name);
    return dir;
  } catch {
    return undefined;
  }
}

/**
 * Store a handle under the given key. Overwrites any existing handle for that key.
 */
export async function storeHandle(handleKey: string, handle: FileSystemDirectoryHandle): Promise<void> {
  if (import.meta.env.VITE_ATLAS_SHELL) {
    const shell = shellVault();
    if (shell?.isAdapterHandle(handle)) {
      const token = await shell.vault.keep(handle);
      const conn = await db();
      try {
        const before = await idbGet<unknown>(conn, HANDLE_VAULT_STORE, handleKey);
        await idbPut(conn, HANDLE_VAULT_STORE, token, handleKey);
        if (typeof before === 'string' && before !== token) await shell.vault.drop(before);
      } finally {
        conn.close();
      }
      return;
    }
  }
  const conn = await db();
  try {
    try {
      await idbPut(conn, HANDLE_VAULT_STORE, handle, handleKey);
    } catch (err) {
      const token = await testDoorToken(err, handle);
      if (!token) throw err;
      await idbPut(conn, HANDLE_VAULT_STORE, token, handleKey);
    }
  } finally {
    conn.close();
  }
}

/**
 * Retrieve a handle by key. Returns undefined if no handle stored for that key.
 *
 * NOTE: the returned handle is a reference to the underlying folder, but write
 * permission must be RE-REQUESTED per session via `handle.requestPermission({ mode: 'readwrite' })`.
 * Callers handle the permission dance separately.
 */
export async function loadHandle(handleKey: string): Promise<FileSystemDirectoryHandle | undefined> {
  if (import.meta.env.VITE_ATLAS_SHELL) {
    const conn = await db();
    let stored: unknown;
    try {
      stored = await idbGet<unknown>(conn, HANDLE_VAULT_STORE, handleKey);
    } finally {
      conn.close();
    }
    // A token the shell no longer knows answers undefined (Atlas repairs that: "lost access").
    if (typeof stored === 'string') return (await shellVault()?.vault.rebuild(stored)) ?? undefined;
    return stored as FileSystemDirectoryHandle | undefined;
  }
  const conn = await db();
  try {
    const stored = await idbGet<unknown>(conn, HANDLE_VAULT_STORE, handleKey);
    if (typeof stored === 'string') return fromTestDoorToken(stored);
    return stored as FileSystemDirectoryHandle | undefined;
  } finally {
    conn.close();
  }
}

/** The desktop app: the token kept for a folder, which names that one stored folder. Undefined for any other handle. */
export async function storedTokenOf(handleKey: string): Promise<string | undefined> {
  const conn = await db();
  try {
    const stored = await idbGet<unknown>(conn, HANDLE_VAULT_STORE, handleKey);
    return typeof stored === 'string' ? stored : undefined;
  } finally {
    conn.close();
  }
}

/**
 * Remove a handle from the vault. Used when a world is deleted from the registry.
 */
export async function deleteHandle(handleKey: string): Promise<void> {
  if (import.meta.env.VITE_ATLAS_SHELL) {
    const conn = await db();
    try {
      const stored = await idbGet<unknown>(conn, HANDLE_VAULT_STORE, handleKey);
      await idbDelete(conn, HANDLE_VAULT_STORE, handleKey);
      if (typeof stored === 'string') await shellVault()?.vault.drop(stored);
    } finally {
      conn.close();
    }
    return;
  }
  const conn = await db();
  try {
    await idbDelete(conn, HANDLE_VAULT_STORE, handleKey);
  } finally {
    conn.close();
  }
}

/**
 * List all stored handle keys. Useful for diagnostics / "forgotten worlds" recovery.
 */
export async function listHandleKeys(): Promise<string[]> {
  const conn = await db();
  try {
    const entries = await idbList<FileSystemDirectoryHandle>(conn, HANDLE_VAULT_STORE);
    return entries.map(e => String(e.key));
  } finally {
    conn.close();
  }
}

// Permission API extensions to FileSystemDirectoryHandle — typed loosely in lib.dom.
type PermAware = FileSystemDirectoryHandle & {
  queryPermission?: (d: { mode: 'readwrite' }) => Promise<PermissionState>;
  requestPermission?: (d: { mode: 'readwrite' }) => Promise<PermissionState>;
};

/** Whose folder the browser is about to ask about. */
export type AskedFolder = 'world' | 'home';
let sayAsking: ((folder: AskedFolder) => () => void) | null = null;
/** Who says that the browser will ask, while it asks (`ui/browser-asks.ts`): called just before its question, and what it returns once that is answered. */
export function onBrowserAsks(say: typeof sayAsking): void { sayAsking = say; }

/**
 * Verify and (re-)request read-write permission on a handle. Returns true if
 * the handle is now writable. Must be called inside a user-gesture handler in
 * production; tests can bypass via OPFS (auto-granted). `folder`: the browser's
 * question comes with nothing said on the page yet, so it is said here, and
 * only when the browser is going to ask.
 */
export async function ensureWritable(handle: FileSystemDirectoryHandle, folder?: AskedFolder): Promise<boolean> {
  const h = handle as PermAware;
  const opts = { mode: 'readwrite' as const };
  let willAsk = false;
  if (h.queryPermission) {
    const state = await h.queryPermission(opts);
    if (state === 'granted') return true;
    willAsk = state === 'prompt';
  }
  if (h.requestPermission) {
    const answered = willAsk && folder ? sayAsking?.(folder) : undefined;
    try {
      return await h.requestPermission(opts) === 'granted';
    } finally {
      answered?.();
    }
  }
  // OPFS handles: no permission API; auto-granted.
  return true;
}

/**
 * Query whether the handle is already writable WITHOUT prompting the user.
 * Safe to call without a user gesture (e.g. at page boot). Returns true if
 * permission is already 'granted', false otherwise.
 *
 * Used for boot-time silent auto-activation: if the user recently picked the
 * folder, queryPermission can return 'granted' without an interaction. If not,
 * we leave activation for an explicit sidebar click (the user gesture path).
 */
export async function queryWritable(handle: FileSystemDirectoryHandle): Promise<boolean> {
  const h = handle as PermAware;
  if (!h.queryPermission) return true; // OPFS handles: no permission API; auto-granted.
  const state = await h.queryPermission({ mode: 'readwrite' });
  return state === 'granted';
}
