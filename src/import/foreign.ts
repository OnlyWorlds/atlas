/**
 * What somebody brought in that Atlas cannot open: their notes, or what another worldbuilding app saved. Told apart by
 * what is in it, by the SDK's `recogniseExport`, which every OnlyWorlds tool that takes a file asks, so that nobody who
 * has a page of notes is told of a missing comma. Here are Atlas's words for its answers. What the SDK does not know,
 * a world among it, keeps the answer it had: null.
 */
import { recogniseExport, recogniseExportText, type OwExportApp, type OwExportReading } from '@onlyworlds/sdk/convert';
import { BRING_URL } from '../core/constants';

export type Foreign = { kind: 'notes' } | Extract<OwExportReading, { kind: 'export' | 'wrong-format' }>;

const APPS: Record<OwExportApp, { name: string; at: string }> = {
  kanka: { name: 'Kanka', at: 'kanka' },
  worldanvil: { name: 'World Anvil', at: 'world-anvil' },
  legendkeeper: { name: 'LegendKeeper', at: 'legendkeeper' },
  campfire: { name: 'Campfire', at: 'campfire' },
  notion: { name: 'Notion', at: 'notion' },
  cartovox: { name: 'CartoVox', at: 'cartovox' },
};
/** A format as a person reads it: the one a file is in, and the one that becomes a world. One not named here is left out of the line. */
const FOUND: Record<string, string> = { html: 'HTML', docx: 'Word', markdown: 'Markdown' };
const CHOOSE: Record<string, string> = { html: '.html file', lk: '.lk file', 'markdown-csv': 'Markdown and CSV export' };

/** Where an app's export becomes a world: Bring, at that app's own line. */
export const bringUrl = (f: { app: OwExportApp }): string => `${BRING_URL}/${APPS[f.app]?.at ?? ''}`;
export const NOTES_LINE = 'These are notes, not a world yet. You can paste them into a new world as a story, or copy our prompt and give both to an AI.';

/** What an app's export is, and in `press`, its last words, the way on. */
export function exportLine(f: Exclude<Foreign, { kind: 'notes' }>): { line: string; press: string } {
  const app = APPS[f.app]?.name ?? 'another app';
  if (f.kind === 'export') return { line: `This looks like a ${app} export. Atlas can't open it yet`, press: "here's how it becomes a world" };
  // One page of it, in whatever format: the file in hand may be the very kind its export has.
  if (f.found === 'page' || f.found === 'mhtml') return { line: `This looks like one page saved from ${app}. Only its export of a whole world becomes a world`, press: "here's how" };
  const found = FOUND[f.found] ? `${app}'s ${FOUND[f.found]} export` : `a page saved from ${app}`;
  const choose = CHOOSE[f.choose];
  return { line: `This looks like ${found}. ${choose ? `Its ${choose} is the one that becomes a world` : 'It is not the kind that becomes a world'}`, press: "here's how" };
}

function foreign(r: OwExportReading): Foreign | null {
  return r.kind === 'notes' ? { kind: 'notes' } : r.kind === 'export' || r.kind === 'wrong-format' ? r : null;
}

/** A text that is no JSON Atlas can read. */
export const foreignText = (text: string): Foreign | null => foreign(recogniseExportText(text));

/** JSON that reads and holds no world: an app's, or nobody's. A bare number is no page of notes. */
export function foreignJson(text: string): Foreign | null {
  const f = foreignText(text);
  return f?.kind === 'notes' ? null : f;
}

/** UTF-16, which Windows' Notepad calls Unicode, by the mark it begins with; null for anything else. */
function utf16(bytes: Uint8Array): string | null {
  const mark = (bytes[0] << 8) | bytes[1];
  return mark === 0xfffe || mark === 0xfeff ? new TextDecoder(mark === 0xfffe ? 'utf-16le' : 'utf-16be').decode(bytes) : null;
}

/** A file's text as what it is, JSON or notes: `File.text()` reads every file as UTF-8. */
export async function fileText(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  return utf16(bytes) ?? new TextDecoder().decode(bytes);
}

/** The same of a file, by its bytes; a document only its name tells is notes too. */
export async function foreignFile(file: File): Promise<Foreign | null> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const text = utf16(bytes);
  return (text !== null ? foreignText(text) : foreign(recogniseExport(bytes))) ?? (/\.(?:docx?|odt|pages|rtf|pdf)$/i.test(file.name) ? { kind: 'notes' } : null);
}
