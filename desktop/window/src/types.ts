/* What the shell and the service send (job 2's §8.3, the service's §8.5 and §8.7). */

/**
 * `no_service`: this system has no service at all (macOS and Linux at rung one), unlike `missing`,
 * the service's program not found where Windows installs it. The panel is not drawn; its part is one
 * line in the status strip.
 */
export type Look = 'on' | 'stopped' | 'not_running' | 'missing' | 'failed' | 'starting' | 'no_service';

export interface Reason {
  code: 'not_running' | 'not_ours' | 'elevated' | 'system' | string;
  text: string | null;
}

export interface W {
  id: string;
  name: string;
  folder: string;
  state: 'ready' | 'reading' | 'missing' | 'unreadable' | 'stopped';
  elements: number | null;
  problems: number;
  snapshot_at: string | null;
}

export interface AWorld {
  world: string;
  allowed: 'asking' | 'once' | 'always' | 'not_now';
  reading: boolean;
  last_read: Line | null;
}

export interface A {
  id: string;
  name: string | null;
  title: string | null;
  version: string | null;
  shown: string;
  pid: number | null;
  since: string;
  worlds: AWorld[];
}

export interface Q {
  id: string;
  name: string | null;
  title: string | null;
  version: string | null;
  shown: string;
  world: string;
  since: string;
  attachments: string[];
  dialog: boolean;
}

export interface Always {
  name: string;
  world: string;
}

export interface Door {
  state: 'on' | 'stopped' | 'quitting';
  started: string;
  worlds: W[];
  attachments: A[];
  questions: Q[];
  always: Always[];
  last: number;
}

export interface Answered {
  at: string;
  refused: boolean;
  text: string | null;
  elements: number | null;
  names: string[];
  more: number;
}

export interface Line {
  n: number;
  at: string;
  world: string | null;
  kind: 'read' | 'change' | 'problem' | 'connection';
  // read
  attachment?: string;
  name?: string | null;
  shown?: string;
  tool?: string | null;
  arguments?: Record<string, unknown> | null;
  uri?: string | null;
  answered?: Answered | null;
  // change
  path?: string | null;
  what?: string;
  element?: { type: string; id: string; name: string | null };
  // problem
  reason?: string;
  detail?: Record<string, unknown> | null;
  cleared_at?: string | null;
  // connection
  by?: 'itself' | 'person' | 'service' | null;
  question?: string | null;
}

export interface Open {
  entry: string | null;
  name: string | null;
  kind: 'folder' | 'browser';
  folder: string | null;
  world: W | null;
  hold_error: string | null;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
  panel_width: number;
  scale: number;
}

/** A tool this build carries: a tab beside Atlas's. */
export interface ToolTab {
  id: string;
  title: string;
  /** The hover's line. */
  line: string;
}

export interface PanelState {
  rev: number;
  service: { look: Look; reason: Reason | null };
  open: Open | null;
  rect: Rect;
  door: Door | null;
  /** Each new subscription's mark, growing (gate 2, B2-M1). */
  sub?: number;
  /** The tools with a tab; none where the system has no tabs. */
  tools?: ToolTab[];
  /** The tab that is on: `atlas`, or a tool's id. */
  tab?: string;
  /** The tool that is on has drawn nothing yet: this page shows its own line in the rectangle. */
  opening?: boolean;
  /** Grows each time a tool reads the open world again. */
  reads?: number;
  /** The tool that did not open, or stopped, until the next press. */
  lost?: string | null;
  /** Atlas's save, asked for at the last press, has not landed. */
  unsaved?: boolean;
}

export interface PanelEvent {
  started: string;
  rev: number;
  event: Record<string, unknown> & { kind: string };
}
