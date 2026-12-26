// The desktop app's second list of licences, licenses-desktop.txt, beside Atlas's own licenses.txt
// in the page the app carries: the Rust crates of the shell, and on Windows of the service, with
// Rust's standard library; the packages in the service's script; Node's own file, for the node.exe
// beside it; the face the window's bar is set in; and the texts each tool in a tab brings in its archive.
//
// The crates are the ones cargo resolves for this system, by its own word (`cargo metadata`), and
// the texts are the files each crate ships in cargo's registry, so nothing new is installed. Left
// out is what only builds the program: build and test dependencies, and what a macro crate itself
// depends on. A crate with no text stops the build and is named (CRATE_TEXTS holds the answer), and so
// does one with a licence file deeper inside it that no table names (MORE_TEXTS, NOT_IN_IT).
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checked, hasLicence, isLicence, licenceFiles, mitText, packagesOf, renderLicenses, tidy } from '../../scripts/licenses.mjs';
import { CACHE_DIR, NODE_LICENSE_SHA256, NODE_VERSION } from '../service/scripts/fetch-node.mjs';
import { sourcesName } from './linux-sources.mjs';
import { TOOLS, archiveOf, fetched, filesOf } from './tools.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const DESKTOP = resolve(here, '..');
export const DESKTOP_LICENSES = 'licenses-desktop.txt';

const BSD3_MICROSOFT = `Copyright (C) Microsoft Corporation. All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are
met:

   * Redistributions of source code must retain the above copyright
notice, this list of conditions and the following disclaimer.
   * Redistributions in binary form must reproduce the above
copyright notice, this list of conditions and the following disclaimer
in the documentation and/or other materials provided with the
distribution.
   * The name of Microsoft Corporation, or the names of its contributors
may not be used to endorse or promote products derived from this
software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
"AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.`;

const OBJC2 = mitText('Copyright 2026 Mads Marquart');
const DLOPEN2 = mitText('Copyright (c) 2017 Szymon Wieloch\nCopyright (C) 2019 Ahmed Masud <ahmed.masud@saf.ai>\nCopyright (C) 2022 OpenByte <development.openbyte@gmail.com>');
const WEBVIEW2 = mitText('Copyright (c) 2021 Bill Avery');

/**
 * Crates that ship no licence file: the text, and where it was read (each on 2026-12-25). `as` names
 * another crate of the graph whose file is the same text.
 */
export const CRATE_TEXTS = {
  // https://github.com/dropbox/rust-alloc-no-stdlib/blob/master/LICENSE, one repository with alloc-no-stdlib
  'alloc-stdlib': { as: 'alloc-no-stdlib' },
  // https://github.com/servo/stylo: its files name the MPL-2.0, whose text cssparser ships whole
  selectors: { as: 'cssparser' },
  // https://github.com/madsmtm/objc2/blob/main/LICENSE-MIT.txt (MIT for every crate there: LICENSE.md)
  ...Object.fromEntries(['block2', 'dispatch2', 'objc2', 'objc2-app-kit', 'objc2-core-foundation', 'objc2-core-graphics', 'objc2-encode', 'objc2-exception-helper', 'objc2-foundation', 'objc2-io-surface', 'objc2-osa-kit', 'objc2-quartz-core', 'objc2-web-kit'].map((n) => [n, { text: OBJC2 }])),
  // https://github.com/OpenByteDev/dlopen2/blob/master/LICENSE
  dlopen2: { text: DLOPEN2 },
  dlopen2_derive: { text: DLOPEN2 },
  // https://github.com/tauri-apps/libappindicator-rs/blob/main/LICENSE-MIT
  'libappindicator-sys': { text: mitText('Copyright (c) 2017-2021 qDot\nCopyright (c) 2021 Tauri Apps Contributors') },
  // https://github.com/wravery/webview2-rs/blob/main/LICENSE
  'webview2-com': { text: WEBVIEW2 },
  'webview2-com-macros': { text: WEBVIEW2 },
  // and in this one, Microsoft's WebView2 loader, linked into the program: LICENSE.txt of
  // https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.3650.58
  'webview2-com-sys': { text: `${WEBVIEW2}\n[Microsoft's WebView2 loader, which this crate carries]\n\n${BSD3_MICROSOFT}` },
};

/**
 * Code or tables from elsewhere that a crate carries deeper inside itself, with their own licence file
 * there: compiled into the program, so the file goes along with the crate's own.
 */
