// The desktop page (desktop.html): reads the release line's feed for the newest Windows build
// and its checksum, and fills the download. Each release is one feed file replaced on the
// release host; this page needs no new build for it.
import { FEED_URL, readFeed, readSum } from './feed.js';

const $ = (role) => document.querySelector(`[data-role="${role}"]`);

async function fill() {
  const status = $('status');
  const get = $('get');
  const link = $('download');
  const sumRow = $('sum-row');
  const sum = $('sum');
  if (!status || !get || !link) return;
  let release = null;
  try {
    const r = await fetch(FEED_URL, { cache: 'no-store', credentials: 'omit' });
    if (r.ok) release = readFeed(await r.json());
  } catch {
    release = null;
  }
  if (!release) {
    status.textContent = 'The download link could not be loaded just now. Try again in a minute.';
    return;
  }
  link.href = release.url;
  link.textContent = `Download OnlyWorlds ${release.version} for Windows`;
  get.hidden = false;
  status.hidden = true;
  try {
    const r = await fetch(release.sumsUrl, { cache: 'no-store', credentials: 'omit' });
    const sha = r.ok ? readSum(await r.text(), release.file) : null;
    if (sha && sum && sumRow) {
      sum.textContent = sha;
      sumRow.hidden = false;
    }
  } catch {
    // the checksum is an extra: the download stands without it
  }
}

void fill();
