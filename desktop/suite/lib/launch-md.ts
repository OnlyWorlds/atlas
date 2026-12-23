/**
 * Reads desktop/LAUNCH.md the way §9.3 and §9.6 say a script reads it: line by
 * line, the first line that begins with one of the six keys is that key's,
 * every line that begins with `command:` is a command line (after a bullet, in
 * bold or numbered, in any case).
 */
import { readFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';

export const DESKTOP = resolve(__dirname, '..', '..');
export const REPO = resolve(DESKTOP, '..');

const KEYS = ['shipped exe', 'test exe', 'identifier', 'data folder', 'hidden start', 'attach shipped'] as const;
export type LaunchKey = typeof KEYS[number];

export interface CommandArg { name: string; kind: string; values?: string[]; header?: boolean; body?: boolean; optional?: boolean }
export interface Command { name: string; args: CommandArg[]; picker: boolean; line: string }

function strip(line: string): string {
  return line.trim().replace(/^(?:[-*+]\s+|\d+[.)]\s+)/, '').replace(/^\*\*|\*\*$/g, '').replace(/^__|__$/g, '').trim();
}

export function readLaunch(file = join(DESKTOP, 'LAUNCH.md')): { keys: Partial<Record<LaunchKey, string>>; commands: Command[] } {
  const keys: Partial<Record<LaunchKey, string>> = {};
  const commands: Command[] = [];
  for (const raw of readFileSync(file, 'utf8').split(/\r?\n/)) {
    let line = strip(raw);
    // bold around the key alone: **test exe:** value
    line = line.replace(/^\*\*([^*]+)\*\*/, '$1');
    const lower = line.toLowerCase();
    if (lower.startsWith('command:')) { commands.push(parseCommand(line.slice('command:'.length).trim())); continue; }
    for (const k of KEYS) {
      if (lower.startsWith(k + ':') && keys[k] === undefined) keys[k] = line.slice(k.length + 1).trim().replace(/^`|`$/g, '');
    }
  }
  return { keys, commands };
}

export function parseCommand(text: string): Command {
  const m = /^([A-Za-z0-9_]+)\((.*)\)\s*(picker)?\s*$/.exec(text);
  if (!m) throw new Error('command line does not parse: ' + text);
  const args: CommandArg[] = [];
  const body = m[2].trim();
  if (body) {
    // split on commas outside an enumerated set's parentheses
    let depth = 0, cur = '';
    const parts: string[] = [];
    for (const ch of body) {
      if (ch === '(') depth++;
      if (ch === ')') depth--;
      if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; } else cur += ch;
    }
    parts.push(cur);
    for (const p of parts) {
      const am = /^\s*([a-z0-9_-]+)\s*:\s*(Option<\s*)?([A-Za-z&]+)(?:\(([^)]*)\))?\s*>?\s*(@header|@body)?\s*$/i.exec(p);
      if (!am) throw new Error(`argument does not parse in ${m[1]}: ${p}`);
      const kind = normaliseKind(am[3]);
      if (!kind) throw new Error(`argument kind outside the list in ${m[1]}: ${p}`);
      args.push({ name: am[1], kind, optional: !!am[2], values: am[4]?.split('|').map(s => s.trim()), header: am[5] === '@header', body: am[5] === '@body' });
    }
  }
  return { name: m[1], args, picker: m[3] === 'picker', line: text };
}

function normaliseKind(k: string): string | null {
  const t = k.toLowerCase();
  if (['path', 'pathbuf', '&path'].includes(t)) return 'path';
  if (['name', 'token', 'tokens', 'bool', 'number', 'bytes', 'string'].includes(t)) return t;
  if (t === 'string' || t === '&str') return 'string';
  if (/^(u|i)(8|16|32|64|size)$|^f(32|64)$/.test(t)) return 'number';
  if (t === 'vec<u8>') return 'bytes';
  return null;
}

/** A LAUNCH.md path value: absolute, or relative to desktop/ (or to the repository root); %NAME% expanded. */
export function launchPath(value: string): string {
  const expanded = value.replace(/%([^%]+)%/g, (_, n) => process.env[n] ?? `%${n}%`);
  if (isAbsolute(expanded)) return expanded;
  return join(DESKTOP, expanded);
}
