/**
 * A world file of many small files opened with a home folder set, so Atlas's move into its folder
 * is still copying when a case acts (move-close.spec.ts, reload-move.spec.ts), and what the case
 * reads after: the shell's dialogs.log, Atlas's rows, the worlds inside the app, the folders on disk.
 * The world's size: `OW_SUITE_MOVE_FILES` (default 1200 element files). On the windows runner the
 * copy ran about 21 files a second (3002 files in 144 s).
 */
import { type Page } from 'playwright/test';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { logLines } from './log-lines';
import { join, relative, sep } from 'node:path';
import { zipSync, strToU8 } from 'fflate';
import { launchApp, sleep, type App } from './app';
import { DESKTOP } from './launch-md';
import { freshAtlas, makeFolderWorld } from './world';

export const FILES = Number(process.env.OW_SUITE_MOVE_FILES || 1200);

/** The shell's own sentence, read from its source (words.rs), never copied here; a build without it reads as one. */
export function shellWord(name: string): string {
  const src = readFileSync(join(DESKTOP, 'src-tauri', 'src', 'words.rs'), 'utf8');
  return src.match(new RegExp(`pub const ${name}: &str = "([^"]*)";`))?.[1] ?? `(words.rs has no ${name})`;
}


const j = (v: unknown) => JSON.stringify(v, null, 2) + '\n';
/** A world file of `n` Characters, each its own small file (the standard's `.owworld`, as folders-only.spec.ts makes one). */
export function bigWorldFile(id: string, name: string, n: number): Buffer {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const files: Record<string, Uint8Array> = {
    [`${slug}/world.json`]: strToU8(j({ id, name, source: { server: 'https://www.onlyworlds.com', world: id, at: '2026-11-20T10:00:00+00:00' } })),
  };
  for (let i = 0; i < n; i++) {
    const eid = `0192a000-0000-7000-8000-${(0x100000 + i).toString(16).padStart(12, '0')}`;
    files[`${slug}/elements/character/c${i}--${eid.slice(-8)}.json`] = strToU8(j({ id: eid, name: `C${i}` }));
  }
  return Buffer.from(zipSync(files));
}


export const dialogs = (a: App): { title: string; text: string; buttons: string[] }[] => {
  // whole lines only: the shell may be writing its last one (log-lines.ts)
  return logLines(join(a.dataDir, 'dialogs.log')).map(l => JSON.parse(l));
};


/** Every world.json under the grant whose text holds this world id. */
export function worldFoldersOnDisk(grant: string, id: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const n of readdirSync(dir)) {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (n === 'world.json' && readFileSync(p, 'utf8').includes(id)) out.push(relative(grant, dir).split(sep).join('/'));
    }
  };
  walk(grant);
  return out;
}

/** Atlas's list of worlds and the worlds kept inside the app (OPFS's `browser-worlds/`). */
export async function readInside(page: Page): Promise<{ browserWorlds: string[]; rows: { name: string; where: string }[] }> {
  return page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const browserWorlds: string[] = [];
    try {
      const home = await root.getDirectoryHandle('browser-worlds');
      for await (const [n, h] of (home as any).entries()) if (h.kind === 'directory') browserWorlds.push(n);
    } catch { /* no browser home at all */ }
    const st = (window as any).__atlasTestApi.getState();
    return { browserWorlds, rows: st.registry.worlds.map((w: any) => ({ name: w.name, where: w.where ?? 'folder' })) };
  });
}

/**
 * What `readInside` reads once the start's own pass has undone a cut-off move of the world `name`. The boot's
 * pass (the staged sweep, move recovery) runs first in the activation chain, so this reads until the world has
 * no row any more, up to 15 s, and says how long it took (a read at a fixed 3 s raced it: 2 of 3 red on 12-16
 * after a reload, 1 on 12-24 after a restart, each listing the world as a row that the pass then removed).
 * Never undone: the last reading comes back as it is, for the case's own expectations to fail on.
 */
export async function readUndone(page: Page, name: string, who: string): Promise<Awaited<ReturnType<typeof readInside>>> {
  const t0 = Date.now();
  let now = await readInside(page);
  const listed = () => now.rows.some(r => r.name === name);
  while (listed() && Date.now() - t0 < 15_000) { await sleep(250); now = await readInside(page); }
  console.log(`${who}: the move undone ${listed() ? 'not within 15 s' : `${Date.now() - t0} ms after the first read`}`);
  return now;
}

/** The home folder set (a folder world made in the grant), then the big world file opened in its data room. */
export async function startMove(a: App, wid: string, name: string): Promise<void> {
  await freshAtlas(a.page);
  const { worldId } = await makeFolderWorld(a.page, 'Home For Moves');
  const bytes = bigWorldFile(wid, name, FILES);
  const t0 = Date.now();
  await a.page.evaluate((h) => { window.location.hash = h; }, `#/w/${worldId}/import`);
  await a.page.locator('[data-role="file"]').setInputFiles({ name: 'big.owworld', mimeType: 'application/zip', buffer: bytes });
  console.log(`move-close: a world file of ${FILES} element files (${bytes.length} bytes) opened`);
  await caughtMidCopy(a.page, t0);
}

/** Polls the move's progress until it reads "Copying: k of N files" with 0 < k < N/2. */
export async function caughtMidCopy(page: Page, t0: number): Promise<void> {
  const progress = page.locator('[data-role="move-progress"]');
  let first: { k: number; at: number } | null = null;
  let last = '';
  while (Date.now() - t0 < 300_000) {
    last = (await progress.textContent({ timeout: 1000 }).catch(() => null)) ?? '';
    const m = last.match(/Copying: (\d+) of (\d+) files/);
    if (m) {
      const k = Number(m[1]);
      const n = Number(m[2]);
      if (!first) first = { k, at: Date.now() };
      if (k > 0 && k < n / 2) {
        console.log(`move-close: copying ${k} of ${n} files, ${Date.now() - t0} ms after the open (first seen at ${first.k}, ${first.at - t0} ms)`);
        return;
      }
      if (k >= n / 2) throw new Error(`the copy passed half way (${k} of ${n}) before a poll caught it: make the world bigger (OW_SUITE_MOVE_FILES)`);
    } else if (first) {
      throw new Error(`the copy ended before a poll caught it mid-way (now: "${last}"): make the world bigger (OW_SUITE_MOVE_FILES)`);
    }
    await sleep(150);
  }
  throw new Error(`no copy seen within 300 s of the open (progress: "${last}")`);
}

export async function relaunch(a: App, env?: Record<string, string>): Promise<App> {
  const next = await launchApp({ dataDir: a.dataDir, grant: a.grant, env });
  await next.page.waitForSelector('.atlas-shell');
  // The boot's pass (the staged sweep, the reconciliation, move recovery) runs first in the activation chain.
  await next.page.waitForTimeout(3000);
  return next;
}