export const MORE_TEXTS = {
  // the field arithmetic crypto/curve25519/curve25519.c includes; what src/polyfill.rs has from once_cell
  ring: ['third_party/fiat/LICENSE', 'src/polyfill/once_cell/LICENSE-MIT'],
  // the Unicode tables its features compile in
  'regex-syntax': ['src/unicode_tables/LICENSE-UNICODE'],
};
/** The other licence files found deeper inside a crate, and why each is passed over; a folder ends in "/". */
export const NOT_IN_IT = {
  ring: ['src/polyfill/once_cell/LICENSE-APACHE'], // the other half of a choice whose MIT half is taken
  'tracing-core': ['src/spin/'], // compiled only without its `std` feature, which is on
  'libdbus-sys': ['vendor/'], // compiled only with its `vendored` feature, which is off
};
/** Folders of a crate that no program holds. */
const ASIDE = /^(tests?|benches|examples?|fuzz)$/i;

/**
 * The licence files deeper inside a crate that go along with it, from MORE_TEXTS. One that neither table
 * names stops the build, and so does a named one that is gone: what the crate carries has changed.
 */
function deeperFiles(p, more, notInIt) {
  const dir = dirname(p.manifest_path);
  const [wanted, passed] = [more[p.name] ?? [], notInIt[p.name] ?? []];
  const found = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
    .map((e) => relative(dir, join(e.parentPath, e.name)).replaceAll('\\', '/'))
    .filter((f) => {
      const [name, ...folders] = f.split('/').reverse();
      return folders.length && !folders.some((d) => ASIDE.test(d)) && (isLicence(name) || folders.some((d) => /^licen[cs]es?$/i.test(d)));
    });
  const gone = wanted.find((f) => !found.includes(f));
  if (gone) throw new Error(`licences: ${p.name} ${p.version} no longer has ${gone}, which goes along with it (MORE_TEXTS). See what it carries now.`);
  const unknown = found.find((f) => !wanted.includes(f) && !passed.some((q) => f === q || (q.endsWith('/') && f.startsWith(q))));
  if (unknown) throw new Error(`licences: ${p.name} ${p.version} has a licence of its own for a part of it, ${unknown}. See whether that part is compiled into the program, and name the file in MORE_TEXTS or NOT_IN_IT.`);
  return wanted.map((file) => ({ file, text: tidy(readFileSync(join(dir, file), 'utf8')) }));
}

const kept = (file) => readFileSync(join(here, 'licenses', file), 'utf8');
/**
 * What the toolchain's own notices leave out of the standard library, though it is in it: the files in
 * desktop/scripts/licenses/, each read on 2026-12-25. Rust 1.101 names all of them but addr2line and
 * compiler-builtins; 1.94 to 1.100 leave out more of what reads a backtrace. Where the page has one, the
 * page is what is taken.
 */
export const STD_TEXTS = {
  // https://github.com/gimli-rs/addr2line, LICENSE-MIT
  addr2line: { license: 'Apache-2.0 OR MIT', source: 'https://crates.io/crates/addr2line', text: kept('addr2line.txt') },
  // the next four: LICENSE-MIT of each, as Rust 1.101.0's page carries it
  adler2: { license: '0BSD OR MIT OR Apache-2.0', source: 'https://crates.io/crates/adler2', text: kept('adler2.txt') },
  memchr: { license: 'Unlicense OR MIT', source: 'https://crates.io/crates/memchr', text: kept('memchr.txt') },
  miniz_oxide: { license: 'MIT OR Zlib OR Apache-2.0', source: 'https://crates.io/crates/miniz_oxide', text: kept('miniz_oxide.txt') },
  object: { license: 'Apache-2.0 OR MIT', source: 'https://crates.io/crates/object', text: kept('object.txt') },
  // https://github.com/rust-lang/rust/tree/1.101.0/library/compiler-builtins, LICENSE.txt
  compiler_builtins: { license: 'MIT AND Apache-2.0 WITH LLVM-exception AND (MIT OR Apache-2.0)', source: 'https://github.com/rust-lang/rust/tree/main/library/compiler-builtins', text: kept('compiler-builtins.txt') },
};
/**
 * What the Windows installer brings that no tool can name, so it is written here by hand (each read on
 * 2026-12-25): its script, src-tauri/nsis/installer.nsi, is Tauri's own with changes of ours; the
 * helper Tauri's bundler puts beside it; and NSIS, whose programs unpack the app and later remove it.
 */
