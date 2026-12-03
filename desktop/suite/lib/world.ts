/** Atlas's own doors, pressed in the shell's window as its e2e specs press them in a tab. */
import { expect, type Page } from 'playwright/test';

/** A clean Atlas: no registry, no vault, no browser storage. */
export async function freshAtlas(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.evaluate(async () => { await (window as any).__atlasTestApi.resetAll(); });
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.waitForSelector('.atlas-shell');
}

/**
 * Home folder = the test grant (the shell's folder picker answers it), then a
 * new world made in it through the same presses as tests/e2e/same-bytes.spec.ts.
 */
export async function makeFolderWorld(page: Page, name: string): Promise<{ worldId: string; folder: string }> {
  await page.evaluate(() => (window as any).__atlasTestApi.setupHomeFolder());
  await page.waitForSelector('[data-action="create-local"]');
  await page.click('[data-action="create-local"]');
  await page.fill('input[name="world-name"]', name);
  await page.click('[data-modal="create-world"] [data-action="pick"]');
  await expect(page.locator('[data-role="elements-search"]')).toBeVisible({ timeout: 20000 });
  return page.evaluate(() => {
    const st = (window as any).__atlasTestApi.getState();
    const w = st.registry.worlds.find((x: any) => x.id === st.active.worldId);
    return { worldId: st.active.worldId as string, folder: (w?.folder?.folder_name ?? '') as string };
  });
}

export async function createElement(page: Page, type: string, data: Record<string, unknown>): Promise<string> {
  return page.evaluate(async ({ type, data }) => {
    const api = (window as any).__atlasTestApi;
    const store = api.getActiveStore();
    if (!store) throw new Error('no active store');
    const created = await store.createElement(type, data);
    api.patchData(await store.listElements());
    return created.id as string;
  }, { type, data });
}

export interface Where { hash: string; worldId: string | null; writable: boolean; modal: boolean }

/** Where the app stands: the address, the open world, whether its store takes a write, and whether a dialog shows. */
export async function whereIsIt(page: Page): Promise<Where> {
  return page.evaluate(async () => {
    const api = (window as any).__atlasTestApi;
    const st = api.getState();
    const store = api.getActiveStore();
    let writable = false;
    if (store && st.active) {
      try {
        const el = await store.createElement('character', { name: 'probe ' + Date.now() });
        await store.deleteElement(el.id);
        writable = true;
      } catch { writable = false; }
    }
    const modal = Boolean(document.querySelector('.atlas-modal-backdrop, [data-modal]:not([hidden])'));
    return { hash: location.hash, worldId: st.active?.worldId ?? null, writable, modal };
  });
}

/** Wait until the world the registry last had open is active again (Atlas reopens it itself). */
export async function waitWorld(page: Page, worldId: string, ms = 20000): Promise<void> {
  await page.waitForFunction((id) => (window as any).__atlasTestApi?.getState().active?.worldId === id && Boolean((window as any).__atlasTestApi.getActiveStore()), worldId, { timeout: ms });
}

export async function gotoWriting(page: Page, narrativeId: string): Promise<void> {
  await page.evaluate((nid) => {
    const m = window.location.hash.match(/#\/w\/([^/]+)/);
    if (!m) throw new Error('no active world in URL');
    window.location.hash = `#/w/${m[1]}/writing/${nid}`;
  }, narrativeId);
  await expect(page.locator('.atlas-writing-workspace-prose .ProseMirror')).toBeVisible();
  await page.locator('.atlas-writing-workspace-prose .ProseMirror').click();
}
