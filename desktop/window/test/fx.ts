/*
 * Facts for the stand-in: the shapes the service sends (its §8.5, §8.7) and the shell's state
 * (job 2's §8.3), built small. Times are on this computer's own clock, so `at(14, 2)` reads `14:02`.
 */

export const RUN = '2026-12-06T08:00:00.000Z';
export const WID = 'w-moppetopia';
export const FOLDER = 'C:\\Worlds\\Moppetopia';

export function at(h: number, m: number, daysAgo = 0, s = 0): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  d.setHours(h, m, s, 0);
  return d.toISOString();
}

export function world(over: Partial<W> = {}): W {
  return { id: WID, name: 'Moppetopia', folder: FOLDER, state: 'ready', elements: 214, problems: 0, snapshot_at: at(9, 0), ...over };
}

export interface W { id: string; name: string; folder: string; state: string; elements: number | null; problems: number; snapshot_at: string | null }
export interface AW { world: string; allowed: string; reading: boolean; last_read: unknown }
export interface A { id: string; name: string | null; title: string | null; version: string | null; shown: string; pid: number; since: string; worlds: AW[] }

export function att(id: string, shown: string, over: Partial<A> & { allowed?: string; reading?: boolean; last_read?: unknown; world?: string } = {}): A {
  const { allowed = 'always', reading = false, last_read = null, world: w = WID, ...rest } = over;
  return {
    id, name: rest.name === undefined ? shown.toLowerCase().replace(/ /g, '-') : rest.name, title: null, version: rest.version ?? '2.1.4', shown,
    pid: 100, since: rest.since ?? at(13, 53), worlds: [{ world: w, allowed, reading, last_read }], ...rest,
  } as A;
}

let N = 0;
export function resetN(n = 0) { N = n; }

export function read(attachment: string, shown: string, tool: string | null, args: Record<string, unknown> | null, when: string, answered: unknown, over: Record<string, unknown> = {}) {
  return { n: ++N, at: when, world: WID, kind: 'read', attachment, name: shown.toLowerCase(), shown, tool, arguments: args, uri: null, answered, ...over };
}
export function ans(when: string, elements: number | null = null, names: string[] = [], over: Record<string, unknown> = {}) {
  return { at: when, refused: false, text: null, elements, names: names.slice(0, 10), more: elements === null ? 0 : Math.max(0, elements - Math.min(10, names.length)), ...over };
}
export function conn(attachment: string, shown: string, what: string, when: string, by: string | null = null, w: string | null = null) {
  return { n: ++N, at: when, world: w, kind: 'connection', attachment, name: shown.toLowerCase(), shown, what, by, question: null };
}
export function change(name: string | null, type: string, what: string, when: string, path = `${type}/${name}.json`) {
  return { n: ++N, at: when, world: WID, kind: 'change', path, what, element: { type, id: 'id-' + (name ?? 'x'), name } };
}
export function problem(reason: string, path: string | null, when: string, detail: unknown = null, cleared_at: string | null = null) {
  return { n: ++N, at: when, world: WID, kind: 'problem', path, reason, detail, cleared_at };
}
export function q(id: string, shown: string | null, over: Record<string, unknown> = {}) {
  return { id, name: shown === null ? null : shown.toLowerCase().replace(/ /g, '-'), title: null, version: shown === null ? null : '2.1.4', shown: shown ?? 'An unnamed program', world: WID, since: at(14, 32), attachments: ['a-' + id], dialog: false, ...over };
}

export interface Setup {
  look?: string;
  reason?: { code: string; text: string | null } | null;
  door?: boolean;
  doorState?: string;
  open?: null | Record<string, unknown>;
  worlds?: W[];
  attachments?: A[];
  questions?: unknown[];
  always?: Array<{ name: string; world: string }>;
  rect?: Record<string, number>;
}

export function state(s: Setup = {}) {
  const worlds = s.worlds ?? [world()];
  const door = s.door === false ? null : {
    state: s.doorState ?? (s.look === 'stopped' ? 'stopped' : 'on'), started: RUN, worlds, attachments: s.attachments ?? [],
    questions: s.questions ?? [], always: s.always ?? [], last: 0,
  };
  const open = s.open === undefined ? { entry: 'e1', name: 'Moppetopia', kind: 'folder', folder: FOLDER, world: worlds[0] ?? null, hold_error: null } : s.open;
  return {
    rev: 1,
    service: { look: s.look ?? 'on', reason: s.reason ?? null },
    open,
    rect: s.rect ?? { x: 0, y: 70, width: 853, height: 702, panel_width: 427, scale: 1 },
    door,
  };
}