export const INSTALLER = [
  { name: "Tauri's installer script", version: '', license: 'MIT OR Apache-2.0', source: 'https://github.com/tauri-apps/tauri/tree/dev/crates/tauri-bundler/src/bundle/windows/nsis', files: [{ file: 'LICENSE_MIT', text: mitText('Copyright (c) 2017 - Present Tauri Apps Contributors').trim() }] },
  { name: 'nsis-tauri-utils', version: '', license: 'MIT OR Apache-2.0', source: 'https://github.com/tauri-apps/nsis-tauri-utils', files: [{ file: 'LICENSE_MIT', text: mitText('Copyright (c) 2019 - 2022 Tauri Programme within The Commons Conservancy').trim() }] },
  // COPYING of the NSIS that Tauri's bundler fetches
  { name: 'NSIS', version: '', license: 'Zlib, bzip2 and CPL-1.0', source: 'https://nsis.sourceforge.io/License', files: [{ file: 'COPYING', text: kept('nsis.txt').replace(/\r\n/g, '\n').replace(/[ \t]+$/gm, '').trim() }] },
];
/**
 * What the AppImage has of its own around the app, by hand for the same reason (each read on 2026-12-25):
 * the program at its head, which opens it; the AppRun inside, which starts the app; and the small scripts
 * linuxdeploy writes there. The hook of its GStreamer plugin is not here: that repository names no licence.
 */
export const APPIMAGE = [
  // its LICENSE names what is linked into it, and each of those texts follows, read at the address beside it;
  // mimalloc is in its Makefile and its binary, and not in that LICENSE
  { name: "The AppImage's runtime", version: '', license: 'MIT, and the licences of what is inside it, LGPL-2.1 for libfuse', source: 'https://github.com/AppImage/type2-runtime', files: [{ file: 'LICENSE', text: tidy(kept('appimage-runtime.txt')) }] },
  // the head of src/AppRun.c; Tauri's bundler fetches a copy of the built one
  { name: 'AppRun', version: '', license: 'MIT', source: 'https://github.com/AppImage/AppImageKit/blob/master/src/AppRun.c', files: [{ file: 'AppRun.c', text: tidy(kept('apprun.txt')) }] },
  // LICENSE.txt there, and of linuxdeploy-plugin-gtk
  { name: 'linuxdeploy', version: '', license: 'MIT', source: 'https://github.com/linuxdeploy/linuxdeploy', files: [{ file: 'LICENSE.txt', text: tidy(mitText('Copyright 2018 TheAssassin\nCopyright 2018-2019 TheAssassin and the linuxdeploy contributors')) }] },
];
/** What comes around the program in its download, by system. */
export const aroundIt = (platform) => ({ win32: INSTALLER, linux: APPIMAGE })[platform] ?? [];

/** What the list says before its names. */
export const headOf = (platform, version) => `Licences of the code in the OnlyWorlds desktop app

The app is made by OnlyWorlds under the MIT License
(https://github.com/OnlyWorlds/atlas). It is Atlas, whose own list is
licenses.txt, inside a program built with the work of others: what is
compiled into that program or placed beside it is named here, with its
licence and the address of its source. Where a part is offered under a
choice of licences, MIT is the one taken if the part ships its text; if it
does not, the texts it ships are here.${platform === 'linux' ? `

The AppImage also carries libraries of the Linux system it was built on
(WebKitGTK, GTK, GStreamer and what they need). They are not named here:
they are under licences of their own, and the copyright files of their
packages are in the AppImage, in usr/share/doc. Which libraries they are,
where the source of each one is, and the texts of their licences:
https://static.onlyworlds.com/desktop/${version}/${sourcesName(version)}` : ''}`;

/** The standard library's own crates, under the licence it has itself. */
const STD_OWN = /^(alloc|core|std|std_detect|panic_abort|panic_unwind|proc_macro|profiler_builtins|sysroot|test|unwind|rustc_std_workspace_\w+)$/;

