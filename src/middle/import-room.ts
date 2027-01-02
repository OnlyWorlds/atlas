/**
 * Import & export room (DESIGN_IMPORT.md). One scrolling panel, two halves:
 *
 *   Bring in  — drop / paste / pick OnlyWorlds JSON → live review (format,
 *               counts, target world, validation + copy-fix-prompt, conflicts)
 *               → import. Full-world JSON defaults to a NEW world; loose lists
 *               (or "merge" mode) reconcile into the current world.
 *   Take out  — export the current world (or a by-type subset) as the
 *               onlyworlds.com world export (the keel envelope).
 *
 * The reconcile core (parse → validate → reconcile → ImportPlan) is pure and
 * lives in src/import/; this room is its surface. Mode A writes a new world
 * folder; Mode B merges into the active world (convention #81-85).
 */

import { isAtlasOnlyStorage } from '../core/browser-worlds';
import { takeBringInAsWorld, takeBringInName } from '../core/bring-in-intent';
import { getActiveStore } from '../core/active-store';
import { ELEMENT_ICONS, SPATIAL_TYPES } from '../core/constants';
import { typeName } from '../core/type-words';
import { escapeText } from '../core/dom-utils';
import { getState, openingLine, patchSlice, subscribe } from '../core/state';
import { browserStorageDoorOpen, hasFolderMode } from '../core/capabilities';
import { isMemoryWorld } from '../core/memory-world';
import { requestPersistOnFirstBrowserWorld } from '../setup/world-parent';
import { BRING_IN_HASH, homeHash, importHash, navigate, parseHash } from '../core/router';
import { ALL_ELEMENT_TYPES, type Element, type ElementType, type PerElementFailure } from '../core/types';
import { polymorphicPairFor, sectionsFor } from '../editor/field-schema';
import { buildWorldExport, withWords } from '../import/export-world';
import { SEVERAL_BLOCKS_LINE, holdsSeveralBlocks, jsonFaultAdvice, jsonTextOf, parsePayload } from '../import/parse';
import { reconcile } from '../import/reconcile';
import { tickFor, type Differ, type Tick } from '../import/take-new';
import type { ConflictResolution, ImportPlan, ParseResult, ValidationIssue } from '../import/types';
import { generateFixPrompt, validatePayload } from '../import/validate';
import { findWorldByOwIdentity, saveRegistry, updateWorldEntry } from '../registry/registry';
import { entryIsViewOnly } from '../core/view-only';
import { mayChange, mayChangeWorld } from '../core/may-change';
import { isOwnPicture } from '../core/own-picture';
import { forAChat, namesHeld, type HeldNames } from '../import/held-names';
import { copyWhenReady } from '../ui/copy-text';
import { nearNames, type NearNames } from '../import/near-names';
import { normName } from '../import/normalize';
import {
  createWorldFromImportedData,
  importIntoActiveWorld,
} from '../setup/atlas-root-flow';
import { activateWorld } from '../sidebar/worlds-sidebar';
import { focusArrival } from '../ui/focus-arrival';
import { ToastManager } from '../ui/toast-manager';
import { detailsContext, showProblem } from '../ui/problem-fixes';
import { buildFailureDetails } from '../core/problems';
import { PlainError } from '../core/plain-error';
import { isWorldFile, openWorldFileFrom, startsLikeWorldFile, WORLD_FILE_ACCEPT } from '../ui/open-world-file';
import { downloadWorldFromClick } from '../ui/download-world';
import { mayCopy } from '../ui/hidden-copy-modal';
import { filesWhereOf } from '../core/browser-worlds';
import { forPointer } from '../core/pointer';
import { appWords } from '../core/app-words';
import { buildNamesIndex } from '../import/names-index';
import { WORLD_FILE_MAX_BYTES } from '../store/world-tree';
import { bringUrl, exportLine, fileText, foreignFile, foreignJson, foreignText, NOTES_LINE, type Foreign } from '../import/foreign';
import { mountImportNames, namesById, nothingOpen, type NamesOpen } from './import-names';
import { mountPairs, noPairsOpen, type PairsOpen, type PairsView } from './import-pairs';
import { addToHtml, worldsToAddTo } from './import-into';
import { conflictHtml, countsHtml, countsRowHtml, createdLines, droppedLines, FIRST_NAMES, FIRST_SAID, mergedWords, saidHtml, saidLines, stayedOutWords, takeWords, type CountsOpen } from './import-review';

type Mode = 'new' | 'merge';
const NO_ELEMENTS: Element[] = [];

/**
 * Where the ways to bring notes in are written up, for somebody with a chat and no key: the docs' page on it, not
 * the toolkit repo (Titus, 2026-10-09). The page for AI agents and keys stood here until 1.131.0, and sent a
 * person with a chat away.
 */
const OW_NOTES_DOCS_URL = 'https://docs.onlyworlds.com/docs/tools/#bring-in-your-notes';

/**
 * IE7: a minimal valid full-world export. Doubles as format documentation —
 * a World block plus a few element arrays, with a name-based relation
 * (`birthplace` → the Location by name) to show how links resolve on import.
 */
const EXAMPLE_JSON = `{
  "World": {
    "name": "Example World",
    "description": "A tiny world showing the OnlyWorlds import format."
  },
  "Character": [
    { "name": "Ada the Cartographer", "birthplace": "Old Harbor" },
    { "name": "Bram Quill" }
  ],
  "Location": [
    { "name": "Old Harbor", "description": "A fog-wrapped port town." }
  ],
  "Object": [
    { "name": "The Brass Astrolabe" }
  ]
}
`;

/**
 * The full field whitelist, generated from the SDK FIELD_SCHEMA at runtime so
 * the prompt is schema-true forever: nothing in it has to be fetched, no drift (the schema-less prompt invited hallucinated fields
 * like Character.age, the toolkit's top import-failure class).
 * Grammar: bare = text · #field = number · field>Type = single link (value:
 * the target's name) · field>>Type = list of links.
 */
export function buildSchemaDigest(): string {
  const cap = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);
  const lines: string[] = [];
  for (const type of ALL_ELEMENT_TYPES) {
    const fields: string[] = [];
    const seen = new Set<string>();
    for (const section of sectionsFor(type)) {
      for (const f of section.fields) {
        if (f.name === 'name' || f.name.startsWith('atlas_') || seen.has(f.name)) continue;
        seen.add(f.name);
        const pair = polymorphicPairFor(type, f.name);
        if (pair) fields.push(pair.typeField, `${pair.idField}>Any`);
        else if (f.widget === 'number') fields.push(`#${f.name}`);
        else if (f.widget === 'single-link') fields.push(`${f.name}>${cap(f.target ?? 'element')}`);
        else if (f.widget === 'multi-link') fields.push(`${f.name}>>${cap(f.target ?? 'element')}`);
        else fields.push(f.name);
      }
    }
    lines.push(`${cap(type)}: ${fields.join(', ')}`);
  }
  return lines.join('\n');
}

/**
 * For when the person asks the chat what to do with its answer: where it goes, and one address for everything else
 * (1.175.0). Without it no chat that can't open pages could name the place; with it each one did, and none claimed to
 * have read the address. The conversion still needs nothing from either.
 */
const BRING_IN_AT = `https://atlas.onlyworlds.com/${BRING_IN_HASH}`;
/** A world that is there already takes it in itself: the other address would begin a new one. */
const THE_SAME_WORLD = 'https://atlas.onlyworlds.com, in the same world, under Data';
const whatComesAfter = (into: string, sees: string): string => 'What comes after, for when the person asks: they paste your JSON back into Atlas, where this prompt came from '
  + '(' + into + '). It is free, runs in the browser without an account, and shows what it found ' + sees + '. '
  + 'OnlyWorlds itself is an open standard for worldbuilding data: 22 element types with links between them, and free tools that read it. '
  + 'This prompt holds everything the conversion needs. For anything beyond it, https://www.onlyworlds.com/llms.txt is a short page that leads on to the tools, the docs and the API. '
  + 'If you cannot open web pages, say so and give the person that address.';

/**
 * D8: a copyable prompt that teaches any AI assistant to convert freeform notes
 * into OnlyWorlds import JSON. Sibling to validate.ts's fix-prompt — same idea,
 * pointed at creation rather than repair. Carries the FULL generated field
 * whitelist so the assistant never needs a schema lookup; key rules
 * adapted from the OnlyWorlds toolkit's parsing skill.
 */
export function buildConvertNotesPrompt(held = ''): string {
  return [
    'I have freeform worldbuilding notes I want to import into OnlyWorlds. Convert them into a single JSON object in this shape:',
    '',
    ...promptRules('the notes say', held !== ''),
    ...heldSaid(held),
    whatComesAfter(BRING_IN_AT, 'before anything becomes a world'),
    'Return only the JSON, nothing else: no code block around it, and no words before or after.',
    '',
    'My notes:',
    '<paste your notes here>',
  ].join('\n');
}

/**
 * The same shape, asked of a chat that has gone on with a world this folder holds (1.131.0): it has the story,
 * so there are no notes to paste, and what it calls "Number One" is told to come back as No. 1.
 */
export function buildWhatsNewPrompt(held: string): string {
  return [
    'More has happened in this chat since I last saved my world. Give me what is new or changed as one JSON object I can bring back into it, in this shape:',
    '',
    ...promptRules('was told in this chat', true),
    ...heldSaid(held),
    'If something already here has changed, write its whole text as it should read now, with what still holds. Leave out what has not changed.',
    whatComesAfter(THE_SAME_WORLD, 'before anything is added to the world'),
    'Return only the JSON, nothing else: no code block around it, and no words before or after.',
  ].join('\n');
}

/**
 * The same question with the world itself in it, as Copy JSON gives it. The names alone cure the doubles; only
 * a chat that sees the old text writes the new one in its place, where it else writes a note about it. Counted,
 * six chats each: a changed text told right 6 of 6 with the copy, 2 of 6 with the names.
 */
