/**
 * W10: nothing off the computer. The policy in effect for the app's page, read from the built app,
 * allows its own origin and the shell's own channel and nothing else; and with a fresh profile, for
 * five minutes (OW_W10_MS to shorten it for a quick look) with every part pressed, the `chrome`
 * view tries no other address, read from the web view itself.
 */
import { test, expect } from 'playwright/test';
import { panelState, sandbox, openWindow, closeAll, homeFolder, practiceWorld, openGrantInAtlas, sees, H, ready, cleanupAll, WINDOW_ORIGIN, type Win } from './lib';

test.beforeAll(ready);
test.afterEach(cleanupAll);

const RUN_MS = Number(process.env.OW_W10_MS || 300_000);

test('W10: the page\'s policy, and every address the chrome view tries', async () => {
  test.setTimeout(RUN_MS + 240_000);
  const sb = sandbox('w10');
  const grant = homeFolder(sb);
  let w: Win | null = null;
  try {
    w = await openWindow(sb, { grant });
    const cdp = await w.chrome.context().newCDPSession(w.chrome);
    const tried: string[] = [];
    cdp.on('Network.requestWillBeSent', (m: any) => tried.push(m.request.url));
    let docHeaders: Record<string, string> | null = null;
    cdp.on('Network.responseReceived', (m: any) => { if (m.type === 'Document' && m.response.url.startsWith(WINDOW_ORIGIN + '/window/index.html')) docHeaders = m.response.headers; });
    cdp.on('Log.entryAdded', (m: any) => { if (m.entry?.url) tried.push(m.entry.url); });
    await cdp.send('Network.enable');
    await cdp.send('Log.enable');
    // the page loaded again with the watch on, and every address its policy refused seen too
    await w.chrome.addInitScript(() => document.addEventListener('securitypolicyviolation', (e) => ((window as any).__refused ??= []).push(e.blockedURI)));
    await w.chrome.reload();
    await w.chrome.waitForSelector('#svc');
    // the policy in effect, as the built app serves it with the page (read from the response)
    expect(docHeaders, 'the page response read').not.toBeNull();
    const csp = Object.entries(docHeaders!).find(([k]) => k.toLowerCase() === 'content-security-policy')?.[1] as string | undefined;
    const parts = Object.fromEntries((csp ?? '').split(';').map((s) => s.trim()).filter(Boolean).map((s) => { const [k, ...v] = s.split(/\s+/); return [k, v]; }));
    expect(parts['default-src']).toEqual(["'none'"]);
    for (const [k, v] of Object.entries(parts)) {
      for (const src of v as string[]) {
        expect(["'self'", "'none'", 'ipc:', 'http://ipc.localhost'], `${k} ${src}`).toContain(src);
      }
    }
    expect(parts['connect-src']).toEqual(['ipc:', 'http://ipc.localhost']);
    // every part pressed, again and again, for the run's length
    const folder = await openGrantInAtlas(w.atlas, grant);
    await sees(w.chrome, ['Practice'], 90000, '#bar');
    await expect.poll(async () => (await panelState(w!.chrome)).open?.world?.state, { timeout: 90000 }).toBe('ready');
    const b = new H.Bridge(sb, { env: { ...sb.env, OW_SERVICE_ASK: 'allow' } });
    await b.init('claude-code', '1');
    const end = Date.now() + RUN_MS;
    let round = 0;
    while (Date.now() < end) {
      round++;
      void b.tool('list_elements', { type: 'character' });
      await w.chrome.evaluate(async () => {
        const all = [...document.querySelectorAll<HTMLElement>('button')].filter((x) => !/stopyes|start|ccyes|ccremove|disconnect/.test(x.getAttribute('data-a') ?? ''));
        for (const x of all) { x.click(); await new Promise((r) => setTimeout(r, 30)); }
      });
      await w.chrome.waitForTimeout(500);
    }
    tried.push(...(await w.chrome.evaluate(() => (window as any).__refused ?? [])));
    const others = [...new Set(tried)].filter((u) => !u.startsWith(WINDOW_ORIGIN + '/') && !u.startsWith('http://ipc.localhost/') && !u.startsWith('ipc:') && !u.startsWith('data:'));
    expect(others, `addresses tried in ${round} rounds`).toEqual([]);
    await b.close().catch(() => {});
  } finally {
    await closeAll(w, sb);
  }
});