function out(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed (${r.status}): ${r.stderr || r.error}`);
  return r.stdout;
}

/**
 * Of a crate offered under a choice that has MIT in it, the MIT text and whatever notices stand
 * beside it; of every other, all its files.
 */
export function chosenFiles(license, files) {
  const choice = /\bMIT\b/.test(license) && /\bOR\b|\//.test(license) && !/\bAND\b/.test(license);
  if (!choice || !files.some((f) => /mit(\.|$)/i.test(f.file))) return files;
  return files.filter((f) => /mit(\.|$)/i.test(f.file) || /^(copyright|notice)|third[-_]?party/i.test(f.file));
}

/** The crates in a program, from what `cargo metadata` says: its normal dependencies, all the way down. */
export function cratesOf(meta, texts = CRATE_TEXTS, more = MORE_TEXTS, notInIt = NOT_IN_IT) {
  const byId = new Map(meta.packages.map((p) => [p.id, p]));
  const deps = new Map(meta.resolve.nodes.map((n) => [n.id, n.deps.filter((d) => d.dep_kinds.some((k) => k.kind === null)).map((d) => d.pkg)]));
  const macro = (p) => p.targets.some((t) => t.kind.includes('proc-macro'));
  const seen = new Set();
  const queue = [...deps.get(meta.resolve.root)];
  while (queue.length) {
    const id = queue.pop();
    if (seen.has(id)) continue;
    seen.add(id);
    // a macro's words end up in the program, the parser it is made with does not
    if (!macro(byId.get(id))) queue.push(...deps.get(id));
  }
  const crates = [...seen].map((id) => byId.get(id));
  const own = (p) => licenceFiles(dirname(p.manifest_path));
  return crates.map((p) => {
    let files = own(p);
    const t = texts[p.name];
    if (!hasLicence(files) && t) {
      const like = t.as && crates.find((c) => c.name === t.as);
      files = [...(t.text ? [{ file: 'LICENSE', text: t.text.trim() }] : like ? own(like) : []), ...files];
    }
    return checked({ name: p.name, version: p.version, license: p.license, source: `https://crates.io/crates/${p.name}/${p.version}`, files: [...chosenFiles(p.license ?? '', files), ...deeperFiles(p, more, notInIt)] });
  });
}

const plain = (html) => html.replace(/<[^>]*>/g, '').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');

/**
 * Rust's standard library, which every Rust program holds: the notices the toolchain ships for it
 * (share/doc/rust/COPYRIGHT-library.html), its own part and each crate inside it. That page lists the
 * crates of every system and of the library's own tests; `held` names the ones compiled into the
 * library for this system (its .rlib files), and each of those must have its text.
 */
export function standardLibrary(html, licence, version, held) {
  const [inTree, outOfTree] = html.split('<h2 id="out-of-tree-dependencies">');
  const own = inTree.split('<h2 id="in-tree-files">')[1];
  if (!outOfTree || !own) throw new Error('licences: the notices of Rust\'s standard library have another shape than the one read here.');
  const notices = plain(own.slice(own.indexOf('</h2>'))).split('\n').map((l) => l.trim()).filter(Boolean).join('\n');
  const source = 'https://github.com/rust-lang/rust';
  const std = checked({ name: "Rust's standard library", version, license: 'MIT OR Apache-2.0', source, files: [
    { file: 'COPYRIGHT', text: notices }, ...['MIT', 'BSD-2-Clause', 'Unicode-3.0'].map((n) => ({ file: n, text: licence(n).replace(/\r\n/g, '\n').trim() })),
  ] });
  const listed = outOfTree.split('<h3>').slice(1).map((part) => {
    const [, name, v] = /^\S+ (.+?)-(\d+\.\d+\.\d+[^<]*)<\/h3>/.exec(part) ?? [];
    if (!name) throw new Error(`licences: a crate of Rust's standard library could not be read: ${part.slice(0, 80)}`);
    const license = plain(/<b>License:<\/b>([^\n]*)/.exec(part)?.[1] ?? '').trim();
    const files = [...part.matchAll(/<summary><code>([^<]*)<\/code><\/summary>\s*<pre>([\s\S]*?)<\/pre>/g)].map((m) => ({ file: plain(m[1]), text: plain(m[2]).split('\n').map((l) => l.trimEnd()).join('\n').replace(/^\n+|\n+$/g, '') }));
    return { name, version: v, license, source: `https://crates.io/crates/${name}/${v}`, files: chosenFiles(license, files) };
  });
  const inside = [...held].filter((crate) => !STD_OWN.test(crate)).flatMap((crate) => {
    const found = listed.filter((p) => p.name.replaceAll('-', '_') === crate);
    if (found.length) return found;
    const t = STD_TEXTS[crate];
    return [{ name: crate, version: '', license: t?.license ?? '', source: t?.source ?? source, files: t ? [{ file: 'LICENSE', text: t.text.trim() }] : [] }];
  });
  return [std, ...inside.map(checked)];
}

