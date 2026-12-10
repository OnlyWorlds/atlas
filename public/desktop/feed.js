// The desktop page's two reads of the release line, kept pure for their tests
// (tests/unit/desktop-page-feed.test.ts imports this file): the feed (latest.json, the update
// feed the app itself reads) and the checksum file beside the installer. What they return
// reaches the page only as text and as a link that must point at the release host's desktop
// folder, so a changed feed cannot send a person elsewhere. Plain JavaScript, served as is
// (public/): the page is not part of the app's bundle.

export const RELEASE_HOST = 'https://static.onlyworlds.com/desktop/';
export const FEED_URL = `${RELEASE_HOST}latest.json`;

/**
 * The Windows build in a feed, or null when the feed names none this page may link.
 * @param {unknown} feed
 * @returns {{ version: string, url: string, file: string, sumsUrl: string } | null}
 */
export function readFeed(feed) {
  if (!feed || typeof feed !== 'object') return null;
  const version = typeof feed.version === 'string' ? feed.version.trim() : '';
  if (!/^\d+\.\d+\.\d+$/.test(version)) return null;
  const p = feed.platforms && typeof feed.platforms === 'object' ? feed.platforms : {};
  const entry = p['windows-x86_64'] ?? p['windows-x86_64-nsis'];
  const url = entry && typeof entry.url === 'string' ? entry.url : '';
  if (!url.startsWith(RELEASE_HOST)) return null;
  const rest = url.slice(RELEASE_HOST.length);
  // desktop/<version>/<file>-setup.exe, nothing else: no deeper path, no query
  const m = /^([0-9.]+)\/([A-Za-z0-9_.-]+-setup\.exe)$/.exec(rest);
  if (!m || m[1] !== version) return null;
  return { version, url, file: m[2], sumsUrl: `${RELEASE_HOST}${version}/SHA256SUMS.txt` };
}

/**
 * The file's SHA-256 from a sha256sum listing ("<hex> *<file>" or "<hex>  <file>"), or null.
 * @param {string} text
 * @param {string} file
 * @returns {string | null}
 */
export function readSum(text, file) {
  for (const line of text.split(/\r?\n/)) {
    const m = /^([0-9a-fA-F]{64}) [ *](.+)$/.exec(line.trim());
    if (m && m[2] === file) return m[1].toLowerCase();
  }
  return null;
}