export function buildWhatsNewWithCopyPrompt(copy: string): string {
  return [
    'More has happened in this chat since I last saved my world. Give me what is new or changed as one JSON object I can bring back into it, in this shape:',
    '',
    ...promptRules('was told in this chat', true),
    'Below is my world as it stands. Whoever or whatever is in it keeps its name and its "id" exactly as written there, also where you have called it something else. For somebody already in it give only the fields that are new or changed. Leave out everybody who has not changed.',
    '',
    whatComesAfter(THE_SAME_WORLD, 'before anything is added to the world'),
    'Return only the JSON, nothing else: no code block around it, and no words before or after.',
    '',
    'My world as it stands:',
    copy,
  ].join('\n');
}

/** Who is already there, for a world that holds somebody. */
function heldSaid(held: string): string[] {
  return held ? [
    'These are already in my world, by type. Whoever or whatever is meant here goes by exactly this name, also where it is called something else. Make a new element only for somebody or something that is not in this list.',
    '',
    held,
    '',
  ] : [];
}

/** What an element may hold and how it is written: the middle of both prompts. `into`: it goes into a world that holds somebody. */
function promptRules(told: string, into: boolean): string[] {
  return [
    '- Top-level keys are element types in PascalCase, each holding an array of elements.',
    '- Every element needs a "name" (a non-empty string). Everything else is optional: sparse is valid.',
    '- Only the fields listed below exist, each only on the type it is listed under. Do not invent field names. A detail that deserves its own field can be a custom field prefixed x_ (like "x_mood": "grim"); when unsure, put it in "description".',
    '- Field grammar in the list: a bare field is text · #field is a number (dates are plain numbers in the world\'s own timeline) · field>Type is a single link, its value the target element\'s name · field>>Type is a list of links · field>Any links to an element of any type: its value the element\'s name, with that element\'s type in the _type field beside it (a Pin: "element_type": "Character", "element_id": "Aralia").',
    '- A link names an element of the type it takes: a group made as a Collective goes in "collectives", never in "characters".',
    `- Only reference elements you also include${into ? ', or one already in my world' : ''}. Prefer fields over tiny elements (physicality: "tall" beats a Trait named "Tall"). Only make elements for things specific to this world.`,
    `- Convert only what ${told}: add no people, places, events or details that are not in ${told === 'the notes say' ? 'them' : 'it'}.`,
    into ? '- No "World" block: this goes into a world I already have.' : '- Optionally add a "World" block with "name" and "description" to make it a full world.',
    '',
    'Example of the shape (two elements, sparse on purpose; note the JSON keys are the bare field names, and the # and > marks below are list notation only):',
    '',
    `{${into ? '' : '"World": {"name": "Emberfall"}, '}"Character": [{"name": "Aralia", "birth_date": 312, "birthplace": "Vallaki", "friends": ["Bram"], "x_mood": "grim"}, {"name": "Bram"}], "Location": [{"name": "Vallaki", "description": "A walled river town."}]}`,
    '',
    'The field list per type:',
    '',
    buildSchemaDigest(),
    '',
  ];
}

/**
 * Where a JSON.parse failure sits, as " near line 3, column 14", or "" when
 * the browser did not say. Only the position is read out of the
 * engine's message (V8: "at position N", newer V8 also "(line L column C)";
 * Firefox: "at line L column C"); the message itself is never shown, since
 * its wording differs by browser and quotes the user's text.
 */
export function jsonErrorWhere(text: string, err: unknown): string {
  const raw = err instanceof SyntaxError ? err.message : '';
  const lc = /line (\d+) column (\d+)/i.exec(raw);
  if (lc) return ` near line ${lc[1]}, column ${lc[2]}`;
  const p = /position (\d+)/i.exec(raw);
  if (!p) return '';
  const pos = Math.min(Number(p[1]), text.length);
  const before = text.slice(0, pos);
  const line = before.split('\n').length;
  const column = pos - before.lastIndexOf('\n');
  return ` near line ${line}, column ${column}`;
}

/**
 * The line for text that is not valid JSON, after `lead` ("Not valid JSON"): where, then what to do. A
 * reply of several code blocks with no one block of JSON says so alone, in one line. `text` is what was
 * parsed (`jsonTextOf`'s answer); the blocks are counted in `pasted`, the reply as it came.
 */
export function jsonFaultLine(lead: string, text: string, err: unknown, pasted: string = text): string {
  if (holdsSeveralBlocks(pasted)) return SEVERAL_BLOCKS_LINE;
  return `${lead}${jsonErrorWhere(text, err)}. ${jsonFaultAdvice(text)}`;
}

const ASK_WORDS = 'Copy the question for it';
const QUESTION_COPIED = 'Question copied. Paste it into the chat that went on with your world.';

/** Characters of JSON one chat takes in a paste and still has room to answer: some 30,000 tokens (1.129.0). */
export const CHAT_TAKES = 100_000;

/**
 * The line beside Copy JSON: what the copy is for, true of what is ticked. It is the world as it stands
 * here: what an older chat has made since is not in it, and the line says to bring that in first. `long`
 * stands after it when one chat may not take it all. Nothing ticked says nothing.
 */
export function copyForLine(characters: number, ticked: number, types: number): { knows: string; long: string } {
  if (ticked === 0) return { knows: '', long: '' };
  return {
    knows: `Paste it into a new chat, and it knows ${ticked === types ? 'your world' : 'this part of your world'} as it stands here.`,
    long: characters > CHAT_TAKES ? 'This is long for one chat. Untick types to copy less.' : '',
  };
}

const lengthMemo = new WeakMap<readonly Element[], Map<ElementType, number>>();
/** How many characters each type's elements come to as Copy JSON writes them, counted once per list (a little over: the copy leaves Atlas's own fields out). */
function lengthsByType(elements: readonly Element[]): Map<ElementType, number> {
  let m = lengthMemo.get(elements);
  if (!m) {
    m = new Map();
    // The copy nests each element three levels deep: its lines carry that indent.
    for (const e of elements) m.set(e.type, (m.get(e.type) ?? 0) + JSON.stringify([[[e]]], null, 2).length);
    lengthMemo.set(elements, m);
  }
  return m;
}

/** The clipboard refused a write (no focus, or the permission is off). */
export const CLIPBOARD_BLOCKED = import.meta.env.VITE_ATLAS_SHELL ? appWords('clip.blocked') : 'The browser did not let Atlas use the clipboard. Click in the page, then try again.';

/**
 * The review's list of what to check, with the note on what Import does with each kind. A row leads with
 * its line, which names the field as the editor labels it; the path follows as the locator, quieter (the
 * copied fix prompt keeps the path first). The note's sentences are held to the import's own behaviour
 * (tests/unit/import-review-words.test.ts).
 */
export function importIssuesHtml(issues: ValidationIssue[]): string {
  if (issues.length === 0) {
    return `<p class="atlas-import-ok"><span class="material-symbols-outlined">check_circle</span> Looks well-formed.</p>`;
  }
  const shown = issues.slice(0, 6);
  const more = issues.length - shown.length;
  return `
    <div class="atlas-import-issues" data-role="issues">
      <div class="atlas-import-issues-head">
        <span><span class="material-symbols-outlined">warning</span> ${issues.length} thing${issues.length === 1 ? '' : 's'} to check</span>
        <button type="button" class="atlas-btn-ghost" data-action="copy-fix">Copy fix prompt</button>
      </div>
      <ul class="atlas-import-issue-list">
        ${shown.map(i => `<li><span class="atlas-import-issue-line">${escapeText(i.issue)}</span> <code class="atlas-import-issue-path">${escapeText(i.path)}</code></li>`).join('')}
        ${more > 0 ? `<li class="is-dim">+${more} more…</li>` : ''}
      </ul>
      <p class="atlas-import-issues-note">Import still runs: a list of an unknown type is left out, an element with no name skipped, an unknown field dropped, a broken or wrongly shaped link removed, a field that takes a whole number left out when it holds anything else, and any other value of the wrong kind kept as written. A link by name to an element of another type is removed too; a link by id is kept as written. A Pin's "element" is not read: the Pin keeps the link in its "element_id", and a Pin with only "element" comes in with no element. A Pin with no "element_type" loses a link written as a name; one written as an id is kept, and its type is filled in when the import or the world holds that element. A Pin whose "element_type" names no element type is read as one with none. An element that is already in the world takes no link by id to something that is not here or is of another type, and with "Add to what's there" no value of the wrong kind. Paste the fix prompt to your AI to repair the source.</p>
    </div>
  `;
}

/** Rough token estimate for the size hint (chars/4 is close enough for UI). */
function estimateTokens(s: string): number {
  return Math.round(s.length / 4);
}

/**
 * A loaded payload carried across a WORLD switch. The
 * room remounts per world (DESIGN conv. 109); "load a file, then
 * click the world to merge it into" is the flow the earlier room-stable switch
 * kept on purpose, so the payload rides across and the review re-renders for
 * the new world. Leaving for another ROOM still drops it, as it always did.
 */
/**
 * The world pressed under "Or add it to a world you have" (1.129.0): its room comes up with this import as a
 * merge into it, whatever its default would be. Held from the press until the payload is dropped, the world
 * did not open, or another one did.
 */
let addInto: string | null = null;
/** That world is on its way: until it is open, or did not open, nothing else in the review can be pressed. */
let addIntoOpening = false;
/** The mounted room's review, drawn again: the room that asked may have been replaced while the world opened. */
let reviewAgain: (() => void) | null = null;
let carriedPayload: { text: string; sourceLabel: string; pasted: boolean; typedName?: string } | null = null;