/** Node's own licence file, which names all that is inside node.exe: fetched once for its version, in three tries as the tools' archives are, and held to a kept hash. */
export async function nodeLicence({ cache = CACHE_DIR, url = `https://raw.githubusercontent.com/nodejs/node/${NODE_VERSION}/LICENSE`, sha256 = NODE_LICENSE_SHA256, waits = [2000, 10000] } = {}) {
  const at = join(cache, 'LICENSE');
  let bytes = existsSync(at) ? readFileSync(at) : null;
  if (!bytes) {
    const r = await fetched(url, waits);
    if (!r.bytes) throw new Error(`${url}: HTTP ${r.status}`);
    bytes = r.bytes;
  }
  const got = createHash('sha256').update(bytes).digest('hex');
  if (got !== sha256) throw new Error(`licences: Node's LICENSE for ${NODE_VERSION} has SHA-256 ${got}, not the kept NODE_LICENSE_SHA256 ${sha256}`);
  mkdirSync(cache, { recursive: true });
  writeFileSync(at, bytes);
  return { name: 'Node.js', version: NODE_VERSION, license: 'MIT, and the licences of what is inside it', source: url, files: [{ file: 'LICENSE', text: bytes.toString('utf8').replace(/\r\n/g, '\n').trim() }] };
}

/**
 * The tools the app carries in tabs (tools.json), each with the licence texts its own page brings: the
 * files of its archive so named, read from the archive itself, which is had and checked by its hash as
 * the build's later step does (tools.mjs), since this list is written before that step unpacks it. A
 * new archive brings its new texts; one with no licenses.txt stops the build and is named.
 */
export async function toolLicences(tools = TOOLS, from = {}) {
  const list = [];
  for (const tool of tools) {
    const files = [...filesOf(await archiveOf(tool, from))].filter(([name]) => isLicence(name.split('/').pop())).map(([file, bytes]) => ({ file, text: tidy(bytes.toString('utf8')) }));
    if (!files.some((f) => f.file === 'licenses.txt' && f.text)) throw new Error(`licences: ${tool.title} is carried in a tab of the app, and its archive (${tool.archive}) holds no licenses.txt for what its page is made of. Its own build writes one; carry a release that has it.`);
    list.push(checked({ name: tool.title, version: '', license: 'the licences of what its page is made of', source: tool.archive, files }));
  }
  return list;
}

/** Writes licenses-desktop.txt into the web build the app carries. */
export async function writeDesktopLicenses(webDir) {
  const windows = process.platform === 'win32';
  const triple = /^host: (.+)$/m.exec(out('rustc', ['-vV']))[1].trim();
  const crates = (dir) => cratesOf(JSON.parse(out('cargo', ['metadata', '--locked', '--format-version', '1', '--filter-platform', triple, '--manifest-path', join(DESKTOP, dir, 'Cargo.toml')])));
  const sysroot = out('rustc', ['--print', 'sysroot']).trim();
  const doc = join(sysroot, 'share', 'doc', 'rust');
  const held = new Set(readdirSync(join(sysroot, 'lib', 'rustlib', triple, 'lib')).flatMap((f) => /^lib(\w+)-[0-9a-f]+\.rlib$/.exec(f)?.[1] ?? []));
  if (!held.has('std')) throw new Error(`licences: no standard library for ${triple} in ${sysroot}`);
  const packages = [
    ...crates('src-tauri'),
    ...standardLibrary(readFileSync(join(doc, 'COPYRIGHT-library.html'), 'utf8'), (n) => readFileSync(join(doc, 'licenses', `${n}.txt`), 'utf8'), out('rustc', ['-V']).split(' ')[1], held),
    { name: 'Source Serif 4', version: '', license: 'OFL-1.1', source: 'https://github.com/adobe-fonts/source-serif', files: licenceFont() },
  ];
  // the service, what it runs and the tools in tabs are in the Windows app alone
  if (windows) {
    // the bundler is installed where the service is built, so it is asked for only here
    const { bundledModules } = await import('../service/scripts/bundle-glue.mjs');
    const service = join(DESKTOP, 'service');
    packages.push(...crates('service'), ...packagesOf(await bundledModules(), { root: service }), await nodeLicence(), ...await toolLicences());
  }
  packages.push(...aroundIt(process.platform));
  const text = renderLicenses(headOf(process.platform, JSON.parse(readFileSync(join(DESKTOP, '..', 'package.json'), 'utf8')).version), packages);
  writeFileSync(join(webDir, DESKTOP_LICENSES), text, 'utf8');
  console.log(`licences: ${new Set(packages.map((p) => `${p.name}@${p.version}`)).size} crates and parts in ${DESKTOP_LICENSES} (${Math.round(Buffer.byteLength(text) / 1024)} KB)`);
}

const licenceFont = () => [{ file: 'OFL.txt', text: readFileSync(join(DESKTOP, 'window', 'fonts', 'OFL.txt'), 'utf8').replace(/\r\n/g, '\n').trim() }];

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) await writeDesktopLicenses(resolve(process.argv[2] ?? '.'));
