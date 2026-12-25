/**
 * The desktop shell's script in a tool's view (`desktop/bridge/tool.js`), run as it stands with a shell that is
 * made up: when an answer lacks something, it looks again by itself, a bounded number of times, and only while the
 * tool is on.
 */
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const SCRIPT = readFileSync('desktop/bridge/tool.js', 'utf8').replace('__OW_TOOL_ORIGIN__', location.origin);

/** A folder as the shell would answer it. */
interface Folder { state: 'open' | 'unreadable'; stamp: string; held: string[]; unlisted: string[] }

/** `tool_world`'s bytes: the header's length, the header, no file's bytes (each file here is empty text). */
function packed(f: Folder): ArrayBuffer {
  const files = ['world.json', 'elements/pin/a.json'].map((path) => ({ path, offset: 0, len: 0, ...(f.held.includes(path) ? { unreadable: true } : {}) }));
  const head = new TextEncoder().encode(JSON.stringify(f.state === 'open' ? { state: 'open', world: 'w', name: 'Salt', stamp: f.stamp, files, ...(f.unlisted.length ? { unlisted: f.unlisted } : {}) } : { state: f.state }));
  const buf = new ArrayBuffer(4 + head.length);
  new DataView(buf).setUint32(0, head.length, true);
  new Uint8Array(buf, 4).set(head);
  return buf;
}

interface Asked { world: number; stamp: number }

/** The script in a window of its own with a tool that reads whenever it is called back, as Little Lens and the mapper do. */
async function tool(folder: Folder) {
  const asked: Asked = { world: 0, stamp: 0 };
  const invoke = async (cmd: string) => {
    if (cmd === 'tool_world') { asked.world++; return packed(folder); }
    if (cmd === 'tool_stamp') { asked.stamp++; return folder.state === 'open' ? { state: 'open', world: 'w', stamp: folder.stamp } : { state: folder.state }; }
    throw new Error(cmd);
  };
  const page: any = { __TAURI_INTERNALS__: { invoke }, addEventListener() {} };
  page.top = page;
  // as in WebView2: a hidden view's page is told nothing of it
  const doc = { addEventListener() {}, visibilityState: 'visible' };
  new Function('window', 'document', SCRIPT)(page, doc);
  let last: any = null;
  const read = async () => { last = await page.owHost.world(); };
  page.owHost.onLook(() => void read());
  void read();
  await vi.advanceTimersByTimeAsync(0);
  return { asked, last: () => last, off: () => page.__owToolOff(), look: async () => { page.__owToolLook(); await vi.advanceTimersByTimeAsync(0); } };
}
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const folder = (over: Partial<Folder> = {}): Folder => ({ state: 'open', stamp: 's1', held: [], unlisted: [], ...over });

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('a tool in a tab looks again by itself', () => {
  it('a whole answer is not looked at again', async () => {
    const t = await tool(folder());
    await pass(600_000);
    expect(t.asked).toEqual({ world: 1, stamp: 0 });
  });

  it('a file let go within two seconds comes in, and nothing is asked after it', async () => {
    const f = folder({ held: ['elements/pin/a.json'] });
    const t = await tool(f);
    expect(t.last().files[1].bytes).toBeNull();
    await pass(1_500);
    f.held = [];
    await pass(600);
    expect(t.last().files[1].bytes).not.toBeNull();
    expect(t.asked.world).toBe(2);
    await pass(600_000);
    expect(t.asked).toEqual({ world: 2, stamp: 1 });
  });

  it('a folder that can be listed again comes in, and so does a world.json that was held', async () => {
    const f = folder({ unlisted: ['elements/pin'] });
    const t = await tool(f);
    Object.assign(f, { unlisted: [], stamp: 's2' });
    await pass(2_100);
    expect(t.last().unlisted).toBeUndefined();
    const g = folder({ state: 'unreadable' });
    const u = await tool(g);
    expect(u.last().state).toBe('unreadable');
    g.state = 'open';
    await pass(2_100);
    expect(u.last().state).toBe('open');
  });

  it('a file that is never let go is asked for three times more, and then left', async () => {
    const t = await tool(folder({ held: ['elements/pin/a.json'] }));
    await pass(3_600_000);
    expect(t.asked.world).toBe(4);
    await t.look();
    expect(t.asked.world, 'settled: the same folder is not read again').toBe(4);
  });

  it('many looks at the same short answer begin no further ones', async () => {
    const t = await tool(folder({ held: ['elements/pin/a.json'] }));
    for (let i = 0; i < 20; i++) { await t.look(); await pass(50); }
    const { stamp } = t.asked;
    await pass(3_600_000);
    expect(t.asked.stamp - stamp).toBe(3);
  });

  it('another change begins them anew, one row of them at a time', async () => {
    const f = folder({ held: ['elements/pin/a.json'] });
    const t = await tool(f);
    for (let i = 0; i < 10; i++) { f.stamp = `t${i}`; await t.look(); await pass(100); }
    const { world } = t.asked;
    await pass(3_600_000);
    expect(t.asked.world - world).toBe(3);
  });

  it('one that is not on asks for nothing, and begins again when its tab is pressed', async () => {
    const f = folder({ held: ['elements/pin/a.json'] });
    const t = await tool(f);
    t.off();
    await pass(3_600_000);
    expect(t.asked).toEqual({ world: 1, stamp: 0 });
    await t.look();
    expect(t.asked.world).toBe(2);
    f.held = [];
    await pass(2_100);
    expect(t.last().files[1].bytes).not.toBeNull();
  });

  it('its tab left while an answer is on its way: that answer begins nothing', async () => {
    const f = folder({ held: ['elements/pin/a.json'] });
    const t = await tool(f);
    f.stamp = 's2';
    const looked = t.look();
    t.off();
    await looked;
    const { world, stamp } = t.asked;
    await pass(3_600_000);
    expect(t.asked).toEqual({ world, stamp });
  });
});
