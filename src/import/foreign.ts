/**
 * What somebody brought in that Atlas cannot open: their notes, or what another worldbuilding app saved. Told apart by
 * what is in it, so that nobody who has a page of notes is told of a missing comma. A file it does not know keeps the
 * answer it had. The marks were read on real exports of each app.
 */
import { unzipSync } from 'fflate';
import { BRING_URL } from '../core/constants';

export type Foreign = { kind: 'notes' } | { kind: 'export'; app: string };
const NOTES: Foreign = { kind: 'notes' };
const from = (app: string): Foreign => ({ kind: 'export', app });

/** Where an app's export becomes a world: Bring, at that app's own line. */
export const bringUrl = (app: string): string => `${BRING_URL}/${app.toLowerCase().replace(/ /g, '-')}`;
export const NOTES_LINE = 'These are notes, not a world yet. You can paste them into a new world as a story, or copy our prompt and give both to an AI.';
export const exportLine = (app: string): string => `This looks like a ${app} export. Atlas can't open it yet; here's how it becomes a world.`;

/** A title or a generator stands in a page's head; a page saved from a browser has scripts before it. */
const HEAD = 20_000;

/** A text that is no JSON Atlas can read, or JSON it finds no world in (`raw`). */
export function foreignText(text: string, raw?: unknown): Foreign | null {
  if (raw !== undefined) {
    const r = raw as { exportId?: unknown; resources?: unknown } | null;
    return typeof r === 'object' && r !== null && typeof r.exportId === 'string' && Array.isArray(r.resources) ? from('LegendKeeper') : null;
  }
  const t = text.replace(/^\uFEFF/, '').trimStart();
  if (t.startsWith('<')) {
    const head = t.slice(0, HEAD);
    if (/<meta[^>]{0,200}content="Campfire\b/i.test(head)) return from('Campfire');
    if (/<title>[^<]{0,300}\|\s*World Anvil\s*</i.test(head)) return from('World Anvil');
  }
  if (t.startsWith('{\\rtf') || t.startsWith('%PDF')) return NOTES;
  // Somebody's JSON with a fault in it: it opens as an object, or holds a key with its colon; a chat's reply may hold a block of it.
  if (t === '' || t.startsWith('{') || /"\s{0,20}:/.test(t) || t.includes('```') || t.includes('~~~')) return null;
  return NOTES;
}

/** The names in a zip: no world, but what another app saves, or documents. */
export function foreignZip(names: readonly string[]): Foreign | null {
  const files = names.filter(n => !n.endsWith('/'));
  const last = (n: string): string => n.slice(n.lastIndexOf('/') + 1).toLowerCase();
  if (files.length === 0 || files.some(n => last(n) === 'world.json')) return null;
  if (files.includes('campaign.json') && files.some(n => n.startsWith('settings/') || n === 'info.json')) return from('Kanka');
  // Notion ends each page's name with its id; a large one is zips in a zip.
  if (files.some(n => / [0-9a-f]{32}(?:_all)?\.(?:md|csv|html)$/i.test(n) || /^ExportBlock-.*\.zip$/i.test(last(n)))) return from('Notion');
  // A Word or an OpenDocument text is a zip too.
  if (files.includes('word/document.xml') || (files.includes('mimetype') && files.includes('content.xml'))) return NOTES;
  return files.some(n => /\.(?:md|markdown|txt|docx|odt|rtf)$/i.test(n)) ? NOTES : null;
}

/** The same of a file by its bytes: a zip by the names in it, LegendKeeper's own format by its name. Nothing is unpacked. */
export async function foreignFile(file: File): Promise<Foreign | null> {
  if (/\.lk$/i.test(file.name)) return from('LegendKeeper');
  if (/\.(?:docx?|odt|pages|rtf|pdf)$/i.test(file.name)) return NOTES;
  try {
    const names: string[] = [];
    unzipSync(new Uint8Array(await file.arrayBuffer()), { filter: f => { names.push(f.name); return false; } });
    return foreignZip(names);
  } catch {
    return null; // no zip, or a broken one: the world file's own reader says what is wrong
  }
}
