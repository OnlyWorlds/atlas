/**
 * The licences of what a build holds (scripts/licenses.mjs), on a small project made here and really
 * built by Vite: planted packages, one with a licence, one with a notice beside it, one in a worker,
 * one never imported, one with no licence at all. The real list is read by scripts/check-licenses.mjs
 * after the real build.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { build } from 'vite';
import { licensesPlugin, workerPackages, type OwnFont } from '../../scripts/licenses.mjs';

vi.setConfig({ testTimeout: 60_000 });

let root = '';
const put = (path: string, text: string): void => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};
const pack = (name: string, files: Record<string, string>, more: object = {}): void => {
  put(`node_modules/${name}/package.json`, JSON.stringify({ name, version: '1.2.3', license: 'MIT', type: 'module', main: 'index.js', ...more }));
  put(`node_modules/${name}/index.js`, `export const say = () => console.log(${JSON.stringify(`from ${name}`)});`);
  for (const [f, text] of Object.entries(files)) put(`node_modules/${name}/${f}`, text);
};

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'atlas-licenses-')));
  put('index.html', '<!doctype html><script type="module" src="/src/main.js"></script>');
  put('src/main.js', "import { say } from 'with-licence'; import { say as two } from '@scope/with-notice'; say(); two();");
  pack('with-licence', { LICENSE: 'Copyright (c) One\r\nThe words of one.\r\n' });
  pack('@scope/with-notice', { 'LICENSE.md': 'Copyright (c) Two', NOTICE: 'Two asks for this line.' }, { license: 'Apache-2.0' });
  pack('never-imported', { LICENSE: 'Copyright (c) Nobody here' });
});
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

async function list(o: { own?: OwnFont[]; texts?: Record<string, string> } = {}): Promise<string> {
  await build({ root, configFile: false, logLevel: 'silent', build: { modulePreload: false }, plugins: [licensesPlugin({ head: 'The head', ...o })] });
  return readFileSync(join(root, 'dist/licenses.txt'), 'utf8');
}

describe('licenses.txt', () => {
  it("names each package in the build by name, version and licence, with its licence's text and its notice", async () => {
    const text = await list();
    expect(text).toContain('\uFEFFThe head\n');
    expect(text.indexOf('  @scope/with-notice 1.2.3 (Apache-2.0)')).toBeGreaterThan(0);
    expect(text.indexOf('  with-licence 1.2.3 (MIT)')).toBeGreaterThan(text.indexOf('  @scope/with-notice 1.2.3'));
    expect(text).toContain('Copyright (c) One\nThe words of one.');
    expect(text).toContain('Copyright (c) Two');
    expect(text).toContain('Two asks for this line.');
    expect(text).not.toContain('\r');
    // the list is of the output: what is only installed is not in it
    expect(text).not.toContain('never-imported');
  });

  it("holds what is in a worker's own bundle", async () => {
    pack('in-the-worker', { LICENSE: 'Copyright (c) Three' });
    put('src/worker.js', "import { say } from 'in-the-worker'; say();");
    put('src/main.js', "new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });");
    expect(await list()).toContain('Copyright (c) Three');
  });

  it('stops the build and names the package that has no licence text, until the table holds one', async () => {
    pack('without', { NOTICE: 'A notice is no licence.' });
    put('src/main.js', "import { say } from 'without'; say();");
    await expect(list()).rejects.toThrow(/without 1\.2\.3 is in the build and has no licence text/);
    expect(existsSync(join(root, 'dist/licenses.txt'))).toBe(false);
    expect(await list({ texts: { without: 'Copyright (c) Found elsewhere' } })).toContain('Copyright (c) Found elsewhere');
  });

  it('takes no copyright line, and no path of a file elsewhere, for the licence', async () => {
    put('src/main.js', "import { say } from 'half'; say();");
    pack('half', { COPYRIGHT: 'Copyright (c) Half' }, { license: 'SEE LICENSE IN EULA.txt' });
    await expect(list()).rejects.toThrow(/half 1\.2\.3 is in the build and has no licence text/);
    put('node_modules/half/LICENSE', '../../LICENSE\n');
    await expect(list()).rejects.toThrow(/half 1\.2\.3 is in the build and has no licence text/);
    put('node_modules/half/LICENSE', 'The words of half.');
    expect(await list()).toContain('[COPYRIGHT]\n\nCopyright (c) Half\n\n[LICENSE]\n\nThe words of half.');
  });

  it('reads a package linked in from outside the project as the package it is', async () => {
    const beside = realpathSync(mkdtempSync(join(tmpdir(), 'atlas-licenses-beside-')));
    try {
      mkdirSync(join(beside, 'src'));
      writeFileSync(join(beside, 'package.json'), JSON.stringify({ name: 'linked', version: '4.5.6', license: 'MIT', type: 'module', main: 'src/index.js' }));
      // a package.json that only says how its folder is read names no package
      writeFileSync(join(beside, 'src/package.json'), JSON.stringify({ type: 'module' }));
      writeFileSync(join(beside, 'src/index.js'), "export const say = () => console.log('from linked');");
      symlinkSync(beside, join(root, 'node_modules/linked'), 'junction');
      put('src/main.js', "import { say } from 'linked'; say();");
      await expect(list()).rejects.toThrow(/linked 4\.5\.6 is in the build and has no licence text/);
      writeFileSync(join(beside, 'LICENSE'), 'Copyright (c) The Linked');
      expect(await list()).toContain('Copyright (c) The Linked');
    } finally { rmSync(beside, { recursive: true, force: true }); }
  });

  it('stops the build for a font of the repository that no licence is named for', async () => {
    put('src/fonts/face.woff2', 'not a real font');
    put('src/fonts/OFL.txt', 'Copyright (c) The Face Authors');
    put('src/main.css', "@font-face { font-family: Face; src: url('./fonts/face.woff2'); } body { font-family: Face; }");
    put('src/main.js', "import './main.css';");
    await expect(list()).rejects.toThrow(/the font src\/fonts\/face\.woff2/);
    const own = [{ at: /^src\/fonts\/face/, name: 'Face', version: '', license: 'OFL-1.1', source: 'https://example.com/face', file: 'src/fonts/OFL.txt' }];
    const text = await list({ own });
    expect(text).toContain('  Face (OFL-1.1)\n');
    expect(text).toContain('Copyright (c) The Face Authors');
  });

  it('sees a file small enough to be written into a stylesheet as data: a font, and a picture of a package', async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"/>';
    put('src/own.svg', svg);
    put('src/main.js', "import './main.css';");
    put('src/main.css', "body { background: url('./own.svg'); }");
    await list();
    expect(existsSync(join(root, 'dist/assets')) && readdirSync(join(root, 'dist/assets')).filter((f) => f.endsWith('.svg')), "the project's own is data still").toEqual([]);
    pack('pictures', { 'a.svg': svg });
    put('src/main.css', "body { background: url('../node_modules/pictures/a.svg'); }");
    await expect(list()).rejects.toThrow(/pictures 1\.2\.3 is in the build and has no licence text/);
    put('src/face.woff2', 'a very small font');
    put('src/main.css', "@font-face { font-family: Face; src: url('./face.woff2'); } body { font-family: Face; }");
    await expect(list()).rejects.toThrow(/the font src\/face\.woff2/);
  });

  it('stops the build for a font in public/, which no bundle holds', async () => {
    put('public/deep/face.woff2', 'not a real font');
    await expect(list()).rejects.toThrow(/the font public\/deep\/face\.woff2/);
  });

  it("finds a service worker's packages by the names they leave in it, and what those depend on", () => {
    pack('workbox-core', { LICENSE: 'Copyright (c) Workbox' });
    pack('workbox-expiration', { LICENSE: 'Copyright (c) Workbox' }, { dependencies: { idb: '7', 'workbox-core': '7' } });
    pack('idb', { LICENSE: 'Copyright (c) Idb' });
    const out = join(root, 'dist');
    expect(workerPackages(out, { root })).toEqual([]);
    put('dist/sw.js', "define(['./workbox-1a2b'],()=>{})");
    expect(() => workerPackages(out, { root })).toThrow(/names none of its Workbox packages/);
    put('dist/workbox-1a2b.js', 'try{self["workbox:expiration:7.4.0"]&&_()}catch(e){}');
    expect(workerPackages(out, { root }).map((p) => p.name).sort()).toEqual(['idb', 'workbox-core', 'workbox-expiration']);
  });
});
