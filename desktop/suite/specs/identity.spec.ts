/**
 * §2b "One folder, one identity" and §8 "Tokens": two handles rebuilt from
 * tokens for the same folder (a child of a grant among them) answer
 * isSameEntry true and resolve as one tree, compared without regard to case,
 * each name returned as the disk spells it. A token the shell does not know
 * answers undefined; dropping one token never revokes another's grant.
 */
import { test, expect } from 'playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launchApp, type App } from '../lib/app';

test.describe.configure({ mode: 'serial' });
let app: App;
test.beforeAll(async () => { app = await launchApp(); });
test.afterAll(async () => { await app?.close().catch(() => app.kill()); });

test('two handles rebuilt from tokens, a child of the grant among them, are one folder', async () => {
  await app.page.evaluate(async () => { await (window as any).__atlasTestApi.grantRoot({ clear: true }); });
  mkdirSync(join(app.grant!, 'Home Of Worlds', 'Sikelia', 'elements', 'character'), { recursive: true });
  writeFileSync(join(app.grant!, 'Home Of Worlds', 'Sikelia', 'elements', 'character', 'Aralia.json'), '{}');
  const r = await app.page.evaluate(async () => {
    const shell = (window as any).__owShell;
    const root = await (window as any).__atlasTestApi.grantRoot();
    const home = await root.getDirectoryHandle('home of worlds'); // spelled in another case
    const world = await home.getDirectoryHandle('SIKELIA');
    const tRoot = await shell.vault.keep(root);
    const tWorld1 = await shell.vault.keep(world);
    const tWorld2 = await shell.vault.keep(await (await root.getDirectoryHandle('Home Of Worlds')).getDirectoryHandle('Sikelia'));
    const rRoot = await shell.vault.rebuild(tRoot);
    const w1 = await shell.vault.rebuild(tWorld1);
    const w2 = await shell.vault.rebuild(tWorld2);
    const file = await (await (await w2.getDirectoryHandle('elements')).getDirectoryHandle('character')).getFileHandle('aralia.json');
    const out: Record<string, unknown> = {
      rebuiltChild: Boolean(w1) && w1.kind === 'directory',
      same12: await w1.isSameEntry(w2),
      sameWorld: await w1.isSameEntry(world),
      names: [home.name, world.name, w1.name, w2.name, file.name],
      resolveFromRoot: await rRoot.resolve(file),
      resolveFromW1: await w1.resolve(file),
      rootResolvesW2: await rRoot.resolve(w2),
      unknown: await shell.vault.rebuild('ow1.not-a-token-the-shell-minted'),
    };
    await shell.vault.drop(tWorld1);
    out.afterDropW1 = await shell.vault.rebuild(tWorld1);
    const still = await shell.vault.rebuild(tWorld2);
    out.otherStillOpens = Boolean(still) && (await still.getDirectoryHandle('elements')).kind === 'directory';
    out.rootStillOpens = Boolean(await shell.vault.rebuild(tRoot));
    return out;
  });
  expect(r.rebuiltChild).toBe(true);
  expect(r.same12).toBe(true);
  expect(r.sameWorld).toBe(true);
  expect(r.names).toEqual(['Home Of Worlds', 'Sikelia', 'Sikelia', 'Sikelia', 'Aralia.json']);
  expect(r.resolveFromRoot).toEqual(['Home Of Worlds', 'Sikelia', 'elements', 'character', 'Aralia.json']);
  expect(r.resolveFromW1).toEqual(['elements', 'character', 'Aralia.json']);
  expect(r.rootResolvesW2).toEqual(['Home Of Worlds', 'Sikelia']);
  expect(r.unknown).toBeUndefined();
  expect(r.afterDropW1).toBeUndefined();
  expect(r.otherStillOpens).toBe(true);
  expect(r.rootStillOpens).toBe(true);
});

test('the vault through Atlas\'s own handle-vault: a stored handle comes back after a restart', async () => {
  await app.page.evaluate(async () => { await (window as any).__atlasTestApi.grantRoot({ clear: true }); });
  const token = await app.page.evaluate(async () => {
    const root = await (window as any).__atlasTestApi.grantRoot();
    const child = await root.getDirectoryHandle('kept', { create: true });
    return (window as any).__owShell.vault.keep(child);
  });
  const { dataDir, grant } = app;
  await app.close();
  app = await launchApp({ dataDir, grant });
  const back = await app.page.evaluate(async (t) => {
    const h = await (window as any).__owShell.vault.rebuild(t);
    if (!h) return null;
    const w = await (await h.getFileHandle('x.json', { create: true })).createWritable();
    await w.write('1'); await w.close();
    return h.name;
  }, token);
  expect(back).toBe('kept');
});