export function mountImportRoom(target: HTMLElement, toasts: ToastManager): () => void {
  // The folder half of the AI story: only where it is true, a real
  // folder (not a world in browser storage, which no other program can reach).
  const activeId = getState().active?.worldId;
  // Came to bring something in as a world while another was open (#856).
  let asWorld = takeBringInAsWorld();
  /** Counts the room's copies: a slow one is not written over what a later press put on the clipboard. */
  let copies = 0;
  const openRow = getState().registry.worlds.find(w => w.id === activeId);
  const inBrowser = isAtlasOnlyStorage(openRow);
  // A world only being read, in a window that can keep none: nothing can be brought in anywhere.
  const outOnly = isMemoryWorld(openRow) && !hasFolderMode() && !browserStorageDoorOpen();
  // With no world open there is no folder to edit (#856's second gate, S5).
  const agentLine = activeId && hasFolderMode() && !inBrowser
    ? '<p class="atlas-import-ai-note">Or let an AI assistant edit this world\'s folder directly: Atlas shows its changes when you come back to this window.</p>'
    : '';
  target.innerHTML = '';
  const root = document.createElement('div');
  root.className = 'atlas-import-room';
  target.appendChild(root);

  root.innerHTML = `
    <header class="atlas-room-header">
      <h1>Data</h1>
      <p class="atlas-room-subtitle">${outOnly ? 'Take this world out as an OnlyWorlds file.' : activeId
        ? 'Take your world out as an OnlyWorlds file, or bring in anything in the OnlyWorlds format, whatever made it.'
        : 'Bring in a file, notes or JSON: a world file opens as it is, and OnlyWorlds JSON (an AI assistant can turn notes into it) becomes a world when you press Create world.'}</p>
      ${activeId ? '' : '<a class="atlas-btn-link atlas-import-back" href="#/" data-action="back-to-start">Back to start</a>'}
    </header>
    <div class="atlas-room-tabs" role="tablist">
      <button type="button" class="atlas-room-tab is-active" data-tab="in" role="tab" ${outOnly ? 'hidden' : ''}>
        <span class="material-symbols-outlined">download</span> Bring in
      </button>
      <button type="button" class="atlas-room-tab" data-tab="out" role="tab">
        <span class="material-symbols-outlined">upload</span> Take out
      </button>
    </div>
    <div class="atlas-import-body">
      <div class="atlas-import-panel" data-panel="in" role="tabpanel">
        <p class="atlas-import-lead">Anything in the OnlyWorlds format comes in here: a world from onlyworlds.com, a world file (.owworld, or the .zip Atlas saves), loose elements, or JSON an AI assistant made from your notes. ${forPointer('Drop it or paste it', 'Choose it or paste it')}; you review it before it lands.</p>
        <div class="atlas-import-ai">
          <p class="atlas-import-ai-lead atlas-import-ask" data-role="ask" hidden>Has a chat gone on with <bdi data-role="ask-world"></bdi> since you saved it? <button type="button" class="atlas-btn-link" data-action="ask-whats-new">${ASK_WORDS}</button> and paste it there. It carries your world as it stands, so the chat can tell what is new. Then paste its answer below. Little room left in that chat? <button type="button" class="atlas-btn-link" data-action="ask-names-alone">Copy it with the names alone</button>; its answer may leave something out.</p>
          <p class="atlas-import-ai-lead">Notes not in the format yet? <button type="button" class="atlas-btn-link" data-action="convert-prompt">Copy our prompt</button> and give it to an AI assistant with your notes, then paste the JSON it returns below. The prompt carries every field (~<span data-role="prompt-size"></span>k tokens) and asks the assistant to add nothing your notes do not say.<span data-role="prompt-names" hidden> It names <span data-role="prompt-who"></span> already in <bdi></bdi>.</span> <a class="atlas-btn-link" href="${OW_NOTES_DOCS_URL}" target="_blank" rel="noopener">More ways to convert</a>.</p>
          ${agentLine}
        </div>
        <div class="atlas-import-drop" data-role="drop" tabindex="0" title="Drop or click to choose a .json file, or a world file (.owworld or .zip)">
          <span class="material-symbols-outlined">place_item</span>
          <p class="atlas-import-drop-pointer">Drop a world or elements <b>.json</b>, or a world file <b>.owworld</b> or <b>.zip</b>, here</p>
          <span class="atlas-import-drop-sub atlas-import-drop-pointer">or click to choose a file</span>
          <p class="atlas-import-drop-touch">Tap to choose a world or elements <b>.json</b>, or a world file <b>.owworld</b> or <b>.zip</b></p>
          <input type="file" accept="application/json,.json,${WORLD_FILE_ACCEPT},.txt,.md,.html,.htm,.lk,.docx" data-role="file" hidden />
        </div>
        <textarea class="atlas-import-paste" data-role="paste" rows="6"
          placeholder="…or paste OnlyWorlds JSON: a full world export, or loose element lists"></textarea>
        <p class="atlas-import-live" data-role="live" hidden></p>
        <div class="atlas-import-paste-actions">
          <button type="button" class="atlas-btn-ghost" data-action="load">Load pasted JSON</button>
          <button type="button" class="atlas-btn-ghost" data-action="clear" hidden>Clear</button>
          <span class="atlas-import-example">
            <button type="button" class="atlas-btn-link" data-action="example-copy">Copy example JSON</button>
            <span class="atlas-import-example-sep">·</span>
            <button type="button" class="atlas-btn-link" data-action="example-download">Download example.json</button>
          </span>
        </div>
        <p class="atlas-import-error" data-role="error" hidden></p>
        <div data-role="review"></div>
      </div>
      <div class="atlas-import-panel" data-panel="out" role="tabpanel" hidden>
        <div data-role="export"></div>
      </div>
    </div>
  `;

  const dropEl = root.querySelector<HTMLElement>('[data-role="drop"]')!;
  const fileInput = root.querySelector<HTMLInputElement>('[data-role="file"]')!;
  const pasteEl = root.querySelector<HTMLTextAreaElement>('[data-role="paste"]')!;
  const liveEl = root.querySelector<HTMLElement>('[data-role="live"]')!;
  const errorEl = root.querySelector<HTMLElement>('[data-role="error"]')!;
  const reviewMount = root.querySelector<HTMLElement>('[data-role="review"]')!;
  const exportMount = root.querySelector<HTMLElement>('[data-role="export"]')!;
  const clearBtn = root.querySelector<HTMLButtonElement>('[data-action="clear"]')!;

  // Tabs: bring in | take out.
  const tabButtons = Array.from(root.querySelectorAll<HTMLButtonElement>('.atlas-room-tab'));
  const panelIn = root.querySelector<HTMLElement>('[data-panel="in"]')!;
  const panelOut = root.querySelector<HTMLElement>('[data-panel="out"]')!;
  function setTab(t: 'in' | 'out'): void {
    tabButtons.forEach(b => b.classList.toggle('is-active', b.dataset.tab === t));
    panelIn.hidden = t !== 'in';
    panelOut.hidden = t !== 'out';
  }
  tabButtons.forEach(b => b.addEventListener('click', () => setTab((b.dataset.tab as 'in' | 'out') ?? 'in')));
  if (outOnly) setTab('out');

  // ---- ephemeral parse/import state -----------------------------------------
  let parsed: ParseResult | null = null;
  let mode: Mode = 'new';
  let conflict: ConflictResolution = 'add';
  /** The person chose where it goes: no default moves it any more. */
  let modeChosen = false;
  /** Which counts stand opened into the names behind them. */
  let countsOpen: CountsOpen = { left: false, dropped: false, created: false };
  /** The types and names the person opened in the review. */
  let namesOpen: NamesOpen = nothingOpen();
  /** What the person ticked to take instead of theirs, for this text alone; every plan is made with it. */
  let ticks = new Map<string, Tick>();
  /** The open world as this review first read it, for an overwrite: what came while the review stands was shown to nobody. */
  let firstRead: ReadonlyMap<string, Element> | null = null;
  /** Which of the texts beside a tick stand open whole. */
  let pairsOpen: PairsOpen = noPairsOpen();
  let worldName = takeBringInName();
  /** The person wrote a name: no import puts another in its place. */
  let nameTyped = worldName !== '';
  let importing = false;

  const activeWorld = () => getState().active;
  const activeElements = (): Element[] => getState().data.elements;

  /** The exported world's id, when the payload carries one (envelope only). */
  const exportWorldId = (): string | null => {
    const id = parsed?.world?.id;
    return typeof id === 'string' && id.trim() ? id.trim() : null;
  };
  /**
   * The local world (if any) that already carries the export's world id — via
   * the handle-key convention OR the api-link fields (see
   * `findWorldByOwIdentity`; checking only the handle key let re-importing an
   * api-linked world's own export fork its identity). The
   * match's presence turns the mode choice into merge-into-it vs
   * import-a-separate-copy (Titus); its absence lets a new import
   * ADOPT the id (lossless).
   */
  const idMatchWorld = () => {
    const id = exportWorldId();
    if (!id) return null;
    return findWorldByOwIdentity(getState().registry, id) ?? null;
  };

  /**
   * The open world already holds something of this import, and the import is no world of its own (it
   * carries no world id, and no other name than the open world's): a second batch of one world. The merge
   * is then the first choice, since a quick press on the other makes a second world. A world of another
   * name that shares one word with this one stays a world: forty strangers in the open one are forty to
   * find and delete, a world too many is one.
   */
  let batchRead: { parsed: ParseResult; elements: Element[]; matched: boolean } | null = null;
  const secondBatch = (): boolean => {
    const aw = activeWorld();
    if (!parsed || !aw || exportWorldId()) return false;
    const named = typeof parsed.world?.name === 'string' ? normName(parsed.world.name) : '';
    if (named && named !== normName(aw.meta?.name ?? '')) return false;
    if (entryIsViewOnly(getState().registry.worlds.find(w => w.id === aw.worldId) ?? null)) return false;
    const elements = activeElements();
    if (batchRead?.parsed !== parsed || batchRead.elements !== elements) {
      batchRead = { parsed, elements, matched: reconcile(parsed, elements, { onConflict: 'skip' }).report.skipped > 0 };
    }
    return batchRead.matched;
  };

  /**
   * Where the import goes unless the person says otherwise. A full world whose id already exists locally:
   * MERGE (updating it is the usual intent on re-import). A second batch: MERGE. An unseen full world: new.
   * Loose lists: into the open world, unless there is none, it is view-only, or the person came through
   * Bring in a file, notes or JSON (#856).
   */
  const defaultMode = (): Mode => {
    if (idMatchWorld() || secondBatch()) return 'merge';
    if (parsed?.format === 'full-world') return 'new';
    const openEntry = getState().registry.worlds.find(w => w.id === activeWorld()?.worldId);
    return activeWorld() && !entryIsViewOnly(openEntry ?? null) && !asWorld ? 'merge' : 'new';
  };

  // ---------------------------------------------------------------------------
  // Bring in
  // ---------------------------------------------------------------------------

  /** Notes, or another app's export: nothing is wrong with it, and it says what one can do with it. */
  function showForeign(f: Foreign): void {
    showError('');
    errorEl.classList.add('is-kind');
    const act = (el: HTMLElement, words: string): HTMLElement => { el.className = 'atlas-btn-link'; el.textContent = words; return el; };
    const put = (line: string, words: string, el: HTMLElement): void => {
      const at = line.indexOf(words);
      errorEl.replaceChildren(line.slice(0, at), act(el, words), line.slice(at + words.length));
    };
    if (f.kind === 'notes') {
      const b = document.createElement('button');
      b.type = 'button';
      b.addEventListener('click', () => root.querySelector<HTMLButtonElement>('[data-action="convert-prompt"]')!.click());
      put(NOTES_LINE, 'copy our prompt', b);
      return;
    }
    const a = document.createElement('a');
    a.href = bringUrl(f);
    a.target = '_blank';
    a.rel = 'noopener';
    const { line, press } = exportLine(f);
    put(`${line}; ${press}.`, press, a);
  }

  function showError(msg: string): void {
    errorEl.classList.remove('is-kind');
    errorEl.textContent = msg;
    errorEl.hidden = false;
    parsed = null;
    reviewMount.innerHTML = '';
    clearBtn.hidden = false;
    // It stands under the box, below what a phone shows of the page. After its words are all in.
    queueMicrotask(() => errorEl.scrollIntoView?.({ block: 'nearest' }));
  }

  let lastIngest: { text: string; sourceLabel: string; pasted: boolean } | null = null;
  function ingest(pastedOrRead: string, sourceLabel: string, carried = false): void {
    // The press spoke of the import it was pressed on: anything else loaded goes where it would by itself.
    if (!carried) addInto = null;
    lastIngest = { text: pastedOrRead, sourceLabel, pasted: sourceLabel === 'The pasted text' };
    errorEl.hidden = true;
    window.clearTimeout(liveTimer); // the box's own word, still on its way, would come back under the review
    // A reply copied with its code fence loads as the JSON inside it.
    const text = jsonTextOf(pastedOrRead);
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch (err) {
      const other = foreignText(pastedOrRead);
      if (other) showForeign(other);
      else showError(jsonFaultLine(`${sourceLabel} isn't valid JSON`, text, err, pastedOrRead));
      return;
    }
    const result = parsePayload(raw);
    if (!result.ok) {
      const other = foreignJson(text);
      if (other) { showForeign(other); return; }
      showError(result.error ?? 'Unrecognized format.');
      return;
    }
    parsed = result;
    clearBtn.hidden = false;
    liveEl.hidden = true; // the review summary now carries the format read-out
    mode = defaultMode();
    modeChosen = false;
    conflict = 'add';
    countsOpen = { left: false, dropped: false, created: false };
    namesOpen = nothingOpen();
    ticks = new Map();
    firstRead = null;
    pairsOpen = noPairsOpen();
    if (!nameTyped) worldName = nameFor(result);
    takeAddInto();
    renderReview();
    // It opens under the box, below what a laptop or a phone shows: brought up whole, its button with it, or
    // from its head when it is taller than the page.
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    reviewMount.firstElementChild?.scrollIntoView?.({ block: 'nearest', behavior: still ? 'auto' : 'smooth' });
  }

  /** The world the person pressed is the open one now: this import goes into it, a choice they made. */
  function takeAddInto(): void {
    const open = activeWorld()?.worldId;
    if (!addInto || !open) return;
    if (open === addInto) { mode = 'merge'; modeChosen = true; } else addInto = null;
  }

  /** Open a world of theirs and bring the review along, as a merge into it. Nothing is written by this press. */
  async function openToAdd(worldId: string): Promise<void> {
    if (addIntoOpening || importing) return;
    addInto = worldId;
    addIntoOpening = true;
    renderReview();
    const ok = await activateWorld(worldId, toasts);
    addIntoOpening = false;
    // The press went with the page it stood on: the focus goes to the choice it made, in the review as it opens.
    if (ok) { focusArrival(() => document.querySelector<HTMLElement>('.atlas-middle input[name="imp-mode"][value="merge"]:checked')); return; }
    addInto = null;
    reviewAgain?.();
  }

  function clearLoaded(): void {
    parsed = null;
    addInto = null;
    nameTyped = false;
    lastIngest = null;
    pasteEl.value = '';
    hadLength = 0;
    errorEl.hidden = true;
    reviewMount.innerHTML = '';
    clearBtn.hidden = true;
    liveValidate();
  }

  // ---------------------------------------------------------------------------
  // Paste box: debounced live validation (IE6)
  // ---------------------------------------------------------------------------

  /**
   * IE6: surface parse/shape validity on the box itself. Neutral when empty,
   * green when the text is JSON with a recognizable OW shape, red otherwise with
   * the most granular error inline. Reuses parsePayload — no new logic, and it
   * never auto-loads (the load button stays the explicit step).
   */
  function liveValidate(): void {
    const typed = pasteEl.value.trim();
    pasteEl.classList.remove('is-valid', 'is-invalid');
    if (!typed) { liveEl.hidden = true; liveEl.textContent = ''; return; }
    const text = jsonTextOf(typed);

    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch (err) {
      const other = foreignText(typed);
      if (other) { setLive('note', other.kind === 'notes' ? NOTES_LINE : `${exportLine(other).line}.`); return; }
      pasteEl.classList.add('is-invalid');
      setLive('invalid', jsonFaultLine('Not valid JSON', text, err, typed));
      return;
    }
    const result = parsePayload(raw);
    if (!result.ok) {
      pasteEl.classList.add('is-invalid');
      setLive('invalid', result.error ?? 'No recognizable OnlyWorlds elements.');
      return;
    }
    pasteEl.classList.add('is-valid');
    const name = result.format === 'full-world' && typeof result.world?.name === 'string' && result.world.name.trim()
      ? ` "${result.world.name.trim()}"`
      : '';
    const kind = result.format === 'full-world' ? `Full world${name}` : 'Loose elements';
    setLive('valid', `${kind} · ${result.totalElements} element${result.totalElements === 1 ? '' : 's'}. Load to review.`);
  }

  function setLive(state: 'valid' | 'invalid' | 'note', msg: string): void {
    liveEl.hidden = false;
    liveEl.className = `atlas-import-live is-${state}`;
    liveEl.textContent = msg;
  }

  // ---------------------------------------------------------------------------
  // Review (built after a successful parse)
  // ---------------------------------------------------------------------------

  /** Merging goes into the world on the screen, so the counts can be said before the press. */
  const openIsTarget = (): boolean => { const m = idMatchWorld(); return !m || m.id === activeWorld()?.worldId; };

  /** A world that is not open has shown nothing to choose from: what it holds stays as it is. */
  const choiceNow = (): ConflictResolution => (openIsTarget() ? conflict : 'skip');

  /** The files under the open world's `media/`, for this import alone. */
  let pictures: { of: ParseResult; world: string | undefined; files: ReadonlySet<string> } | null = null;
  let readingPictures: Promise<void> | null = null;
  /** The pictures of this import that are a file of a world's folder (`core/own-picture.ts`). */
  const picturesNamed = (p: ParseResult): string[] => [...p.byType.values()].flat().concat(p.world ?? []).map(r => r.image_url).filter(isOwnPicture);
  async function readPictures(): Promise<void> {
    const of = parsed!;
    const world = activeWorld()?.worldId;
    const named = picturesNamed(of);
    const files = named.length === 0 ? [] : await getActiveStore()?.listMediaFiles().catch(err => { console.warn('[import] media/ could not be listed', err); return named; }) ?? [];
    pictures = { of, world, files: new Set(files) };
  }
  /** What of them the world holds. Until that is read none is said to be missing, and the review is drawn again once it is. */
  function filesHere(): ReadonlySet<string> {
    const of = parsed!;
    if (pictures?.of === of && pictures.world === activeWorld()?.worldId) return pictures.files;
    const named = picturesNamed(of);
    if (named.length > 0 && openIsTarget()) {
      readingPictures ??= readPictures().finally(() => { readingPictures = null; }).then(() => { if (parsed === of && !importing) renderReview(); });
    }
    return new Set(named);
  }

  function buildPlan(onConflictNow: ConflictResolution = choiceNow()): ImportPlan {
    // A world that is not open is measured once it is: until then the plan is of the import alone.
    const existing = mode === 'merge' && openIsTarget() ? activeElements() : NO_ELEMENTS;
    if (existing !== NO_ELEMENTS && !getState().data.loading) firstRead ??= new Map(existing.map(e => [e.id, e]));
    const sameWorld = mode === 'merge' && !!activeWorld() && idMatchWorld()?.id === activeWorld()!.worldId;
    const entry = getState().registry.worlds.find(w => w.id === activeWorld()?.worldId);
    // A view-only world takes no merge at all, and the review says that by itself.
    const seat = mode === 'merge' && !entryIsViewOnly(entry ?? null) ? { mayChange: (held: Element) => mayChange(entry, held), mayChangeWorld: mayChangeWorld(entry) } : { viewOnly: mode === 'merge' };
    const plan = reconcile(parsed!, existing, { onConflict: onConflictNow, matchByName: true, sameWorld, existingWorld: mode === 'merge' ? activeWorld()?.meta ?? undefined : undefined, ticks, firstRead: firstRead ?? undefined, ...(mode === 'merge' ? { pictures: filesHere() } : {}), ...seat });
    if (mode === 'new') {
      // The editable world name wins over the file's.
      plan.worldMeta = { ...(plan.worldMeta ?? {}), name: worldName.trim() || 'Imported world' };
    }
    return plan;
  }

  function renderReview(): void {
    if (!parsed) { reviewMount.innerHTML = ''; return; }

    const aw = activeWorld();
    const idMatch = idMatchWorld();
    // The numeric preview is reconciled against the ACTIVE world's elements, so
    // it is only accurate when the merge target IS the active world. Merging
    // into a matched-but-not-open world opens it first (at import time), so here
    // we state intent instead of counts.
    const mergeTargetIsActive = openIsTarget();
    const mergeTargetName = idMatch ? idMatch.name : (aw?.meta?.name ?? 'the current world');
    // A view-only world blocks every store mutation at the seam, so a merge
    // into it would surface as N per-element write failures —
    // say it once, up front, instead.
    const mergeTargetEntry = idMatch ?? getState().registry.worlds.find(w => w.id === aw?.worldId) ?? null;
    const mergeTargetViewOnly = mode === 'merge' && entryIsViewOnly(mergeTargetEntry);
    const accuratePreview = mode !== 'merge' || mergeTargetIsActive;
    // The open world is still being read: a merge now would take everybody in it for new.
    const opening = !aw && addIntoOpening;
    const reading = mode === 'merge' && mergeTargetIsActive && !!getState().data.loading;
    const plan = buildPlan();
    // A tick beside a text that is another one now has fallen: it does not come back with the old text.
    for (const d of plan.differs) if (!d.ticked) ticks.delete(d.key);
    const issues = validatePayload(parsed, mode === 'merge' && mergeTargetIsActive ? activeElements() : [],
      record => (plan.outcomes.get(record)?.action ?? 'insert') === 'insert');
    const r = plan.report;
    // A file from Save to file lists every type, the empty ones too.
    const typeCount = [...parsed.byType.values()].filter(list => list.length > 0).length;

    const isFull = parsed.format === 'full-world';
    const mergeFirst = !isFull || secondBatch();
    const newRadio = `<label class="atlas-import-radio"><input type="radio" name="imp-mode" value="new" ${mode === 'new' ? 'checked' : ''}/> <span>Import as a new world</span></label>`;
    const mergeRadio = aw ? `<label class="atlas-import-radio"><input type="radio" name="imp-mode" value="merge" ${mode === 'merge' ? 'checked' : ''}/> <span>Merge into <bdi>${escapeText(aw.meta?.name ?? 'the current world')}</bdi></span></label>` : '';
    const adopting = isFull && !!exportWorldId() && !idMatch;

    const refocus = keptFocus(reviewMount);
    reviewMount.innerHTML = `
      <div class="atlas-import-review">
        <div class="atlas-import-summary">
          <span class="atlas-import-badge ${isFull ? 'is-world' : 'is-loose'}">${isFull ? 'full world' : 'loose elements'}</span>
          ${isFull && parsed.world?.name ? `<span class="atlas-import-summary-name"><bdi>${escapeText(String(parsed.world.name))}</bdi></span>` : ''}
          <span class="atlas-import-summary-meta">${parsed.totalElements} element${parsed.totalElements === 1 ? '' : 's'} · ${typeCount} type${typeCount === 1 ? '' : 's'}</span>
        </div>
        <div class="atlas-import-contents" data-role="names"></div>

          ${idMatch ? `
            <p class="atlas-import-warn"><span class="material-symbols-outlined">info</span> <span>A world with this id already exists here as <b><bdi>${escapeText(idMatch.name)}</bdi></b>. Update it, or bring this in as a separate copy.</span></p>
          ` : ''}
          <div class="atlas-import-mode" data-role="mode">
            ${idMatch ? `
              <label class="atlas-import-radio"><input type="radio" name="imp-mode" value="merge" ${mode === 'merge' ? 'checked' : ''}/> <span>Merge into <bdi>${escapeText(idMatch.name)}</bdi> (update the existing world)</span></label>
              <label class="atlas-import-radio"><input type="radio" name="imp-mode" value="new" ${mode === 'new' ? 'checked' : ''}/> <span>Import as a separate new world</span></label>
            ` : (mergeFirst ? [mergeRadio, newRadio] : [newRadio, mergeRadio]).join('')}
            ${!aw && !idMatch ? addToHtml(worldsToAddTo(getState().registry), opening) : ''}
          </div>

          ${mode === 'new' ? `
            <label class="atlas-import-field">
              <span>New world name</span>
              <input type="text" class="atlas-import-name" data-role="world-name" value="${escapeText(worldName)}" />
            </label>
            ${adopting ? `<p class="atlas-import-subnote">Keeps its original world id, so it can link back to its world on onlyworlds.com.</p>` : ''}
          ` : ''}

          ${mode === 'merge' && mergeTargetIsActive ? conflictHtml(r, conflict) : ''}

          ${importIssuesHtml(issues)}

          ${accuratePreview ? `
          ${countsHtml(r, countsOpen, () => createdLines(plan.creates, nearHere(plan), 0, FIRST_NAMES))}
          ` : `
          <p class="atlas-import-subnote"><span class="material-symbols-outlined">info</span> <span>Opens <bdi>${escapeText(mergeTargetName)}</bdi> and brings in what it does not have yet. What it already has stays as it is; to add to that, open <bdi>${escapeText(mergeTargetName)}</bdi> from the sidebar first, and this import comes along.</span></p>
          `}
          <div class="atlas-import-slot" data-role="said-slot">${saidHtml(r, choiceNow())}</div>

          ${mergeTargetViewOnly ? `
          <p class="atlas-import-subnote is-warn"><span class="material-symbols-outlined">visibility</span> <span><bdi>${escapeText(mergeTargetName)}</bdi> is view-only. Nothing can be written into it, so import as a separate copy instead.</span></p>
          ` : ''}
          <p class="atlas-import-subnote" data-role="no-undo" ${r.taken.length ? '' : 'hidden'}><span class="material-symbols-outlined">info</span> <span>What is taken replaces your text, and there is no undo. To keep a copy first: Take out, Save to file.</span></p>
          <button type="button" class="atlas-btn-primary" data-action="import" ${importing || opening || reading || mergeTargetViewOnly ? 'disabled' : ''}>
            ${importing ? 'Importing…' : (mode === 'new' ? 'Create world' : mergeWords(plan, mergeTargetName))}
          </button>
          ${importing ? `<div class="atlas-import-progress" data-role="import-progress"><div class="atlas-import-progress-fill"></div><span class="atlas-import-progress-label">Writing 0 / ${r.created + r.updated + plan.adds.length + plan.takes.length}</span></div>` : ''}
      </div>
    `;
    drawNames(plan);
    const pairsHost = reviewMount.querySelector<HTMLElement>('#imp-left');
    pairs = pairsHost && mountPairs(pairsHost, {
      plan, open: pairsOpen, disabled: importing, onTick: tick,
      nameOf: namesById(buildNamesIndex(parsed, plan), plan, activeElements()),
    });
    wireReview(issues, plan);
    refocus();
  }

  const mergeWords = (plan: ImportPlan, target: string): string => `Merge into <bdi>${escapeText(target)}</bdi>${takeWords(plan.report)}`;

  /** Whom a new name may be here already, but for those the import speaks of itself; only for an import into the open world. */
  let nearOf: { plan: ImportPlan; near: NearNames } | null = null;
  function nearHere(plan: ImportPlan): NearNames | null {
    if (mode !== 'merge' || !openIsTarget()) return null;
    if (nearOf?.plan !== plan) nearOf = { plan, near: nearNames(activeElements(), new Set([...plan.outcomes.values()].flatMap(o => (o.action !== 'insert' && 'id' in o && typeof o.id === 'string' ? [o.id] : [])))) };
    return nearOf.near;
  }

  function drawNames(plan: ImportPlan): void {
    const existing = mode === 'merge' && openIsTarget() ? activeElements() : NO_ELEMENTS;
    const was = reviewMount.querySelector<HTMLElement>('[data-role="names"]')!;
    const host = was.cloneNode(false) as HTMLElement; // the listeners of an earlier drawing go with it
    was.replaceWith(host);
    mountImportNames(host, {
      index: buildNamesIndex(parsed!, plan, existing), plan, existing, open: namesOpen,
      merging: mode === 'merge' && openIsTarget(), worldRead: mode !== 'merge' || openIsTarget(), near: nearHere(plan),
    });
  }

  let pairs: PairsView | null = null;
  /** A tick makes the plan anew, and what the review says of it; the blocks stay as they stand, the keyboard with them. */
  function tick(lines: readonly Differ[], on: boolean): void {
    if (!parsed || importing) return;
    for (const d of lines) { if (on) ticks.set(d.key, tickFor(d)); else ticks.delete(d.key); }
    const plan = buildPlan();
    reviewMount.querySelector('.atlas-import-preview')!.innerHTML = countsRowHtml(plan.report, countsOpen);
    reviewMount.querySelector('[data-role="said-slot"]')!.innerHTML = saidHtml(plan.report, choiceNow());
    reviewMount.querySelector('[data-action="import"]')!.innerHTML = mergeWords(plan, idMatchWorld()?.name ?? activeWorld()?.meta?.name ?? 'the current world');
    reviewMount.querySelector<HTMLElement>('[data-role="no-undo"]')!.hidden = plan.report.taken.length === 0;
    drawNames(plan);
    pairs?.follow(plan);
    wireCounts(plan);
  }

  /** The presses of the parts a tick draws anew. */
  function wireCounts(plan: ImportPlan): void {
    for (const what of ['created', 'left', 'dropped'] as const) {
      reviewMount.querySelector<HTMLButtonElement>(`[data-action="${what}"]`)?.addEventListener('click', () => { countsOpen[what] = !countsOpen[what]; renderReview(); });
    }
    showRest('said-rest', () => saidLines(plan.report, choiceNow()).slice(FIRST_SAID));
  }
  function showRest(action: string, rest: () => string[]): void {
    reviewMount.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)?.addEventListener('click', e => {
      (e.currentTarget as HTMLElement).closest('li')!.outerHTML = rest().map(l => `<li>${l}</li>`).join('');
    });
  }

  function wireReview(issues: ValidationIssue[], plan: ImportPlan): void {
    reviewMount.querySelectorAll<HTMLInputElement>('input[name="imp-mode"]').forEach(el => {
      el.addEventListener('change', () => { mode = el.value as Mode; modeChosen = true; conflict = 'add'; renderReview(); });
    });
    reviewMount.querySelectorAll<HTMLButtonElement>('[data-action="add-into"]').forEach(b => {
      b.addEventListener('click', () => { void openToAdd(b.dataset.world!); });
    });
    reviewMount.querySelectorAll<HTMLInputElement>('input[name="imp-conflict"]').forEach(el => {
      el.addEventListener('change', () => { conflict = el.value as ConflictResolution; renderReview(); });
    });
    wireCounts(plan);
    showRest('created-rest', () => createdLines(plan.creates, nearHere(plan), FIRST_NAMES));
    showRest('dropped-rest', () => droppedLines(plan.report.droppedLinks).slice(FIRST_NAMES));
    const nameInput = reviewMount.querySelector<HTMLInputElement>('[data-role="world-name"]');
    nameInput?.addEventListener('input', () => { worldName = nameInput.value; nameTyped = true; });
    reviewMount.querySelector<HTMLButtonElement>('[data-action="copy-fix"]')?.addEventListener('click', () => {
      // Clipboard failures never go through showProblem: a clipboard
      // NotAllowedError would read as a folder permission problem.
      copies++;
      void navigator.clipboard.writeText(generateFixPrompt(issues))
        .then(() => toasts.success('Fix prompt copied'))
        .catch(() => toasts.error(CLIPBOARD_BLOCKED));
    });
    reviewMount.querySelector<HTMLButtonElement>('[data-action="import"]')?.addEventListener('click', () => void runImport());
  }

  async function runImport(): Promise<void> {
    if (!parsed || importing) return;
    // From the Data room with no world (#856) the new world is the point: land on its home.
    const fromWorldless = !activeWorld();
    // Import as new asks where the world lives first, as its own small step
    // (1.17, conv. 129): before `importing` is set, so a Cancel
    // leaves the review as it was.
    let where: 'folder' | 'browser' = 'browser';
    if (mode === 'new') {
      // Without the folder picker the answer is this browser: ask the browser
      // to keep worlds before the first await (contract §2.3).
      if (!hasFolderMode()) requestPersistOnFirstBrowserWorld(line => toasts.info(line, 10_000));
      const { askWhere } = await import('../ui/where-choice');
      const asked = await askWhere({
        title: 'Create world',
        action: 'Create world',
        purpose: 'A new world is a new folder.',
        toasts,
      });
      if (!asked || !parsed || importing) return;
      where = asked;
    }
    importing = true;
    const hadCreds = typeof parsed.world?.api_key === 'string' && parsed.world.api_key.trim().length > 0;
    renderReview(); // re-renders with the disabled button + progress bar
    // The plan is (re)built inside each branch — a merge into a matched world
    // rebuilds it AFTER opening that world, so it reconciles against the right
    // element set.
    const onProgress = (p: { done: number; total: number }) => {
      const el = reviewMount.querySelector<HTMLElement>('[data-role="import-progress"]');
      if (!el) return;
      const pct = p.total ? Math.round((p.done / p.total) * 100) : 100;
      const fill = el.querySelector<HTMLElement>('.atlas-import-progress-fill');
      const label = el.querySelector<HTMLElement>('.atlas-import-progress-label');
      if (fill) fill.style.width = `${pct}%`;
      if (label) label.textContent = `Writing ${p.done} / ${p.total}`;
    };
    // If the user loads ANOTHER payload while this import is still writing,
    // the completion path below must not stomp their fresh review — `parsed`
    // identity is the guard (the first import's clearLoaded() wiped a
    // second payload loaded mid-flight).
    const runParsed = parsed;
    const stillMine = () => parsed === runParsed;
    try {
      if (mode === 'new') {
        // Adopt the exported world id ONLY when nothing local already uses it —
        // otherwise a separate copy would collide with the existing world's
        // identity. The collision case chooses merge (below) or a fresh mint here.
        const eid = exportWorldId();
        const adoptWorldId = (parsed.format === 'full-world' && eid && !idMatchWorld()) ? eid : undefined;
        const plan = buildPlan();
        const { entry, applied } = await createWorldFromImportedData(plan, { name: worldName, onProgress, adoptWorldId, where });
        // The address follows the new world, as a sidebar switch keeps the room:
        // left on the old world's, the tab named it over the new world's
        // elements and a reload opened the old one again.
        navigate(fromWorldless ? homeHash(entry.id) : importHash(entry.id));
        toasts.success(`Created "${plan.worldMeta?.name ?? 'world'}" · ${applied.created} element${applied.created === 1 ? '' : 's'}`);
        reportFailures(applied.failures, stayedOutWords(plan.report));
        // The file carried API credentials — guide to the (separate, consent-gated) sync link.
        if (hadCreds) toasts.info('Imported as a local world. To sync it, use "Make online" in this world\'s settings.');
        if (stillMine()) {
          clearLoaded();
          // New world is now active — refresh the export side.
          renderExport();
        }
      } else {
        // Merge target: the id-matched world, else the active world. Open the
        // match first if it isn't already active, so the reconcile runs against
        // ITS elements — activation navigates to it, so the import room may
        // unmount; guard the DOM touches afterward (toasts are global).
        const idMatch = idMatchWorld();
        const targetId = idMatch?.id ?? activeWorld()?.worldId ?? null;
        if (!targetId) throw new PlainError('No world is open to import into. Open one from the sidebar, or import as a new world.');
        const targetName = idMatch?.name ?? activeWorld()?.meta?.name ?? 'world';
        // Fail fast on a view-only target (the UI disables the button, but the
        // room can be driven by keyboard/state races — one clear message beats
        // N per-element write failures).
        const targetEntry = getState().registry.worlds.find(w => w.id === targetId);
        if (entryIsViewOnly(targetEntry)) {
          throw new PlainError(`"${targetName}" is view-only. Import as a separate copy instead.`);
        }
        const choice = choiceNow(); // before the open below makes the target the open world
        if (targetId !== activeWorld()?.worldId) {
          const ok = await activateWorld(targetId, toasts);
          if (!ok) throw new PlainError(`Atlas could not open "${targetName}", so nothing was imported.`);
        }
        await readPictures();
        const plan = buildPlan(choice); // existing = the now-active target's elements
        const applied = await importIntoActiveWorld(plan, { onProgress });
        // Names are read more slowly than counts.
        toasts.success(`Merged into ${targetName} · ${mergedWords(plan.report, applied)}`, applied.leftSince.length ? 12_000 : undefined);
        reportFailures(applied.failures, stayedOutWords(plan.report), applied.unlinked);
        if (reviewMount.isConnected && stillMine()) {
          // The press goes with the review: the keyboard stands where the next thing comes in.
          const lost = !document.activeElement || document.activeElement === document.body || reviewMount.contains(document.activeElement);
          clearLoaded();
          renderExport();
          if (lost) dropEl.focus({ preventScroll: true });
        }
      }
    } catch (err) {
      console.error('[import] failed', err);
      // No retry button: a half-finished import run again could duplicate.
      showProblem(err, { doing: 'importing', toasts });
    } finally {
      importing = false;
      if (parsed) renderReview();
    }
  }

  function reportFailures(failures: readonly PerElementFailure[], dropped: string, unlinked = 0): void {
    const n = failures.length;
    if (n > 0) {
      // The per-element reasons ride in the Details block (scrubbed: no names).
      toasts.show(
        `${n} element${n === 1 ? '' : 's'} could not be saved to the world, so ${n === 1 ? 'it was' : 'they were'} left out. The rest were imported.${unlinked ? ` ${unlinked} link${unlinked === 1 ? '' : 's'} to ${n === 1 ? 'it' : 'them'} ${unlinked === 1 ? 'was' : 'were'} left out too.` : ''}`,
        'error',
        8000,
        { details: buildFailureDetails(failures, { ...detailsContext(), doing: 'importing' }) },
      );
    } else if (dropped) toasts.info(dropped);
  }

  // ---------------------------------------------------------------------------
  // Take out (export)
  // ---------------------------------------------------------------------------

  // No API key in an export. The box that offered it was on by default
  // and said the key was "needed to re-upload to onlyworlds.com": keel's import
  // never reads it and atlas's import drops it, while a prefixed write key reads
  // a private world with no PIN, so a shared file or a pasted "Copy JSON" was a
  // read pass for the whole world. Linking goes through Make Online.
  function renderExport(): void {
    const aw = activeWorld();
    const store = getActiveStore();
    if (!aw || !store) {
      exportMount.innerHTML = `<p class="atlas-room-hint">Open a world to export it.</p>`;
      return;
    }
    // Count populated types from the in-memory cache.
    const counts = new Map<ElementType, number>();
    for (const e of activeElements()) counts.set(e.type, (counts.get(e.type) ?? 0) + 1);
    const populated = ALL_ELEMENT_TYPES.filter(t => (counts.get(t) ?? 0) > 0);

    if (populated.length === 0) {
      // Still opening: nothing can be said yet of what this world holds.
      const hint = getState().data.loading ? openingLine(getState().data.loadingProgress) : 'This world has no elements yet; nothing to export.';
      exportMount.innerHTML = `<p class="atlas-room-hint">${hint}</p>`;
      return;
    }

    const contentTypes = populated.filter(t => !SPATIAL_TYPES.has(t));
    const spatialTypes = populated.filter(t => SPATIAL_TYPES.has(t));
    const totalEls = populated.reduce((sum, t) => sum + (counts.get(t) ?? 0), 0);
    const typeRow = (t: ElementType) => `
      <label class="atlas-import-type-row">
        <span class="material-symbols-outlined atlas-import-type-icon">${escapeText(ELEMENT_ICONS[t] ?? 'category')}</span>
        <span class="atlas-import-type-name">${escapeText(typeName(t, { many: true, world: null }))}</span>
        <span class="atlas-import-type-count">${counts.get(t)}</span>
        <input type="checkbox" value="${t}" checked />
      </label>`;

    // Where the world's files are decides what "the full copy" is (1.17,
    // contract §5.1): the folder, or the one-file download of a browser world.
    const outEntry = getState().registry.worlds.find(w => w.id === aw.worldId);
    const outInBrowser = filesWhereOf(outEntry) === 'browser';
    const outWholeFile = outInBrowser && outEntry?.demo !== true;
    exportMount.innerHTML = `
      <p class="atlas-share-section-hint">Download <b>${escapeText(aw.meta?.name ?? 'this world')}</b> as an onlyworlds.com world export, the same file the site downloads. Untick types to export a subset.</p>
      <p class="atlas-share-section-hint">${isMemoryWorld(outEntry) ? "The file holds the world's elements. Download the whole world holds its pages, saved charts and images too, in one file." : outInBrowser
        ? (outWholeFile
          ? (import.meta.env.VITE_ATLAS_SHELL ? appWords('export.staysInside') : "The file holds the world's elements. Pages, aliases, saved charts, notes, writing formatting and images stay in this browser. Download the whole world keeps all of it in one file.")
          // The tour world has no whole-world download.
          : "The file holds the world's elements. Pages, aliases, saved charts, notes, writing formatting and images stay with the tour world. Keep it at the end of the tour to download it whole.")
        : "The file holds the world's elements. Pages, aliases, saved charts, notes, writing formatting and images kept in the folder stay in your world folder, which is the full copy of your world."}</p>
      <div class="atlas-import-typelist">
        <label class="atlas-import-type-all">
          <input type="checkbox" data-role="all" checked />
          <span class="atlas-import-type-all-label">All types</span>
          <span class="atlas-import-type-all-count">${totalEls} element${totalEls === 1 ? '' : 's'}</span>
        </label>
        <div class="atlas-import-type-cols">
          <div class="atlas-import-type-col">
            ${contentTypes.map(typeRow).join('')}
          </div>
          <div class="atlas-import-type-col">
            ${spatialTypes.length ? spatialTypes.map(typeRow).join('') : '<p class="atlas-import-type-col-empty">No maps, pins, or zones yet</p>'}
          </div>
        </div>
      </div>
      <div class="atlas-import-export-actions">
        <button type="button" class="atlas-btn-primary" data-action="export">Save to file</button>
        ${outWholeFile ? '<button type="button" class="atlas-btn-ghost" data-action="download-whole">Download the whole world</button>' : ''}
        <span class="atlas-import-copy">
          <button type="button" class="atlas-btn-ghost" data-action="copy-json" aria-describedby="atlas-copy-for">Copy JSON</button>
          <span class="atlas-import-copy-for" id="atlas-copy-for" data-role="copy-for"><span data-role="copy-knows"></span> If an older chat has something newer, <button type="button" class="atlas-btn-link" data-action="bring-in-first">bring that in first</button>. <span data-role="copy-long"></span></span>
        </span>
      </div>
    `;
    const wholeBtn = exportMount.querySelector<HTMLButtonElement>('[data-action="download-whole"]');
    wholeBtn?.addEventListener('click', () => {
      const w = getState().registry.worlds.find(x => x.id === aw.worldId);
      if (w) void downloadWorldFromClick(w, toasts, on => { wholeBtn.disabled = on; wholeBtn.textContent = on ? 'Saving…' : 'Download the whole world'; });
    });

    const allBox = exportMount.querySelector<HTMLInputElement>('[data-role="all"]')!;
    const exportBtn = exportMount.querySelector<HTMLButtonElement>('[data-action="export"]')!;
    const copyJsonBtn = exportMount.querySelector<HTMLButtonElement>('[data-action="copy-json"]')!;
    // What Copy JSON is for, true of what is ticked: what a chat can take, and whether it is all of the world.
    const copyFor = exportMount.querySelector<HTMLElement>('[data-role="copy-for"]')!;
    const sizes = lengthsByType(activeElements());
    const updateBtnLabel = () => {
      const all = exportMount.querySelectorAll<HTMLInputElement>('.atlas-import-type-row input');
      const ticked = Array.from(all).filter(c => c.checked).map(c => c.value as ElementType);
      const checked = ticked.length;
      const line = copyForLine(ticked.reduce((sum, t) => sum + (sizes.get(t) ?? 0), 0), checked, all.length);
      copyFor.hidden = !line.knows;
      copyFor.querySelector('[data-role="copy-knows"]')!.textContent = line.knows;
      copyFor.querySelector('[data-role="copy-long"]')!.textContent = line.long;
      // Reflect the type-checkbox state on the all/none toggle.
      allBox.checked = checked === all.length;
      allBox.indeterminate = checked > 0 && checked < all.length;
      const suffix = checked === all.length ? '' : ` ${checked} type${checked === 1 ? '' : 's'}`;
      exportBtn.textContent = checked === all.length ? 'Save to file' : `Save${suffix} to file`;
      copyJsonBtn.textContent = checked === all.length ? 'Copy JSON' : `Copy${suffix} as JSON`;
      exportBtn.disabled = checked === 0;
      copyJsonBtn.disabled = checked === 0;
    };
    exportMount.querySelectorAll<HTMLInputElement>('.atlas-import-type-row input').forEach(c =>
      c.addEventListener('change', updateBtnLabel));
    updateBtnLabel();
    allBox.addEventListener('change', () => {
      exportMount.querySelectorAll<HTMLInputElement>('.atlas-import-type-row input')
        .forEach(c => { c.checked = allBox.checked; });
      updateBtnLabel();
    });
    copyFor.querySelector('[data-action="bring-in-first"]')!.addEventListener('click', () => {
      // The tab beside this one; the focus goes with the person, to its head.
      setTab('in');
      tabButtons.find(b => b.dataset.tab === 'in')?.focus();
    });
    exportBtn.addEventListener('click', () => void runExport());
    copyJsonBtn.addEventListener('click', () => void runCopyJson());
  }

  async function runExport(): Promise<void> {
    const store = getActiveStore();
    const aw = activeWorld();
    if (!store || !aw) return;
    const checked = Array.from(exportMount.querySelectorAll<HTMLInputElement>('.atlas-import-type-row input'))
      .filter(c => c.checked).map(c => c.value as ElementType);
    const all = exportMount.querySelectorAll('.atlas-import-type-row input').length;
    if (!await mayCopy(activeElements().filter(e => checked.includes(e.type)))) return;
    try {
      const data = await buildWorldExport(store, {
                types: checked.length === all ? undefined : new Set(checked),
      });
      const slug = (aw.meta?.name ?? 'world').replace(/[^a-z0-9]+/gi, '_').toLowerCase().replace(/^_+|_+$/g, '') || 'world';
      const date = new Date().toISOString().slice(0, 10);
      downloadJson(data, `onlyworlds_${slug}_${date}.json`);
      // A whole-world export is a copy of its elements outside this browser:
      // the line under its name says that it has only part of it (`core/where-kept.ts`).
      if (checked.length === all) {
        const next = updateWorldEntry(getState().registry, aw.worldId, { kept_export_at: new Date().toISOString() });
        saveRegistry(next);
        patchSlice('registry', next);
      }
      const n = checked.reduce((sum, t) => sum + (activeElements().filter(e => e.type === t).length), 0);
      toasts.success(`Exported ${n} element${n === 1 ? '' : 's'}`);
    } catch (err) {
      console.error('[export] failed', err);
      // Safe to run again: it only reads the world and offers the file.
      showProblem(err, { doing: 'exporting this world', retry: () => runExport(), toasts });
    }
  }

  /** IE4: the clipboard twin of runExport — same subset, same shape, no download. */
  async function runCopyJson(): Promise<void> {
    const store = getActiveStore();
    const aw = activeWorld();
    if (!store || !aw) return;
    const checked = Array.from(exportMount.querySelectorAll<HTMLInputElement>('.atlas-import-type-row input'))
      .filter(c => c.checked).map(c => c.value as ElementType);
    const all = exportMount.querySelectorAll('.atlas-import-type-row input').length;
    if (!await mayCopy(activeElements().filter(e => checked.includes(e.type)), 'Copy it')) return;
    // Reading the world and writing the clipboard fail for different reasons,
    // and a clipboard refusal must not be worded as a folder problem.
    const mine = ++copies;
    const json = buildWorldExport(store, {
      types: checked.length === all ? undefined : new Set(checked),
    }).then(data => {
      if (mine !== copies) throw new Error('another copy was asked for');
      return JSON.stringify(withWords(data, { part: checked.length !== all, readOnly: entryIsViewOnly(getState().registry.worlds.find(w => w.id === aw.worldId) ?? null) }), null, 2);
    });
    try {
      await copyWhenReady(json);
    } catch (err) {
      if (mine !== copies) return;
      console.error('[export] copy failed', err);
      const failed = await json.then(() => null, (e: unknown) => ({ e }));
      if (failed) showProblem(failed.e, { doing: 'exporting this world', retry: () => runCopyJson(), toasts });
      else toasts.error(CLIPBOARD_BLOCKED);
      return;
    }
    const n = checked.reduce((sum, t) => sum + (activeElements().filter(e => e.type === t).length), 0);
    toasts.success(`Copied ${n} element${n === 1 ? '' : 's'} as JSON`);
  }

  // ---- wire static controls -------------------------------------------------

  dropEl.addEventListener('dragover', e => { e.preventDefault(); dropEl.classList.add('is-over'); });
  dropEl.addEventListener('dragleave', () => dropEl.classList.remove('is-over'));
  // A world file opens as its own world (1.17, contract §5.2), never merged in: by its name
  // (`.owworld`, `.zip`) at once; a `.json` is JSON; a name that says neither is decided by its
  // first bytes (OW-1: the content decides). Every branch that may open a world asks the browser
  // to keep it before its first await (contract §2.3, invariant 10).
  // From the room with no world (#856) a world file lands on its home, as JSON does.
  const openFileWorld = async (file: File): Promise<void> => {
    const fromWorldless = !activeWorld();
    await openWorldFileFrom(file, toasts);
    const id = getState().active?.worldId;
    if (fromWorldless && id && window.location.hash === importHash(id)) navigate(homeHash(id));
  };
  /** A zip that is no world but another app's, or somebody's documents, is told apart before the world file's reader refuses it. */
  const openZip = async (file: File): Promise<void> => {
    // One that calls itself a world, or is too large to look into, goes to the reader, which says what is wrong with it.
    const other = /\.owworld$/i.test(file.name) || file.size > WORLD_FILE_MAX_BYTES ? null : await foreignFile(file);
    if (other) showForeign(other); else await openFileWorld(file);
  };
  const takeFile = (file: File, label: string, doing: string): void => {
    const readJson = (): void => { void fileText(file).then(t => ingest(t, label), err => { console.error('[import] file read failed', err); showProblem(err, { doing, folder: 'picked', toasts }); }); };
    if (isWorldFile(file)) { requestPersistOnFirstBrowserWorld(line => toasts.info(line, 10_000)); void openZip(file); return; }
    if (/\.json$/i.test(file.name) || file.type === 'application/json') { readJson(); return; }
    requestPersistOnFirstBrowserWorld(line => toasts.info(line, 10_000));
    void startsLikeWorldFile(file).then(async zip => {
      if (zip) { await openZip(file); return; }
      const other = /\.(?:lk|docx?|odt|pages|rtf|pdf)$/i.test(file.name) ? await foreignFile(file) : null;
      if (other) showForeign(other); else readJson();
    });
  };
  dropEl.addEventListener('drop', e => {
    e.preventDefault();
    dropEl.classList.remove('is-over');
    const file = e.dataTransfer?.files?.[0];
    if (file) takeFile(file, 'The dropped file', 'reading the dropped file');
  });
  dropEl.addEventListener('click', () => fileInput.click());
  dropEl.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); } });
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (file) takeFile(file, 'The chosen file', 'reading the chosen file');
    fileInput.value = '';
  });
  root.querySelector<HTMLButtonElement>('[data-action="load"]')!.addEventListener('click', () => {
    const text = pasteEl.value.trim();
    if (!text) { pasteEl.focus(); return; }
    ingest(text, 'The pasted text');
  });
  clearBtn.addEventListener('click', clearLoaded);

  // Live validation runs on a 400ms debounce. The box keeps its height, its text scrolling inside it, so
  // the press under it stays near; after a paste it is brought onto the page, and once more when the box's
  // own line has come in above it.
  let liveTimer: number | undefined;
  const pasteActions = root.querySelector<HTMLElement>('.atlas-import-paste-actions')!;
  const pressInView = (): void => pasteActions.scrollIntoView?.({ block: 'nearest' });
  let hadLength = 0;
  let bring = false;
  pasteEl.addEventListener('input', () => {
    // More than a few letters at once: a paste or a dropped text, not somebody typing.
    if (pasteEl.value.length - hadLength > 20) bring = true;
    hadLength = pasteEl.value.length;
    if (bring) pressInView();
    window.clearTimeout(liveTimer);
    liveTimer = window.setTimeout(() => { liveValidate(); if (bring) pressInView(); bring = false; }, 400);
  });

  // IE7: example JSON as copy or download — doubles as format documentation.
  root.querySelector<HTMLButtonElement>('[data-action="example-copy"]')!.addEventListener('click', () => {
    copies++;
    void navigator.clipboard.writeText(EXAMPLE_JSON)
      .then(() => { toasts.success('Example JSON copied'); })
      .catch(() => toasts.error(CLIPBOARD_BLOCKED));
  });
  root.querySelector<HTMLButtonElement>('[data-action="example-download"]')!.addEventListener('click', () => {
    downloadText(EXAMPLE_JSON, 'onlyworlds_example.json');
  });

  // D8: the convert-my-notes prompt for an AI assistant.
  root.querySelector<HTMLButtonElement>('[data-action="convert-prompt"]')!.addEventListener('click', () => {
    copies++;
    void navigator.clipboard.writeText(buildConvertNotesPrompt(namesForNotes().text))
      .then(() => toasts.success('Convert-notes prompt copied'))
      .catch(() => toasts.error(CLIPBOARD_BLOCKED));
  });
  const askBtn = root.querySelector<HTMLButtonElement>('[data-action="ask-whats-new"]')!;
  askBtn.addEventListener('click', () => void copyQuestion());
  root.querySelector<HTMLButtonElement>('[data-action="ask-names-alone"]')!.addEventListener('click', () => {
    const names = namesHere();
    if (!names.text) { renderAsk(); return; }
    copies++;
    asWorld = false; // the answer goes into the world it was asked about
    renderAsk();
    void navigator.clipboard.writeText(buildWhatsNewPrompt(names.text))
      .then(() => toasts.success(names.left ? `${QUESTION_COPIED} It holds ${names.listed.toLocaleString('en')} of ${(names.listed + names.left).toLocaleString('en')} names; more would be too long.` : QUESTION_COPIED))
      .catch(() => toasts.error(CLIPBOARD_BLOCKED));
  });
  /** The question with the world itself in it, asked about like every copy that holds something hidden. */
  async function copyQuestion(): Promise<void> {
    const store = getActiveStore();
    const told = activeElements().filter(forAChat);
    const mine = ++copies;
    if (!store || !await mayCopy(told, 'Copy it', true)) return;
    const stands = (): boolean => mine === copies && getActiveStore() === store;
    if (!stands()) return;
    asWorld = false;
    renderAsk();
    let long = false;
    // Never written once another press or another world has come.
    const question = buildWorldExport(store, { only: forAChat }).then(world => {
      if (!stands()) throw new Error('another copy was asked for');
      const copy = JSON.stringify(world);
      long = copy.length > CHAT_TAKES;
      return buildWhatsNewWithCopyPrompt(copy);
    });
    askBtn.textContent = 'Copying…';
    try {
      await copyWhenReady(question);
      toasts.success(long ? `${QUESTION_COPIED} It is long for one chat: with the names alone it is shorter.` : QUESTION_COPIED);
    } catch {
      if (!stands()) return;
      const failed = await question.then(() => null, (err: unknown) => ({ err }));
      if (!failed) { toasts.error(CLIPBOARD_BLOCKED); return; }
      console.error('[import] the question for a chat could not read the world', failed.err);
      showProblem(failed.err, { doing: 'copying this world', retry: () => copyQuestion(), toasts });
    } finally {
      askBtn.textContent = ASK_WORDS;
    }
  }

  /** Who a prompt says is already here: nobody, where nothing can be brought in. */
  function namesHere(): HeldNames {
    const aw = activeWorld();
    if (!aw || entryIsViewOnly(getState().registry.worlds.find(w => w.id === aw.worldId) ?? null)) return { text: '', listed: 0, left: 0 };
    return namesHeld(activeElements());
  }
  /** The notes' prompt names them only where the notes go into this world, not for somebody bringing in one of its own. */
  function namesForNotes(): HeldNames {
    return asWorld ? { text: '', listed: 0, left: 0 } : namesHere();
  }
  function renderAsk(): void {
    const ask = root.querySelector<HTMLElement>('[data-role="ask"]')!;
    const name = activeWorld()?.meta?.name?.trim() || 'this world';
    const here = namesHere();
    ask.hidden = here.text === '';
    ask.querySelector('[data-role="ask-world"]')!.textContent = name;
    const notes = asWorld ? '' : here.text;
    const names = root.querySelector<HTMLElement>('[data-role="prompt-names"]')!;
    names.hidden = notes === '';
    names.querySelector('bdi')!.textContent = name;
    names.querySelector('[data-role="prompt-who"]')!.textContent = here.left ? `${here.listed.toLocaleString('en')} of the ${(here.listed + here.left).toLocaleString('en')} elements` : 'who is';
    root.querySelector('[data-role="prompt-size"]')!.textContent = String(Math.max(1, Math.round(estimateTokens(buildConvertNotesPrompt(notes)) / 1000)));
  }
  renderAsk();

  // ---- react to element changes (a world switch remounts the room, conv. 109; the payload is carried) ----
  let lastWorldId = activeWorld()?.worldId ?? null;
  let lastElementsRef: readonly Element[] | null = activeElements();
  let lastLoading = !!getState().data.loading;
  // The world's own texts stand in the review too: a sync round or another tab may change them under it.
  let lastMeta = activeWorld()?.meta;
  const unsub = subscribe(() => {
    const wid = activeWorld()?.worldId ?? null;
    const elsRef = activeElements();
    const worldChanged = wid !== lastWorldId;
    const loading = !!getState().data.loading;
    const meta = activeWorld()?.meta;
    const elsChanged = elsRef !== lastElementsRef || loading !== lastLoading || meta !== lastMeta;
    lastMeta = meta;
    const cameIn = lastLoading && !loading;
    lastLoading = loading;
    if (worldChanged || elsChanged) renderAsk();
    if (worldChanged) { lastWorldId = wid; firstRead = null; renderExport(); if (parsed) { takeAddInto(); renderReview(); } }
    else if (elsChanged) {
      lastElementsRef = elsRef;
      renderExport();
      // The open world has only now been read: whether this is a second batch of it could not be told before.
      const was = mode;
      if (parsed && cameIn && !modeChosen && !importing) mode = defaultMode();
      if (parsed && (mode === 'merge' || mode !== was)) renderReview();
    }
  });

  renderExport();
  const again = (): void => { if (parsed) renderReview(); };
  reviewAgain = again;

  if (carriedPayload) {
    const c = carriedPayload;
    carriedPayload = null;
    if (c.pasted) pasteEl.value = c.text;
    if (c.typedName !== undefined) { worldName = c.typedName; nameTyped = true; }
    ingest(c.text, c.sourceLabel, true);
  }

  return () => {
    unsub();
    // Still on the Data room's route = a world switch: carry the payload.
    carriedPayload = parsed && lastIngest && !importing && parseHash(window.location.hash).mode === 'import'
      ? { ...lastIngest, ...(nameTyped ? { typedName: worldName } : {}) }
      : null;
    if (!carriedPayload) addInto = null;
    if (reviewAgain === again) reviewAgain = null;
  };
}

