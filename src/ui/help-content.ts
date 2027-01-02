/**
 * Per-room help content (workplan D8) — ALL the strings in one
 * file, cheap to maintain. Voice: Part 3 rules — one-sentence purpose,
 * verb-first "you can" lines, no model-speak, no em-dash appositives.
 *
 * Consumed by `help-overlay.ts` (the `?` overlay). Room keys mirror the
 * router's middle modes.
 */

import { getState } from '../core/state';
import { hasFolderMode } from '../core/capabilities';
import { filesWhereOf } from '../core/browser-worlds';
import { isCoarsePointer } from '../core/pointer';
import { appWords } from '../core/app-words';

/**
 * A line that names a mouse or key gesture carries its touch line (#279):
 * `touch: null` leaves it out on a touch screen, where it is not true.
 */
export type HelpLine = string | { mouse: string; touch: string | null };

export interface RoomHelp {
  /** Sentence-case room name for the overlay title. */
  name: string;
  /** ONE sentence: what this room is for. */
  purpose: string;
  /** 3-4 verb-first "you can…" lines. */
  can: HelpLine[];
  /** Lines true only for a world kept in a folder; left out for a browser world or a browser without folders. */
  folderCan?: string[];
  /**
   * The shortcut groups this room uses, shown open; every other group folds
   * under "Shortcuts in other rooms" (#855). Labels are the reference's own
   * section labels (`shortcuts-content.ts`).
   */
  keys: string[];
}

