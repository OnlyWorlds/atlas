// The Linux release's list of sources: every system library the AppImage carries, by the Ubuntu
// package it came from, with the address of that package's exact source; and the texts of the
// licences those packages point at. It is made from the finished AppImage and laid beside it
// (OnlyWorlds_<version>_linux-sources.txt), and the app's own list of licences names it.
//
// WebKitGTK, GTK, GLib, GStreamer and others in there are under the LGPL, which asks that whoever
// hands on a copy says where its source is and gives the licence's text. The packages' copyright
// files are in the AppImage, but they point at texts kept on a Debian system (/usr/share/common-licenses).
//
// Read from the files, not from a list written by hand: each program or library in the AppImage must
// belong to an installed package, or the build stops and names it.
import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, readSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

export const sourcesName = (version) => `OnlyWorlds_${version}_linux-sources.txt`;
/** Launchpad keeps every version Ubuntu ever published, so an address goes on working after an update. */
export const sourceAddress = (source, version) => `https://launchpad.net/ubuntu/+source/${source}/${version}`;

/** What is in the AppImage and in no package: the app itself, and the start scripts' program (both are in licenses-desktop.txt). */
const OURS = new Set(['usr/bin/OnlyWorlds', 'AppRun', 'AppRun.wrapped']);

function out(cmd, args, ok = [0]) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.error || !ok.includes(r.status)) throw new Error(`${cmd} failed (${r.status}): ${r.error ?? r.stderr}`);
  return r.stdout;
}

/** The programs and libraries under a folder, by their first four bytes; links are left out, since what they lead to is there itself. */
export function programsIn(root, at = '') {
  return readdirSync(join(root, at), { withFileTypes: true }).flatMap((e) => {
    const path = at ? `${at}/${e.name}` : e.name;
    if (e.isDirectory()) return programsIn(root, path);
    if (!e.isFile()) return [];
    const head = Buffer.alloc(4);
    const fd = openSync(join(root, path), 'r');
    try { readSync(fd, head, 0, 4, 0); } finally { closeSync(fd); }
    return head.toString('latin1') === '\x7fELF' ? [path] : [];
  });
}

/** `dpkg -S`'s answer: the packages that hold a file of each name. `a:amd64, b:amd64: /path` names two. */
export function ownersOf(answer) {
  const by = new Map();
  for (const line of answer.split('\n')) {
    const m = /^(?!diversion by )(.+?): (\/.*)$/.exec(line);
    if (!m) continue;
    const name = basename(m[2]);
    by.set(name, new Set([...(by.get(name) ?? []), ...m[1].split(', ')]));
  }
  return by;
}

/** The packages the files came from; one that belongs to none stops the build. */
export function packagesFor(files, owners) {
  const none = files.filter((f) => !OURS.has(f) && !owners.get(basename(f)));
  if (none.length) throw new Error(`sources: in the AppImage and in no package of this system, so nothing says where its source is: ${none.join(', ')}`);
  return [...new Set(files.filter((f) => !OURS.has(f)).flatMap((f) => [...owners.get(basename(f))]))].sort();
}

/** The list itself. `packages`: { name, version, source, sourceVersion }, `texts`: { name, text }. */
export function renderSources(version, packages, texts) {
  const bySource = new Map();
  for (const p of packages) {
    const key = `${p.source} ${p.sourceVersion}`;
    bySource.set(key, { ...p, names: [...(bySource.get(key)?.names ?? []), p.name] });
  }
  const rows = [...bySource.values()].sort((a, b) => (a.source < b.source ? -1 : 1));
  return `Sources of the system libraries in the OnlyWorlds AppImage ${version}

The AppImage carries libraries of Ubuntu 22.04. Several of them (WebKitGTK,
GTK, GLib and GStreamer among them) are under the GNU Lesser General Public
License. This is where the source of each one is: the very version that is in
the AppImage, with Ubuntu's own changes to it. The copyright files of the
packages are inside the AppImage, in usr/share/doc. The texts of the licences
they point at follow the list.

They are the files Ubuntu built, with two changes made by the tools that pack
the AppImage (linuxdeploy and Tauri's bundler), so that they work from inside
it: each library is told to look for the others beside it (its run path), and
in WebKitGTK's files /usr in a path is written as ././ instead.

The .deb carries none of these libraries: your system installs its own.

You can use your own build of any of them: unpack the AppImage with
--appimage-extract, put your library in the place of the one in usr/lib, and
start AppRun.

${rows.map((r) => `${r.source} ${r.sourceVersion}\n  ${sourceAddress(r.source, r.sourceVersion)}\n  in the AppImage from: ${r.names.sort().join(', ')}`).join('\n\n')}
${texts.map((t) => `\n${'='.repeat(80)}\n${t.name}\n${'='.repeat(80)}\n\n${t.text.replace(/\r\n/g, '\n').trimEnd()}\n`).join('')}`;
}

/** The licences' own texts a set of copyright files points at. */
export const textsNamed = (copyrights) => [...new Set(copyrights.flatMap((c) => [...c.matchAll(/\/usr\/share\/common-licenses\/([A-Za-z][A-Za-z0-9]*(?:-[0-9]+(?:\.[0-9]+)*)?)/g)].map((m) => m[1])))].sort();

/** Written beside the finished AppImage; `also`: packages whose files were copied in by another road than linuxdeploy's. */
export function writeSources(appimage, version, dir, also = []) {
  const tmp = mkdtempSync(join(tmpdir(), 'ow-sources-'));
  try {
    const r = spawnSync(appimage, ['--appimage-extract'], { cwd: tmp, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    if (r.status !== 0) throw new Error(`${appimage} --appimage-extract failed (${r.status}): ${r.error ?? r.stderr}`);
    const files = programsIn(join(tmp, 'squashfs-root'));
    // 1: a name nobody owns, which packagesFor says by name
    const owners = ownersOf(out('dpkg', ['-S', ...new Set(files.filter((f) => !OURS.has(f)).map((f) => `*/${basename(f)}`))], [0, 1]));
    const names = [...new Set([...packagesFor(files, owners), ...also])];
    const packages = out('dpkg-query', ['-W', '-f', '${binary:Package}\\t${Version}\\t${source:Package}\\t${source:Version}\\n', ...names]).trim().split('\n').map((l) => {
      const [name, v, source, sourceVersion] = l.split('\t');
      return { name: name.replace(/:amd64$/, ''), version: v, source, sourceVersion };
    });
    const copyrights = packages.map((p) => readFileSync(`/usr/share/doc/${p.name}/copyright`, 'utf8'));
    const common = '/usr/share/common-licenses';
    const [here, absent] = [true, false].map((is) => textsNamed(copyrights).filter((name) => existsSync(`${common}/${name}`) === is));
    // a copyright file can point at a name Ubuntu does not keep: said, since the list cannot bring that text
    if (absent.length) console.log(`sources: named by a copyright file and not in ${common}: ${absent.join(', ')}`);
    const texts = here.map((name) => ({ name, text: readFileSync(`${common}/${name}`, 'utf8') }));
    if (!texts.some((t) => t.name.startsWith('LGPL'))) throw new Error('sources: no LGPL text was found for the libraries in the AppImage');
    const file = join(dir, sourcesName(version));
    writeFileSync(file, renderSources(version, packages, texts), 'utf8');
    console.log(`sources: ${files.length} programs and libraries, ${packages.length} packages, ${texts.length} licence texts (${texts.map((t) => t.name).join(', ')}) in ${file}`);
    return file;
  } finally {
    // a folder this call made itself, under the system's own temp folder
    rmSync(tmp, { recursive: true, force: true });
  }
}
