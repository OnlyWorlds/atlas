// The desktop page (desktop.html): reads the release line's feed for the newest builds (Windows,
// and for Linux an AppImage and a .deb) and their checksums, and fills the downloads. Each release
// is one feed file replaced on the release host; this page needs no new build for it. A build the
// feed does not name stays hidden, so the page never offers a file that is not there.
import { FEED_URL, readFeed, readSum } from './feed.js';

const $ = (role) => document.querySelector(`[data-role="${role}"]`);

/** The checksum file's text for a version, read once however many builds ask for it. */
const sumsTexts = new Map();
function sumsText(url) {
  if (!sumsTexts.has(url)) {
    sumsTexts.set(
      url,
      fetch(url, { cache: 'no-store', credentials: 'omit' })
        .then((r) => (r.ok ? r.text() : null))
        .catch(() => null),
    );
  }
  return sumsTexts.get(url);
}

/** Fill one build's link and, when the checksum file names it, its SHA-256. */
async function fillBuild(release, linkRole, label, sumRole) {
  const link = $(linkRole);
  if (!link) return;
  link.href = release.url;
  link.textContent = label;
  const text = await sumsText(release.sumsUrl);
  const sha = text ? readSum(text, release.file) : null;
  const sum = $(sumRole);
  const row = $(`${sumRole}-row`);
  if (sha && sum && row) {
    sum.textContent = sha;
    row.hidden = false;
  }
}

async function fill() {
  const status = $('status');
  if (!status) return;
  let feed = null;
  try {
    const r = await fetch(FEED_URL, { cache: 'no-store', credentials: 'omit' });
    if (r.ok) feed = await r.json();
  } catch {
    feed = null;
  }
  const windows = readFeed(feed, 'windows');
  const appimage = readFeed(feed, 'appimage');
  const deb = readFeed(feed, 'deb');
  if (!windows && !appimage && !deb) {
    status.textContent = 'The download links could not be loaded just now. Try again in a minute.';
    return;
  }
  status.hidden = true;
  const jobs = [];
  if (windows) {
    $('get').hidden = false;
    jobs.push(fillBuild(windows, 'download', `Download OnlyWorlds ${windows.version} for Windows`, 'sum'));
  }
  if (appimage || deb) {
    $('linux').hidden = false;
    $('linux-panel').hidden = false;
    if (deb) {
      $('get-deb').hidden = false;
      jobs.push(fillBuild(deb, 'download-deb', `Download the .deb for Ubuntu (${deb.version})`, 'sum-deb'));
    }
    if (appimage) {
      $('get-appimage').hidden = false;
      jobs.push(fillBuild(appimage, 'download-appimage', `Download the AppImage (${appimage.version})`, 'sum-appimage'));
    }
  }
  // the checksums are an extra: each download stands without its own
  await Promise.allSettled(jobs);
}

void fill();