export const HELP_CONTENT: Record<string, RoomHelp> = {
  home: {
    name: 'Home',
    keys: ['Global'],
    purpose: 'Your world at a glance, and the fastest way back into it.',
    can: [
      'edit the world name and description by clicking them',
      'come back to where you left off: Atlas opens the world you were in last, on the page you had open, or here if you left yourself a question; your other worlds are under Worlds, in the sidebar',
      'jump to any element type from the stat line',
      'pick up where you left off from the Recent list',
      'see under its name where your world is kept, and press Keep it safe for the ways to keep it, one file first; the list of worlds says the same of each',
      import.meta.env.VITE_ATLAS_SHELL ? appWords('help.findOut') : 'at the foot of Home, leave yourself a question for next time; when you come back to Atlas it stands right under the name, with the names in it to press, I know now to write the answer under it, or only put it away, and Something else to change it; it is kept in this browser alone, never in the files of the world, a download or a page you publish',
      {
        mouse: 'on a small world\'s Picture, press the + square to make something, then drag one square onto another (or press one, then the other) to put it there; press one twice to open its page',
        touch: 'on a small world\'s Picture, tap the + square to make something, then tap one square and then another to put it there; tap one twice to open its page',
      },
      'a new world asks what you want to start with: press Character, A story, or something that happened, or Location, and its card opens; another button swaps the card, and each keeps what you typed on it; then it asks for the other two, one at a time, and you tick how each belongs to the ones that are there; for anything else press + New under them',
      {
        mouse: 'write a story first: on its card only the text matters, Ctrl+Enter (Cmd+Enter on a Mac) creates it, and a Name left empty takes your first line; what you write stays through a reload of this tab until you press Create, and where its card is not in sight a line says so, with Go on writing beside it; an Event is picked from your world, or made with + New',
        touch: 'write a story first: on its card only the text matters, and a Name left empty takes your first line; what you write stays through a reload of this tab until you press Create, and where its card is not in sight a line says so, with Go on writing beside it; an Event is picked from your world, or made with + New',
      },
      'a small world that has no strand yet is offered what it holds: Make them your first, under the three ways to start on its strand; a world on OnlyWorlds once Atlas has read it from there',
      'already have notes or a file? While the world is empty, Bring it in, under the strand',
      'in a world on OnlyWorlds, press the OnlyWorlds mark beside its name to open it on onlyworlds.com (signed in there) or in another tool, or to copy its link',
      'in a private window, open a public world from its link to read it: nothing of it is kept there, and a reload asks again',
      'opened from onlyworlds.com, your world asks for your account PIN when you first change it: press Add PIN at the bottom, give the four digits you chose on onlyworlds.com, and your changes save there; until then they are kept here',
      "once the world holds more than its strand, press Strand beside the picture to see it: a story or something that happened, a Character and a Location, each saying how it belongs to the others, and a press there changes that; an older strand shows its story, the Event in it, its Character and where they are; a part's name, or the words under it, opens its page (a story kept in a room opens there to write on, and its menu has Open its page), and its ⋯ menu holds Edit here, the room that edits it (Edit in the writing room, Write it in the writing room for a story with no supertype, Edit in Charts, or Pin it on a map, with Draw its map and Bring a picture while the world has none), Use another and, outside an older strand, Clear the strand; Picture and Strand keep your place on Home",
      import.meta.env.VITE_ATLAS_SHELL ? appWords('help.strandLine') : "a short line above a story, an Event, a Character or a Location of the strand takes you where it can grow, its link in the words: the writing room, the timeline in Charts, a map, the Character's page; over a Location in a world with no map yet stand two buttons instead, Draw its map and Bring a picture; it goes once you have opened that room or page, or pinned the Location, or on its ×, in this browser only; a story with no supertype, such as one begun on onlyworlds.com, has Write it instead: it gives the story your first writing label and opens it in the writing room",
      "on the Picture the strand's parts stand first, in the same places every time, with everything else beside and below them",
      'an area or a path that nothing is linked to is only on the map: the Picture leaves it out and counts it underneath',
    ],
  },
  element: {
    name: 'Element',
    keys: ['Global', 'Editor'],
    purpose: 'Every field of one element, in the shared OnlyWorlds shape.',
    can: [
      'edit any field by clicking its value',
      'link elements through the link fields',
      'create a missing element straight from an empty link field',
      'label it your way with supertype and subtype',
      'add your own fields in the Custom fields section',
      "see a Character's Records: the runs of a game they took part in, such as a Tactical Tangle battle, newest first with the stories about them or told by them",
      "say who is at a Location on its own page: type a name under Who is here? and add it, and a Character is made there; a name your world has already is offered under the line, to move them there",
      'see who lives at a Location, holds it or works there: make a Relation with the supertype Home, Holding or Staff, the person as its actor and the Location in its Locations',
      'keep files with it in an online world, in the Files section: text, pdf, an image, or a world\'s own bundle, up to 25 MB each',
      'place it on a map from the header pin button',
      'once it is on OnlyWorlds, press the mark beside its name to open it on onlyworlds.com (signed in there) or in another tool, or to copy its link',
      { mouse: 'right-click a type in the sidebar strip to keep it out of the full list (pins and markers start that way)', touch: 'tap Hide types at the end of the sidebar strip, then tap a type to keep it out of the full list (pins and markers start that way)' },
      'see in the Web tab where it is mentioned but not linked, and link every mention with one click',
      'read the Web through one of your lenses, or keep a lens on this element, from the Lens choice above the Web',
    ],
  },
  writing: {
    name: 'Writing',
    keys: ['Global', 'Editor', 'Writing'],
    purpose: 'Write your world in a nested tree of books, chapters, and scenes.',
    can: [
      'rename the tiers to fit your project',
      'type @ to mention an element and link it',
      {
        mouse: 'click a name with dots under it to link it, and a linked name to see it in the Web on the right, or on a card where the Web is not open there',
        touch: 'tap a name in your text to see who that is, then open their page, or link the name there when it has dots under it',
      },
      'with nothing picked, find your stories by name and begin another under them',
      "under them, or on an Event's own page, press Go on with this to write on from what you told in an Event: a story opens with your words in it, and the Event stays as it is",
      {
        mouse: 'link every unlinked mention at once from the corner link icon; right-click a selection or a tree row for the same',
        touch: 'link every unlinked mention at once from the corner link icon',
      },
      { mouse: 'find a word with Ctrl+F and link every match to one element; on a chapter or book this reaches every scene inside', touch: 'find a word with the search button over the text, and link every match to one element; on a chapter or book this reaches every scene inside' },
      { mouse: 'create a chapter or scene inside a row with its hover +', touch: 'create a chapter or scene inside a row with its +' },
      'split a long piece into siblings at the cursor',
      'keep a table, a comment or a picture from elsewhere in your story: a table and a comment stand there as typed, and you can edit them so',
      'open a story in Writing, then the Web tab: under Potentials stands a name you keep writing that no element has. Create makes one, × sends the name away',
      "put the story you are writing first in your world with Put this first, in the bar above it: it stands first on Home's Strand tab then (this is what Atlas calls a strand: a story or an Event, with its Character and its Location), and those two stay in view beside it; an Event has the same button on its page; where it names one Character or one Location and nobody stands there yet, that one comes along",
    ],
  },
  knowledge: {
    name: 'Knowledge',
    keys: ['Global', 'Editor'],
    purpose: 'What the characters and circles of your world know.',
    can: [
      'give knowledge to a character or a circle',
      'hold knowledge as one character directly; two or more knowers become a circle',
      'use any collective as a circle: its members inherit what it holds',
      'open anyone\'s known world to see through their eyes',
      'create a circle without leaving an entry',
      'type @ to mention the elements the knowledge concerns',
    ],
  },
  timeline: {
    name: 'Charts',
    keys: ['Global', 'Charts'],
    purpose: 'Your world along a time axis, in your world\'s own words.',
    can: [
      {
        mouse: 'click any element to focus on what it touches',
        touch: 'tap any element to see what it touches, and tap it again to focus the chart on it',
      },
      'set the world clock, then create a calendar: dates read as "12 Frostwane, Year 454" and you can type calendar words into any date field',
      {
        mouse: 'drag things into time: an undated element onto the axis, a dot to re-date it, a range\'s end cap to stretch it, the now-line to move the now',
        touch: 'tap a dot, then slide it along the axis to re-date it (a range stretches by its end); slide the now-line to move the now; an undated element takes its date on its own page',
      },
      'focus a title or character to see its tenure or life drawn to the now',
      {
        mouse: 'filter by type and zoom from eras down to days (no types picked = the essentials, not everything)',
        touch: 'filter by type, pinch to zoom from eras down to days and slide sideways to travel (no types picked = the essentials, not everything)',
      },
      'switch to the document view and scroll through your history: eras section it, skipped time is named, the now is a seam you scroll across',
      { mouse: 'save a chart and reload it from the gallery, or drop it onto a share page', touch: 'save a chart and reload it from the gallery, or put it on a page with + chart in Pages' },
    ],
  },
  share: {
    name: 'Pages',
    keys: ['Global'],
    purpose: 'Build pages from your world to share with a group or publish for anyone.',
    can: [
      'stack blocks: headings, text, cards, collections, maps, charts, circles',
      'preview exactly what a visitor will see',
      'write a long page: with four headings or more it gets a table of contents by itself, and each heading a link you can send',
      'build a page with somebody else in a shared world: what they write shows on it, and your cards, maps and charts stay as you set them',
      'publish a page at its own address when the world is online',
      'see what each card, map pin and collection shares before you publish, with a button to that block',
      'copy any page as JSON to use elsewhere',
    ],
  },
  import: {
    name: 'Data',
    keys: ['Global'],
    purpose: 'Bring OnlyWorlds data into atlas, or take your world out as a file.',
    can: [
      { mouse: 'drop or paste JSON and review before anything lands', touch: 'choose a .json or a world file (.owworld or .zip), or paste JSON, and review before anything lands' },
      'merge into the current world or create a new one; for what is already there, add to it, keep yours or overwrite it',
      'export the whole world or a subset by type',
      'copy the AI prompt (it carries your world\'s exact fields) to turn freeform notes into importable JSON',
    ],
    folderCan: [
      'or let an AI assistant edit the world folder directly: Atlas shows its changes when you come back to its window',
    ],
  },
  settings: {
    name: 'Settings',
    keys: ['Global'],
    purpose: 'Atlas-wide preferences and per-world configuration.',
    can: [
      'connect your OnlyWorlds account for sync and publishing: Sign in with OnlyWorlds, or your email and password',
      'keep your account PIN here for every online world; a world can also ask for it itself, with Add PIN at the bottom',
      'choose how sync behaves, or keep a world fully local',
      'rename the writing tiers',
      'tune editing and web-pane behavior',
      'hide the row of add-world icons (General); "Add a world" stays',
    ],
  },
  // `map` is a real router mode (router.ts:207) and was the ONLY one with no
  // entry here, so `?` on a map resolved to null and opened nothing at all —
  // in the subsystem carrying the most concepts a user has to be taught.
  map: {
    name: 'Maps',
    keys: ['Global', 'Editor', 'Map', 'Mouse'],
    purpose: 'Place your world in space: maps, the pins that put elements on them, and zones that give regions a shape.',
    can: [
      'create a map with no image at all and sketch on a blank canvas; attach a picture later and your pins and zones scale to fit it',
      {
        mouse: 'place an element with the + pin button on its header, then click the map (drag a Pin to move it, and click one any time to travel back to the element)',
        touch: 'place an element with the + pin button on its header, then tap the map (hold a Pin until a ring shows around it, then slide it to move it; tap one any time to travel back to the element)',
      },
      { mouse: "see who is at a Location: in a small world each Character and Creature there stands by its Pin with their name, in a larger one whoever you put there while the map is open; click a name to open their page", touch: "see who is at a Location: in a small world each Character and Creature there stands by its Pin with their name, in a larger one whoever you put there while the map is open; tap a name to open their page" },
      { mouse: "right-click a Location's Pin to see everybody and everything there, or another Pin to see who shares its Location: whoever has no Pin on this map and no name by it yet comes as a faint Pin until you right-click the Pin again", touch: "keep holding a Location's Pin, without sliding, to see everybody and everything there, or another Pin to see who shares its Location: whoever has no Pin on this map and no name by it yet comes as a faint Pin until you hold the Pin again" },
      {
        mouse: 'draw a zone with the polygon or line tool, by clicks or, with Trace on, by dragging along a coast or a river (Atlas keeps the few points that carry its shape); then say what it is and press Keep (Undo takes back the last stroke). Double-click it later to reshape it by its handles',
        touch: 'draw a zone with the polygon or line tool: slide your finger along a coast or a river, or tap point by point and press Done, then say what it is and press Keep. Undo takes back the last stroke, and two fingers move and zoom the map meanwhile',
      },
      'start your first map from Home: Draw its map and Bring a picture stand over your Location, and Home asks for it once your world has its first three',
      'begin on an empty map with its own line: draw on it, or put a Location there',
      'lay Locations out one after another with Put a Location here: each press on the map asks which one stands there, and where only one is left the line names it and a press puts it there (Another one asks after all)',
      'say what an area is, once a Location stands in it: somewhere one can go, which makes the area a Location too and puts the other in it, or only an area on the map',
      "put the sea round an island you drew: press Sea round it in the line that comes after the drawing, on a map with no picture, style or colour of its own; to take it away later, clear Background color on the map's page",
      "make a wood you drew green: press Make it green in the line that comes after the drawing, where the area's name says it is a wood, on a map with no picture and no style; a wood inside a wood is drawn darker, and No green in the same line takes it away; later, pick another color on the area's page",
      "draw a track or a road: a line you name a track, a path or a way is dashed, the color of sand, and a road is a whole line, on a map with no picture and no style, unless you chose a color, a width or a stroke for its kind in the zones panel; for another look, pick another color on the line's page",
      'give a map a style from its page (Ink on parchment, Modern atlas, Hatched): a zone whose subtype names its kind, such as Landmass, Range, Forest or River, is drawn as one, and Plain brings back the usual look; the zones themselves never change',
      'nest maps under a parent map or a location, and switch between them from the map list',
      'on a phone, go back from a map to the page under it: the first button above the map shows what lies there, Home, an element or a room',
      {
        mouse: 'give a location its own map with the + map button on its header; its pin on a bigger map then wears a map badge: click the pin, then Open, to go down, and the up arrow at the top of the inner map brings you back',
        touch: 'give a location its own map with the + map button on its header; its pin on a bigger map then wears a map badge: tap the pin, then Open, to go down, and the up arrow at the top of the inner map brings you back',
      },
      'tune what a map shows from its settings: pin style and labels, zone opacity, the grid',
      'colour zones by kind from the zones button: a swatch, an eye and a tune button per kind, saved with the world',
      {
        mouse: 'hover a zone to see all of it; on a crowded map the labels that fit are shown and the rest appear as you zoom in',
        touch: 'on a crowded map the labels that fit are shown and the rest appear as you pinch in',
      },
    ],
  },
};

/** Help as the overlay shows it: each line resolved for this pointer. */
export interface ResolvedHelp {
  name: string;
  purpose: string;
  can: string[];
  keys: string[];
}

function resolveLines(lines: readonly HelpLine[], touch: boolean): string[] {
  const out: string[] = [];
  for (const line of lines) {
    const text = typeof line === 'string' ? line : touch ? line.touch : line.mouse;
    if (text !== null) out.push(text);
  }
  return out;
}

/** Resolve help for a router middle-mode; null = no help surface (welcome). */
export function helpForRoom(mode: string, touch: boolean = isCoarsePointer()): ResolvedHelp | null {
  const help = HELP_CONTENT[mode];
  if (!help) return null;
  const can = resolveLines(help.can, touch);
  if (!help.folderCan) return { name: help.name, purpose: help.purpose, can, keys: help.keys };
  // Folder-only lines need a browser with folders and an open world kept in one.
  const { registry, active } = getState();
  const entry = registry.worlds.find(w => w.id === active?.worldId);
  const inFolder = hasFolderMode() && filesWhereOf(entry) === 'folder';
  return { name: help.name, purpose: help.purpose, can: inFolder ? [...can, ...help.folderCan] : can, keys: help.keys };
}
