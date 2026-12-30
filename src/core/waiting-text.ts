/**
 * A text of a scene that waits for its writer to choose (1.152.1): somebody else changed the scene in the folder
 * meanwhile, so it was not saved over theirs. It is kept in this browser's own storage, one per world and scene,
 * from the moment the choice stands, so a tab closed or killed loses nothing. It goes with the choice and with the
 * scene; Forget everything takes it with the rest of what Atlas keeps in this browser.
 *
 * What comes back is checked as anything stored is: another hand may have written it.
 */
import type { JSONContent } from '@tiptap/core';
import { rekeyOwLinks, rekeySidecar } from '../store/rekey-body';

const PREFIX = 'atlas_scene_waits_';

export interface WaitingText {
  markdown: string;
  /** The editor's own copy, which keeps what markdown can't; null where the storage had no room for both. */
  json: JSONContent | null;
  /** When it was put here. */
  at: string;
}

const worldPrefix = (worldId: string): string => `${PREFIX}${worldId}:`;
const keyOf = (worldId: string, id: string): string => `${worldPrefix(worldId)}${id}`;

function put(key: string, text: WaitingText): boolean {
  // The whole of it, else the words alone. A full storage is no error of the person's: the caller has another way.
  for (const t of text.json ? [text, { ...text, json: null }] : [text]) {
    try { localStorage.setItem(key, JSON.stringify(t)); return true; } catch { /* full, or blocked */ }
  }
  return false;
}

/** False where this browser has no room for it: what was kept a few letters earlier stands there then. */
export const keepWaiting = (worldId: string, id: string, text: { markdown: string; json: JSONContent }): boolean =>
  put(keyOf(worldId, id), { markdown: text.markdown, json: text.json, at: new Date().toISOString() });

export function waitingFor(worldId: string, id: string): WaitingText | null {
  try {
    const t = JSON.parse(localStorage.getItem(keyOf(worldId, id)) ?? 'null') as Partial<WaitingText> | null;
    if (!t || typeof t !== 'object' || typeof t.markdown !== 'string') return null;
    const json = t.json && typeof t.json === 'object' && !Array.isArray(t.json) && t.json.type === 'doc' ? t.json : null;
    return { markdown: t.markdown, json, at: typeof t.at === 'string' ? t.at : '' };
  } catch { return null; }
}

export function dropWaiting(worldId: string, id: string): void {
  try { localStorage.removeItem(keyOf(worldId, id)); } catch { /* blocked: nothing was kept */ }
}

function idsIn(worldId: string): string[] {
  const start = worldPrefix(worldId);
  try { return Object.keys(localStorage).filter(k => k.startsWith(start)).map(k => k.slice(start.length)); } catch { return []; }
}

/** The texts of scenes that are gone from the world; `here`: every id it holds, null for a world that is gone itself. */
export function dropWaitingWithout(worldId: string, here: ReadonlySet<string> | null): void {
  for (const id of idsIn(worldId)) if (!here?.has(id)) dropWaiting(worldId, id);
}

/** Ids moved (a re-key): the text follows its scene, and the links in it follow theirs. */
export function remapWaiting(worldId: string, map: ReadonlyMap<string, string>): void {
  for (const id of idsIn(worldId)) {
    const t = waitingFor(worldId, id);
    if (!t) continue;
    const next: WaitingText = { ...t, markdown: rekeyOwLinks(t.markdown, map), json: t.json && rekeySidecar(t.json, map) as JSONContent };
    const to = map.get(id) ?? id;
    if (to === id && JSON.stringify(next) === JSON.stringify(t)) continue;
    if (put(keyOf(worldId, to), next) && to !== id) dropWaiting(worldId, id);
  }
}
