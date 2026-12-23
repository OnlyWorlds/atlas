/*
 * Every sentence and word the window shows (job 2's spec, and the mock's SENTENCES.md where the spec
 * does not differ). `<x>` marks a value filled in; everything else is letter for letter. This is
 * the one place they are written.
 */

export const SAY = {
  // §2d
  noWorld: 'No world open',
  reading: "OnlyWorlds is reading this world's folder.",
  missing: "This world's folder is not there right now. It comes back here when the folder does.",
  unreadable: 'This folder cannot be read as a world right now, so no AI can read it.',
  notWorld: 'OnlyWorlds finds no world in this folder, so no AI can read it.',
  sameHeld: 'Another folder open here has the same world id, so no AI can read this one.',
  holdLater: 'No AI can read this folder yet. OnlyWorlds will try again.',
  browser: 'This world is kept inside the app, not in a folder, so no AI can read it here.',
  // §2g.1
  service: 'Service',
  running: 'Running',
  thisComputer: 'this computer only',
  stop: 'Stop',
  stopYes: 'Stop the service',
  cancel: 'Cancel',
  stopped: 'Stopped',
  start: 'Start',
  starting: 'Starting',
  notRunning: 'Not running',
  stopNone: 'Stop the service? No AI can attach until you start it again. Your folder stays as it is.',
  stopOne: 'Stop the service? <names> will lose its OnlyWorlds tools until you start it again. Your folder stays as it is.',
  stopMany: 'Stop the service? <names> will lose their OnlyWorlds tools until you start it again. Your folder stays as it is.',
  stopFailed: 'The service did not stop, so it is still running. Try again.',
  startFailed: 'The service did not start, so it is still stopped. Try again.',
  stoppedBox: 'Stopped. No AI reaches this world through OnlyWorlds now. Your folder is unchanged.',
  cutOne: '<names> is cut off from its OnlyWorlds tools. It stays stopped until you press Start.',
  cutMany: '<names> are cut off from their OnlyWorlds tools. It stays stopped until you press Start.',
  cutNone: 'No AI can attach. It stays stopped until you press Start.',
  notRunningBox: 'The service is not running. No AI reaches this world through OnlyWorlds now. Your folder is unchanged.',
  failedBox: 'The service could not be started, so no AI can read this world. Atlas works as usual.',
  reasonWait: 'It did not start within 10 seconds. Press Start to try again.',
  reasonNotOurs: "Another program already holds the service's place on this computer, so it cannot start. Close any other copy of OnlyWorlds, then press Start.",
  reasonElevated: 'OnlyWorlds was started as an administrator, so the service did not start. Close OnlyWorlds and open it again as yourself.',
  // §2g.2
  asks: '<name> wants to read <world>. Nothing has been read yet.',
  allow: 'Allow',
  allowAlways: 'Allow always for <name>',
  notNow: 'Not now',
  named: 'It named itself “<client>” when it connected; a name proves nothing.',
  courtesy: 'This question is a courtesy: the token locks the door, and any program can give itself a name.',
  unnamed: 'An unnamed program',
  unnamedLower: 'an unnamed program',
  // gate 1's rulings (B-N11): an unnamed question's presses, for a screen reader
  allowUnnamed: 'Allow for an unnamed program, <world>',
  notNowUnnamed: 'Not now for an unnamed program, <world>',
  // §2g.3
  attached: 'Attached',
  connectAnAI: 'Connect an AI',
  cutOff: 'Cut off',
  disconnected: 'Disconnected',
  wantsToRead: 'Wants to read',
  notNowRow: 'Not now · asked again when it reconnects',
  readingNow: 'Reading now',
  lastRead: 'last read',
  nothingYet: 'nothing read yet',
  read: 'Read',
  writeLater: 'Write later',
  mayDo: 'May do',
  mayDoText: 'Can read this world. Cannot change it.',
  reachesBy: 'Reaches by',
  reachesByText: 'The local service',
  askedFirst: 'Asked first',
  allowedAlways: 'Allowed always',
  once: 'Allowed this time; asked again next time',
  reset: 'Reset',
  // ends the attachment; the AI's app links again at once, so the press is named for what the person gets
  disconnect: 'Ask again',
  again: 'Its next read asks you first.',
  showWhat: 'Show what it did',
  lastReadLabel: 'Last read',
  // §2g.4
  recordHead: 'What touched this world',
  recordWho: 'What <name> did',
  showAll: 'Show all',
  all: 'All',
  reads: 'Reads',
  changes: 'Changes',
  problems: 'Problems',
  today: 'Today',
  yesterday: 'Yesterday',
  tool: 'Tool',
  address: 'Address',
  world: 'World',
  asked: 'Asked',
  answered: 'Answered',
  names: 'Names',
  file: 'File',
  who: 'Who',
  by: 'By',
  notYet: 'not yet: the answer comes whole',
  whoFile: 'the file does not say',
  cancelled: 'Cancelled',
  newN: '<n> new',
  // gate 1's rulings (guess 7): an empty filter, in the mock's words
  noProblems: 'No problems.',
  nothingMatches: 'Nothing here matches.',
  andMore: 'and <n> more',
  // §2g.5
  couldNotRead: 'The service could not read <file>:',
  others: 'the other <n> elements read as before',
  readAgain: 'Read it again',
  showFile: 'Show the file',
  // their names for a screen reader, with the file (the owner's ruling on run 1, N6)
  readNamedAgain: 'Read <file> again',
  showFileNamed: 'Show the file <file>',
  worldMisnamed: "This world's folder holds <found> where it needs <wanted>. Rename <found> to <wanted>, then read the world again.",
  worldFault: "This world's world.json cannot be read: ",
  worldUnreadable: "This world's world.json cannot be read.",
  sameWorldHeld: 'Another folder open here has the same world id.',
  nodeFailed: 'The service keeps stopping while it reads this world.',
  problemOne: '<n> problem',
  problemMany: '<n> problems',
  // §2g.6
  allowedAlwaysFoot: 'Allowed always:',
  footNone: 'No AI is allowed always: each is asked when it first connects.',
  // §2g.7 and state 1
  leadNoWorld: 'No world is open. Once one is, these can attach to it, and every request they make shows here.',
  leadEmpty: 'Nothing is attached to <world>. These can attach, and every request they make will show here, newest first, with each file in the folder that changes.',
  yourAI: 'Your AI',
  yourAIText: 'Claude Code, Codex or Claude Desktop connects through the local service, on this computer only, and may read the world. The first time, you are asked.',
  later: 'An Obsidian vault and a game engine project come later.',
  changesToday: 'Changes today',
  // §2g refusals
  answerFailed: 'OnlyWorlds could not save that answer. Try again.',
  resetFailed: 'OnlyWorlds could not save the change, so nothing was reset. Try again.',
  showRefused: 'That file is not in a world OnlyWorlds holds, so it cannot be shown.',
  programMissing: "The service's program is missing, so OnlyWorlds cannot connect an AI here.",
  // §2h, §8.6
  copySetup: 'Copy the setup',
  setupHint: 'For any other AI: a few lines for its MCP settings',
  copied: 'Copied',
  connected: 'Connected',
  remove: 'Remove',
  copy: 'Copy',
  connectApp: 'Connect <app>',
  removeFor: 'Remove for <app>',
  connect: 'Connect',
  listsAs: 'Your AI will list this as onlyworlds-local. If it already lists onlyworlds, keep both: that one reaches worlds kept at onlyworlds.com, this one reaches worlds in folders on this computer.',
  ccAsk: "Connect <app>? OnlyWorlds adds itself to <app>'s own list of MCP servers, as onlyworlds-local. Nothing else there changes, and you can remove it here.",
  done: 'Connected. Start <app> again to see OnlyWorlds.',
  already: 'Already connected.',
  // gate 1's rulings (B-N10): Claude Code or Codex answering changed with OnlyWorlds not connected
  changedNotIn: "<app>'s settings changed, but OnlyWorlds is not in them. Look at them before you start <app>.",
  halfDesktop: "One of Claude Desktop's two settings files changed and the other did not. Check that both list onlyworlds-local before you start Claude Desktop.",
  nochange: "<app>'s settings did not change. Look at them before you start <app>.",
  removed: 'Removed. Start <app> again.',
  removeNone: '<app> was not connected to OnlyWorlds on this computer.',
  notFound: '<app> was not found on this computer. To connect it yourself, run this:',
  notFoundNoCopy: '<app> was not found on this computer. Copy the setup and add it yourself.',
  unsafe: "<app>'s settings file could not be changed safely, so nothing was changed.",
  writeFailed: "OnlyWorlds could not confirm the change to <app>'s settings file. Look at it before you start <app>.",
  timedOut: '<app> did not answer in time, so OnlyWorlds cannot say whether it is connected. Try again.',
  cmdFailed: '<app> did not accept the change, so OnlyWorlds cannot say whether it is connected. Copy the setup and add it yourself.',
  badRequest: "OnlyWorlds cannot write this path into <app>'s settings. Copy the setup and add it yourself.",
  // §2i
  stripOn: 'Service running',
  stripOnWhere: '· this computer only',
  stripStarting: 'Service starting',
  stripStopped: 'Service stopped',
  stripNotRunning: 'Service not running',
  /** the AI part folded to one line, on a system with no service (macOS and Linux at rung one) */
  stripNoService: 'Connecting an AI app works only on Windows.',
  stripAttached: 'Attached',
  stripReading: 'Reading now',
  stripAsks: 'Asks to connect',
  stripNotNow: 'Not now',
  stripDisconnected: 'Disconnected',
  stripCutOff: 'Cut off',
  moreN: '<n> more',
  element: 'element',
  elements: 'elements',
  // the bar, the row above Atlas
  app: 'OnlyWorlds',
  atlas: 'Atlas',
  folder: 'Folder',
  tools: 'Tools',
  openingTool: 'Opening <tool>',
  toolNotOpened: '<tool> did not open. Press it again.',
  toolOpen: '<tool> is open.',
  openFolderFirst: 'Open a folder in Atlas first.',
  notSaved: 'Your last changes in Atlas are not saved yet.',
} as const;