/**
 * The review is drawn anew on each choice and on each change of the open world. The control that had the
 * keyboard gets it back, so the arrows walk on through the choices and a name half typed keeps its caret.
 */
function keptFocus(mount: HTMLElement): () => void {
  const had = document.activeElement;
  if (!(had instanceof HTMLElement) || !mount.contains(had)) return () => {};
  const marks = JSON.stringify(had.dataset);
  const input = had instanceof HTMLInputElement ? had : null;
  const at = input?.type === 'text' ? [input.selectionStart, input.selectionEnd] as const : null;
  return () => {
    const next = [...mount.querySelectorAll<HTMLElement>(had.tagName)].find(el => JSON.stringify(el.dataset) === marks
      && (input?.type !== 'radio' || ((el as HTMLInputElement).name === input.name && (el as HTMLInputElement).value === input.value)));
    next?.focus({ preventScroll: true });
    if (at && next instanceof HTMLInputElement) next.setSelectionRange(at[0], at[1]);
  };
}

/** The new world's name until the person writes one: the import's own, else its one story's, else a plain word. */
function nameFor(result: ParseResult): string {
  const own = typeof result.world?.name === 'string' ? result.world.name.trim() : '';
  if (own) return own;
  const stories = result.byType.get('narrative') ?? [];
  const story = stories.length === 1 && typeof stories[0].name === 'string' ? stories[0].name.trim() : '';
  return story || 'Imported world';
}

function downloadJson(data: unknown, filename: string): void {
  downloadText(JSON.stringify(data, null, 2), filename);
}

function downloadText(text: string, filename: string): void {
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
