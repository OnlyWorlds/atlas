/*
 * The page's one road to the shell (§8.3): the panel's commands and its two events, through the
 * shell's own channel. No library: Tauri's injected internals, used as its own API uses them.
 */

interface Internals {
  invoke(cmd: string, args?: Record<string, unknown>, opts?: unknown): Promise<unknown>;
  transformCallback(cb: (payload: unknown) => void, once?: boolean): number;
}

function internals(): Internals {
  const i = (window as unknown as { __TAURI_INTERNALS__?: Internals }).__TAURI_INTERNALS__;
  if (!i) throw new Error('no shell');
  return i;
}

/** An error a command answered: `code` is the door's `data.code` (or the shell's own), `where` its path. */
export interface ShellError {
  code: string;
  message?: string;
  where?: string | string[] | null;
}

export function errorOf(e: unknown): ShellError {
  if (e && typeof e === 'object' && typeof (e as ShellError).code === 'string') return e as ShellError;
  return { code: 'unknown' };
}

export async function call<T = unknown>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  return (await internals().invoke(cmd, args)) as T;
}

/** Listens to one event the shell sends this view (`panel:state`, `panel:event`). */
export async function listen(event: string, fn: (payload: unknown) => void): Promise<void> {
  const i = internals();
  const handler = i.transformCallback((e: unknown) => fn((e as { payload: unknown }).payload));
  await i.invoke('plugin:event|listen', { event, target: { kind: 'Any' }, handler });
}
