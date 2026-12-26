// The list of sources beside the Linux release (scripts/linux-sources.mjs): made from the files in the
// AppImage, so a library no package owns stops the build. The whole is made on Linux, by the bundle job.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DESKTOP, TEMP } from '../lib.mjs';
import { removeFolder } from '../../service/test/lib/links.mjs';

const { ownersOf, packagesFor, programsIn, renderSources, sourcesName, textsNamed } = await import(pathToFileURL(join(DESKTOP, 'scripts', 'linux-sources.mjs')).href);
const { headOf } = await import(pathToFileURL(join(DESKTOP, 'scripts', 'licenses.mjs')).href);

const ANSWER = [
  'libgtk-3-0:amd64: /usr/lib/x86_64-linux-gnu/libgtk-3.so.0',
  'libglib2.0-0:amd64, libglib2.0-dev:amd64: /usr/lib/x86_64-linux-gnu/libglib-2.0.so.0',
  'diversion by dash from: /bin/libodd.so',
].join('\n');

test('each library is laid to the packages that hold a file of its name, and one that nobody holds stops the build', () => {
  const owners = ownersOf(ANSWER);
  assert.deepEqual(packagesFor(['usr/bin/OnlyWorlds', 'AppRun.wrapped', 'usr/lib/libgtk-3.so.0', 'usr/lib/libglib-2.0.so.0'], owners), ['libglib2.0-0:amd64', 'libglib2.0-dev:amd64', 'libgtk-3-0:amd64']);
  assert.throws(() => packagesFor(['usr/lib/libgtk-3.so.0', 'usr/lib/libstray.so.1'], owners), /in no package of this system.*: usr\/lib\/libstray\.so\.1$/);
  assert.throws(() => packagesFor(['usr/lib/libodd.so'], owners), /libodd/);
});

test('a program is known by its first bytes, not by its name', () => {
  const root = join(TEMP, 'b18-programs');
  removeFolder(root);
  mkdirSync(join(root, 'usr', 'lib'), { recursive: true });
  writeFileSync(join(root, 'usr', 'lib', 'WebKitWebProcess'), Buffer.from('\x7fELF and more', 'latin1'));
  writeFileSync(join(root, 'usr', 'lib', 'libfake.so'), 'words');
  writeFileSync(join(root, 'usr', 'lib', 'empty.so'), '');
  assert.deepEqual(programsIn(root), ['usr/lib/WebKitWebProcess']);
  removeFolder(root);
});

test('the list names one source once with the exact version, and brings the texts the copyright files point at', () => {
  const p = (name, source, sourceVersion) => ({ name, version: '1', source, sourceVersion });
  const names = textsNamed(['see /usr/share/common-licenses/LGPL-2.1.', "`/usr/share/common-licenses/LGPL-2.1' and /usr/share/common-licenses/Apache-2.0,", '/usr/share/common-licenses/GPL', 'in /usr/share/common-licenses/CC0-1.0.']);
  assert.deepEqual(names, ['Apache-2.0', 'CC0-1.0', 'GPL', 'LGPL-2.1']);
  const text = renderSources('1.2.3', [p('libwebkit2gtk-4.1-0', 'webkit2gtk', '2.50.4-0ubuntu0.22.04.1'), p('libjavascriptcoregtk-4.1-0', 'webkit2gtk', '2.50.4-0ubuntu0.22.04.1'), p('libglib2.0-0', 'glib2.0', '2.72.4-0ubuntu2.6')], [{ name: 'LGPL-2.1', text: 'its words\r\n' }]);
  assert.equal(text.match(/launchpad\.net/g).length, 2);
  assert.match(text, /https:\/\/launchpad\.net\/ubuntu\/\+source\/webkit2gtk\/2\.50\.4-0ubuntu0\.22\.04\.1\n {2}in the AppImage from: libjavascriptcoregtk-4\.1-0, libwebkit2gtk-4\.1-0\n/);
  assert.match(text, /={80}\nLGPL-2\.1\n={80}\n\nits words\n$/);
  assert.ok(!text.includes('\r'));
  // read on the 1.139.0 AppImage beside Ubuntu's own files: they are not the same bytes, and the list says so
  assert.match(text, /two changes made by the tools that pack/);
});

test("the app's own list says where the sources are, by the name the release gives the file", () => {
  assert.ok(headOf('linux', '1.2.3').includes(`https://static.onlyworlds.com/desktop/1.2.3/${sourcesName('1.2.3')}`));
  assert.ok(!headOf('win32', '1.2.3').includes('linux-sources'));
});