/** The 22 element types, in the SDK's order: singular → plural (§8.5). */
export const TYPES: Record<string, string> = {
  character: 'characters', creature: 'creatures', species: 'species', family: 'families', collective: 'collectives',
  institution: 'institutions', location: 'locations', object: 'objects', construct: 'constructs', ability: 'abilities',
  trait: 'traits', title: 'titles', language: 'languages', law: 'laws', event: 'events', narrative: 'narratives',
  phenomenon: 'phenomena', relation: 'relations', map: 'maps', pin: 'pins', marker: 'markers', zone: 'zones',
};
/** The singular for "a <type>" takes "an" for these (§8.5). */
export const AN = new Set(['object', 'event', 'institution', 'ability']);

/** A kind inside a sentence is always lower case; a type that is none of the 22 is the type as sent. */
export function plural(type: unknown): string {
  const t = typeof type === 'string' ? type : String(type ?? '');
  const low = t.toLowerCase();
  return TYPES[low] ?? t;
}
export function singular(type: unknown): string {
  const t = typeof type === 'string' ? type : String(type ?? '');
  const low = t.toLowerCase();
  return low in TYPES ? low : t;
}

/** The four shown names the service knows (its §8.10), for a name with no attachment to take one from. */
export const KNOWN_SHOWN: Record<string, string> = {
  'claude-code': 'Claude Code',
  'claude-ai': 'Claude',
  'codex-mcp-client': 'Codex',
  'local-agent-mode-onlyworlds-local': 'Claude (agent mode)',
};

