// Worlds made for a check: the practice world with many more element files (new ids, new names),
// for the read counts, the hold-open windows and the measures. Ids are random version-4 UUIDs.
import { mkdirSync, readFileSync, readdirSync, writeFileSync, statSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { FIXTURES } from './harness.mjs';

/** Copies the practice world to `to` and adds `extra` element files, cycling through its elements. */
export function bigWorld(to, extra, { id } = {}) {
  const from = join(FIXTURES, 'practice-world');
  mkdirSync(to, { recursive: true });
  const world = JSON.parse(readFileSync(join(from, 'world.json'), 'utf8'));
  if (id) { world.id = id; world.name = `${world.name} (large)`; }
  writeFileSync(join(to, 'world.json'), id ? JSON.stringify(world, null, 2) : readFileSync(join(from, 'world.json')));
  const files = [];
  for (const type of readdirSync(join(from, 'elements'))) {
    mkdirSync(join(to, 'elements', type), { recursive: true });
    for (const f of readdirSync(join(from, 'elements', type))) {
      const text = readFileSync(join(from, 'elements', type, f));
      writeFileSync(join(to, 'elements', type, f), text);
      files.push({ type, text: text.toString('utf8') });
    }
  }
  for (let i = 0; i < extra; i++) {
    const src = files[i % files.length];
    const body = JSON.parse(src.text);
    body.id = randomUUID();
    body.name = `${body.name ?? 'Element'} ${i}`;
    writeFileSync(join(to, 'elements', src.type, `made-${i}--${body.id.slice(-8)}.json`), JSON.stringify(body, null, 2));
  }
  return to;
}

/** Bytes and files of a folder. */
export function sizeOf(dir) {
  let bytes = 0;
  let count = 0;
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else { bytes += statSync(p).size; count += 1; }
    }
  };
  walk(dir);
  return { bytes, files: count };
}

/** Every file's bytes and modified time, for comparing before and after. */
export function fingerprint(dir) {
  const out = {};
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out[p] = { mtime: statSync(p).mtimeMs, bytes: readFileSync(p).toString('base64') };
    }
  };
  walk(dir);
  return out;
}
