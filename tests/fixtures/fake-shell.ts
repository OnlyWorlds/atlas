/**
 * The desktop app's shell, as far as a page test needs it: the real adapter
 * (`desktop/bridge/adapter.js`) installed in this window over folders in memory
 * (`fake-fs.ts`), its commands answered as the shell answers them. What the shell
 * answers from its own memory (`vault_load`, a handle's permission) never asks the
 * folder; every other command does.
 *
 * `silence(folder)`: from now on the folder's drive does not answer, not even with
 * an error. `answer(folder)` lets everything that waits go on, and `fail(folder)`
 * ends it, and whatever is asked after it, with an error. `failLater(folder)`: each question ends in an error of
 * its own after a while, as Windows ends one put to a machine that is off. `back(folder)`: new questions are
 * answered, those that wait are not. `waiting(folder)` counts the commands that wait: in the shell each one
 * holds a thread. `asked(folder)` lists the commands that reached it.
 */
import { Blob, File } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { FakeDirHandle, FakeFileHandle } from './fake-fs';

interface Drive { silent: boolean; failing: { name: string; message: string } | null; afterMs: number; waiting: Array<() => void>; asked: string[] }
interface Entry { folder: string; handle: FakeDirHandle | FakeFileHandle }

export class FakeShell {
  private folders = new Map<string, FakeDirHandle>();
  private drives = new Map<string, Drive>();
  private tokens = new Map<string, Entry>();
  private byHandle = new Map<FakeDirHandle | FakeFileHandle, string>();
  private vault = new Map<string, string>();
  private writers = new Map<string, { file: FakeFileHandle; bytes: Uint8Array }>();
  private n = 0;

  /** A folder on a drive of its own, and the token the vault keeps for it. */
  folder(name: string): { dir: FakeDirHandle; vaultToken: string } {
    const dir = new FakeDirHandle(name);
    this.folders.set(name, dir);
    this.drives.set(name, { silent: false, failing: null, afterMs: 0, waiting: [], asked: [] });
    const vaultToken = `owv1.${++this.n}`;
    this.vault.set(vaultToken, this.token({ folder: name, handle: dir }));
    return { dir, vaultToken };
  }

  silence(folder: string): void { const d = this.drives.get(folder)!; d.silent = true; d.failing = null; }
  answer(folder: string): void { this.end(folder, null); }
  fail(folder: string, name: string, message = 'the drive says no'): void { this.end(folder, { name, message }); }
  failLater(folder: string, name: string, ms: number): void { Object.assign(this.drives.get(folder)!, { silent: false, failing: { name, message: 'the drive says no' }, afterMs: ms }); }
  back(folder: string): void { Object.assign(this.drives.get(folder)!, { silent: false, failing: null, afterMs: 0 }); }
  /** Every drive answers, whatever a test left it at. */
  answerAll(): void { for (const f of this.drives.keys()) this.answer(f); }
  waiting(folder: string): number { return this.drives.get(folder)!.waiting.length; }
  asked(folder: string): string[] { return this.drives.get(folder)!.asked; }

  private end(folder: string, failing: Drive['failing']): void {
    const d = this.drives.get(folder)!;
    d.silent = false;
    d.failing = failing;
    d.afterMs = 0;
    for (const go of d.waiting.splice(0)) go();
  }

  private token(e: Entry): string {
    let t = this.byHandle.get(e.handle);
    if (!t) { t = `t${++this.n}`; this.byHandle.set(e.handle, t); this.tokens.set(t, e); }
    return t;
  }
  private entry(token: unknown): Entry {
    const e = this.tokens.get(String(token));
    if (!e) throw { name: 'NotAllowedError', message: 'unknown token' };
    return e;
  }
  private desc(e: Entry): { token: string; name: string; kind: string } {
    return { token: this.token(e), name: e.handle.name, kind: e.handle.kind };
  }

  /** The disk of the folder `e` is in: asked, and waited for while it is silent. */
  private async disk(cmd: string, e: Entry): Promise<void> {
    const d = this.drives.get(e.folder)!;
    d.asked.push(cmd);
    if (d.silent) await new Promise<void>(go => { d.waiting.push(go); });
    const { failing, afterMs } = d;
    if (failing && afterMs) await new Promise<void>(go => { setTimeout(go, afterMs); });
    if (failing) throw failing;
  }

  invoke = async (cmd: string, args: any = {}, opts?: { headers?: Record<string, string> }): Promise<unknown> => {
    try {
      return await this.command(cmd, args, opts);
    } catch (e) {
      // the shell's structured answer, which the adapter makes a DOMException of
      throw e instanceof Error ? { name: e.name, message: e.message } : e;
    }
  };

