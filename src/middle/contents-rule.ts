/**
 * What a long page's table of contents lists, and the address each heading
 * gets. The page viewer (OnlyWorlds/show-tool, `src/contents-rule.ts`) and
 * Atlas's preview (OnlyWorlds/atlas, `src/middle/contents-rule.ts`) hold this
 * file byte for byte, and a check in each holds its copy to one hash: an author
 * sees in the preview what a visitor gets. Change both together.
 */

export interface PageHeading { text: string; level: number }
export interface PageContents {
  /** One address for each heading given, in order. */
  ids: string[];
  /** The headings the contents list, by their place among those given; none on a short page. */
  listed: { at: number; under: boolean }[];
}

/** Fewer headings or less text than this, and the page is read without help. */
const LEAST_HEADINGS = 4;
const LEAST_TEXT = 4000;
const MOST_LINKS = 60;

/** The words of a heading as an address: letters and digits of any script. */
function headingSlug(text: string, taken: Set<string>): string {
  const words = text.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').slice(0, 60).replace(/^-+|-+$/g, '') || 'part';
  let slug = words;
  for (let n = 2; taken.has(slug); n++) slug = `${words}-${n}`;
  taken.add(slug);
  return slug;
}

/**
 * The two outermost levels the page uses, or the outermost alone where both would make a wall of links. But never so few
 * that no contents are left: under one title the chapters are listed however many they are, and under a title and a
 * subtitle the level below them.
 */
function levelsShown(levels: number[]): number[] {
  const used = [...new Set(levels)].sort((a, b) => a - b);
  const upTo = (n: number): number => levels.filter(l => used.indexOf(l) < n).length;
  let n = upTo(2) > MOST_LINKS ? 1 : 2;
  while (n < used.length && upTo(n) < LEAST_HEADINGS) n++;
  return used.slice(0, n);
}

/** `length`: the characters of text in the page's blocks, its icons left out. */
export function contentsOf(headings: PageHeading[], length: number): PageContents {
  const taken = new Set<string>();
  const ids = headings.map(h => `h-${headingSlug(h.text, taken)}`);
  const shown = levelsShown(headings.map(h => h.level));
  const listed = headings.flatMap((h, at) => (shown.includes(h.level) ? [{ at, under: h.level !== shown[0] }] : []));
  return { ids, listed: listed.length < LEAST_HEADINGS || length < LEAST_TEXT ? [] : listed };
}

/** The characters of text in these blocks, the names of their icons left out. */
export function textLength(blocks: Iterable<Element>): number {
  let n = 0;
  for (const block of blocks) {
    n += (block.textContent ?? '').length;
    for (const icon of block.querySelectorAll('.material-symbols-outlined')) n -= (icon.textContent ?? '').length;
  }
  return n;
}