/** The three AI apps Connect knows, by the service's client id (§2h). */
export const APPS: Array<[string, string]> = [
  ['claude-code', 'Claude Code'],
  ['codex', 'Codex'],
  ['claude-desktop', 'Claude Desktop'],
];

/** Numbers of 1,000 or more with a comma (§2k). */
export function num(n: number): string {
  return String(Math.trunc(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** A sentence with its `<x>` filled in: an array of text and values, never markup. */
/** A sentence's part: words, a value cut at 80 (`v`), a value shown whole and wrapped (`w`, gate 1 B-N8), bold, code. */
export type Part = string | { v: string } | { w: string } | { b: Part[] } | { code: string };
export function fill(t: string, vals: Record<string, Part | Part[] | number>): Part[] {
  const out: Part[] = [];
  const re = /<(\w+)>/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(t))) {
    if (m.index > last) out.push(t.slice(last, m.index));
    const x = vals[m[1]];
    if (Array.isArray(x)) out.push(...x);
    else if (typeof x === 'number') out.push(num(x));
    else if (x !== undefined) out.push(x);
    last = re.lastIndex;
  }
  if (last < t.length) out.push(t.slice(last));
  return out;
}
/** The words of a filled sentence, as text (for names and announcements). */
export function textOf(parts: Part[] | Part): string {
  if (Array.isArray(parts)) return parts.map(textOf).join('');
  if (typeof parts === 'string') return parts;
  if ('v' in parts) return shown(parts.v);
  if ('w' in parts) return shown(parts.w);
  if ('code' in parts) return shown(parts.code);
  return textOf(parts.b);
}

// ---- a value the service sends, as the person reads it (§2k) ----

const HIDDEN = /[\u0000-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF0-\uFFFB]/;
const BREAK = /[\n\r\u2028\u2029\u0085\u000B\u000C]/;
/** Invisible characters past the first plane: the tags and the musical format marks (gate 1, B-N3). */
const hiddenAstral = (cp: number) => (cp >= 0xe0000 && cp <= 0xe007f) || (cp >= 0x1d173 && cp <= 0x1d17a);
/**
 * A value as drawn, unit by unit: each character as it is, a line break as a space, and each control,
 * direction or invisible character as one `\u` escape (`\u200B`; past the first plane, `\u{E0001}`).
 */
function units(s: unknown): string[] {
  const out: string[] = [];
  for (const ch of String(s ?? '').replace(/\r\n/g, '\n')) {
    const cp = ch.codePointAt(0)!;
    if (BREAK.test(ch)) out.push(' ');
    else if (cp > 0xffff ? hiddenAstral(cp) : HIDDEN.test(ch)) out.push(cp > 0xffff ? '\\u{' + cp.toString(16).toUpperCase() + '}' : '\\u' + ('000' + cp.toString(16).toUpperCase()).slice(-4));
    else out.push(ch);
  }
  return out;
}
/** Control, direction and invisible characters written as `\u` escapes, line breaks as spaces. */
export function shown(s: unknown): string {
  return units(s).join('');
}
/**
 * Cut at 80 characters with `…`, counting the characters drawn (an escape counts each of its own)
 * and never cutting inside an escape (gate 1, B-N3); `whole` is the uncut text, for its tooltip.
 */
export function cut80(s: unknown): { text: string; whole: string; cut: boolean } {
  const u = units(s);
  const whole = u.join('');
  const len = (x: string) => Array.from(x).length;
  if (len(whole) <= 80) return { text: whole, whole, cut: false };
  let n = 0;
  let text = '';
  for (const x of u) {
    if (n + len(x) > 80) break;
    n += len(x);
    text += x;
  }
  return { text: text + '…', whole, cut: true };
}

/** Names joined "A", "A and B", "A, B and C"; an unnamed program not first is written lower case. */
export function joinNames(list: Array<string | null>): { parts: Part[]; n: number } {
  const seen: Array<string | null> = [];
  for (const n of list) if (!seen.includes(n)) seen.push(n);
  const parts: Part[] = [];
  seen.forEach((n, i) => {
    if (i) parts.push(i === seen.length - 1 ? ' and ' : ', ');
    if (n === null) parts.push(i ? SAY.unnamedLower : SAY.unnamed);
    else parts.push({ v: n });
  });
  return { parts, n: seen.length };
}

// ---- times (§2k): the computer's own clock ----

export function hhmm(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** `Today`, `Yesterday`, or the day as `22 Nov`. */
export function dayOf(iso: string, now: Date): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const a = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const t = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const days = Math.round((t - a) / 86_400_000);
  if (days === 0) return SAY.today;
  if (days === 1) return SAY.yesterday;
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}