  private async command(cmd: string, args: any, opts?: { headers?: Record<string, string> }): Promise<unknown> {
    const file = (e: Entry): FakeFileHandle => {
      if (e.handle.kind !== 'file' || (e.handle as FakeFileHandle).removed) throw { name: 'NotFoundError', message: 'gone' };
      return e.handle as FakeFileHandle;
    };
    const stat = (f: FakeFileHandle) => ({ kind: 'file', size: new TextEncoder().encode(f.data).length, lastModified: f.lastModified, name: f.name });
    switch (cmd) {
      case 'shell_hash': return undefined;
      case 'vault_load': {
        const t = this.vault.get(String(args.token));
        if (!t) throw { name: 'NotAllowedError', message: 'unknown token' };
        return this.desc(this.entry(t));
      }
      case 'vault_keep': { const vt = `owv1.${++this.n}`; this.vault.set(vt, String(args.token)); return vt; }
      case 'vault_drop': this.vault.delete(String(args.token)); return undefined;
      case 'fs_child': {
        const e = this.entry(args.token);
        await this.disk(cmd, e);
        const dir = e.handle as FakeDirHandle;
        const handle = args.kind === 'directory'
          ? await dir.getDirectoryHandle(args.name, { create: args.create })
          : await dir.getFileHandle(args.name, { create: args.create });
        return this.desc({ folder: e.folder, handle });
      }
      case 'fs_list': {
        const e = this.entry(args.token);
        await this.disk(cmd, e);
        return [...(e.handle as FakeDirHandle).children.values()].map(handle => this.desc({ folder: e.folder, handle }));
      }
      case 'fs_stat': { const e = this.entry(args.token); await this.disk(cmd, e); return stat(file(e)); }
      case 'fs_resolve': case 'fs_same': {
        const a = this.entry(args.token), b = this.entry(args.descendant ?? args.other);
        await this.disk(cmd, a);
        await this.disk(cmd, b);
        return cmd === 'fs_same' ? a.handle === b.handle : a.handle === b.handle ? [] : (a.handle as FakeDirHandle).resolve(b.handle);
      }
      case 'fs_read': {
        const e = this.entry(args.token);
        await this.disk(cmd, e);
        const f = file(e);
        return frame(stat(f), new TextEncoder().encode(f.data));
      }
      case 'fs_read_many': {
        const rows: unknown[] = [], parts: Uint8Array[] = [];
        for (const t of args.tokens as string[]) {
          const e = this.entry(t);
          try {
            // what does not answer within a second is asked for alone
            if (this.drives.get(e.folder)!.silent) { rows.push({ slow: e.folder }); continue; }
            await this.disk(cmd, e);
            const f = file(e), bytes = new TextEncoder().encode(f.data);
            rows.push(stat(f));
            parts.push(bytes);
          } catch (error) { rows.push({ error }); }
        }
        return frame(rows, new Uint8Array(parts.flatMap(p => [...p])));
      }
      case 'fs_remove': {
        const e = this.entry(args.token);
        await this.disk(cmd, e);
        await (e.handle as FakeDirHandle).removeEntry(args.name, { recursive: args.recursive });
        return undefined;
      }
      case 'fs_write_open': {
        const e = this.entry(args.token);
        await this.disk(cmd, e);
        const f = file(e), id = `w${++this.n}`;
        this.writers.set(id, { file: f, bytes: args.keepExisting ? new TextEncoder().encode(f.data) : new Uint8Array() });
        return id;
      }
      case 'fs_write': {
        const w = this.writers.get(decodeURIComponent(opts!.headers!['x-writer']))!;
        const at = Number(decodeURIComponent(opts!.headers!['x-position']));
        const bytes = Uint8Array.from(args as Uint8Array);
        const next = new Uint8Array(Math.max(w.bytes.length, at + bytes.length));
        next.set(w.bytes);
        next.set(bytes, at);
        w.bytes = next;
        return undefined;
      }
      case 'fs_truncate': { const w = this.writers.get(args.writer)!; w.bytes = w.bytes.slice(0, args.size); return undefined; }
      case 'fs_write_abort': this.writers.delete(args.writer); return undefined;
      case 'fs_write_close': {
        const w = this.writers.get(args.writer)!;
        this.writers.delete(args.writer);
        const c = await w.file.createWritable();
        await c.write(new TextDecoder().decode(w.bytes));
        await c.close();
        return undefined;
      }
      default: throw new Error(`the test's shell has no command ${cmd}`);
    }
  }
}

function frame(head: unknown, body: Uint8Array): ArrayBuffer {
  const h = new TextEncoder().encode(JSON.stringify(head));
  const out = new Uint8Array(4 + h.length + body.length);
  new DataView(out.buffer).setUint32(0, h.length, true);
  out.set(h, 4);
  out.set(body, 4 + h.length);
  return out.buffer;
}

let current: FakeShell | null = null;
let installed = false;
/** The adapter in this window, over `shell`. It installs once in a window: a later shell takes the first one's place. */
export function installFakeShell(shell: FakeShell): void {
  current = shell;
  if (installed) return;
  installed = true;
  (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
    invoke: (cmd: string, args?: unknown, opts?: { headers?: Record<string, string> }) => current!.invoke(cmd, args, opts),
  };
  const src = readFileSync(resolve(__dirname, '../../desktop/bridge/adapter.js'), 'utf8').replace('__OW_APP_ORIGIN__', window.location.origin);
  // jsdom's DOMException is no Error of this realm, and Atlas asks `instanceof Error`, which the browser's is;
  // its File has no `text()`. Node's own stand in for both.
  new Function('DOMException', 'File', 'Blob', src)(ShellException, File, Blob);
}
class ShellException extends Error {
  constructor(message: string, name: string) { super(message); this.name = name; }
}
