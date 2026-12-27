/**
 * The two scripts of the desktop shell a battle's record passes through, run as they stand with a shell that is made
 * up: `desktop/bridge/tool.js` in Tangle's view (`owHost.record`), and `desktop/bridge/adapter.js` in Atlas's, which
 * hands it on to Atlas's own door and says by its number how it stands.
 */
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';

type Invoke = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;

describe('window.owHost.record', () => {
  const SCRIPT = readFileSync('desktop/bridge/tool.js', 'utf8').replace('__OW_TOOL_ORIGIN__', location.origin);
  const host = (invoke: Invoke, records = true) => {
    const page: any = { __TAURI_INTERNALS__: { invoke }, addEventListener() {} };
    page.top = page;
    new Function('window', 'document', SCRIPT.replace('__OW_TOOL_RECORDS__', records ? 'yes' : 'no'))(page, { addEventListener() {} });
    return page.owHost;
  };

  it('is there for the tool that has it, and in no other is there such a name', () => {
    expect(Object.keys(host(async () => null))).toEqual(['world', 'onLook', 'onTab', 'record']);
    expect(Object.keys(host(async () => null, false))).toEqual(['world', 'onLook', 'onTab']);
    expect('record' in host(async () => null, false)).toBe(false);
  });

  it('sends the world and the record as one text, and gives the state it was answered', async () => {
    const sent: unknown[] = [];
    const h = host(async (cmd, args) => { sent.push([cmd, args]); return { state: 'written' }; });
    expect(await h.record('w-1', { object: { id: 'a' } })).toEqual({ state: 'written' });
    expect(sent).toEqual([['tool_record', { world: 'w-1', record: '{"object":{"id":"a"}}' }]]);
  });

  it('is never rejected: what is no record is refused unsent, and a command that fails is `failed`', async () => {
    const sent: unknown[] = [];
    const h = host(async (cmd) => { sent.push(cmd); throw 'not allowed'; });
    const circle: any = {};
    circle.self = circle;
    for (const [w, r] of [['w-1', circle], ['w-1', { n: 1n }], ['w-1', undefined], ['w-1', () => 1], [undefined, {}], [7, {}]]) expect(await h.record(w, r)).toEqual({ state: 'refused' });
    expect(sent).toEqual([]);
    expect(await h.record('w-1', {})).toEqual({ state: 'failed' });
  });
});

describe('the adapter hands a record on', () => {
  let shell: any;
  beforeAll(() => {
    (window as any).__TAURI_INTERNALS__ = { invoke: async () => null };
    new Function(readFileSync('desktop/bridge/adapter.js', 'utf8').replace('__OW_APP_ORIGIN__', location.origin))();
    shell = (window as any).__owShell;
  });
  const turn = () => new Promise(r => setTimeout(r));

  it('fails while Atlas has set no door, and knows no number it was not sent', () => {
    expect(shell.__recorded(1)).toBe('unknown');
    shell.__record(1, 'entry', '{}');
    expect(shell.__recorded(1)).toBe('failed');
  });

  it('once, however often it is sent; waiting until Atlas has answered, and the answer stays', async () => {
    const asked: unknown[] = [];
    let answer!: (s: string) => void;
    shell.setRecord((world: string, text: string) => { asked.push([world, text]); return new Promise<string>(r => { answer = r; }); });
    shell.__record(2, 'entry', '{"a":1}');
    shell.__record(2, 'entry', '{"a":1}');
    await turn();
    expect(asked).toEqual([['entry', '{"a":1}']]);
    expect([shell.__recorded(2), shell.__recorded(1)]).toEqual(['waiting', 'unknown']);
    answer('written');
    await turn();
    expect([shell.__recorded(2), shell.__recorded(2)]).toEqual(['written', 'written']);
  });

  it('a door that throws is `failed`', async () => {
    shell.setRecord(() => { throw new Error('x'); });
    shell.__record(3, 'entry', '{}');
    await turn();
    expect(shell.__recorded(3)).toBe('failed');
  });
});
