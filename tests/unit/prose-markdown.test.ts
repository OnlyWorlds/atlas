/**
 * A text field's Markdown, drawn by the standard's set (the SDK's `markdownToHtml`, which the
 * element view draws through): what Atlas needs from it. Each mark drawn, every character but
 * the marks kept, only allowed tags and attributes for any input, no image ever, only an ow://
 * address handed to the caller, and a stranger's long or hostile text costing its length.
 */
import { describe, expect, it } from 'vitest';
import { markdownToHtml, type OwMarkdownDrawOptions } from '@onlyworlds/sdk';

const chip: OwMarkdownDrawOptions['owLink'] = (address, label) =>
  address === 'ow://character/0192a000-0000-7000-8000-000000000001'
    ? `<a class="atlas-element-chip" href="#/w/w1/element/0192a000-0000-7000-8000-000000000001" data-id="0192a000-0000-7000-8000-000000000001" data-type="character">${label}</a>`
    : null;
const draw = (t: string, breaks = true) => markdownToHtml(t, { breaks, owLink: chip });

const ALLOWED_TAGS = new Set(['P', 'BR', 'H3', 'H4', 'H5', 'H6', 'STRONG', 'EM', 'DEL', 'CODE', 'PRE', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'HR', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD', 'DIV', 'A', 'SPAN']);
const ALLOWED_ATTRS = new Set(['href', 'target', 'rel', 'class', 'start', 'data-id', 'data-type']);

/** Every element and attribute of the output inside the allowlist; an href only http(s) or the app's own hash. */
function offAllowlist(html: string): string[] {
  const doc = new DOMParser().parseFromString(`<div id="r">${html}</div>`, 'text/html');
  const bad: string[] = [];
  for (const el of Array.from(doc.getElementById('r')!.querySelectorAll('*'))) {
    if (!ALLOWED_TAGS.has(el.tagName)) bad.push(el.tagName);
    for (const a of Array.from(el.attributes)) {
      if (!ALLOWED_ATTRS.has(a.name)) bad.push(`${el.tagName}@${a.name}`);
      if (a.name === 'href' && !/^(https?:\/\/|#\/)/i.test(a.value)) bad.push(`href=${a.value}`);
    }
  }
  return bad;
}

/** The text a person reads (marks gone), whitespace folded. */
function readText(html: string): string {
  const doc = new DOMParser().parseFromString(`<div id="r">${html}</div>`, 'text/html');
  return (doc.getElementById('r')!.textContent ?? '').replace(/\s+/g, ' ').trim();
}

describe('blocks', () => {
  it('a web link with no words shows its address, never an empty link (SDK 4.264.0)', () => {
    const html = draw('a [](https://e.com/x) b [ ](https://e.com/y) c [site](https://e.com/z)');
    const links = [...new DOMParser().parseFromString(html, 'text/html').querySelectorAll('a')].map((a) => `${a.textContent}|${a.getAttribute('href')}`);
    expect(links).toEqual(['https://e.com/x|https://e.com/x', 'https://e.com/y|https://e.com/y', 'site|https://e.com/z']);
  });

  it('images nested thousands deep are drawn, never a throw (SDK 4.269.0)', () => {
    const deep = 12000;
    const html = draw(`${'!['.repeat(deep)}far down${'](https://e.com/n)'.repeat(deep)}`);
    expect(readText(html)).toBe('far down');
  });

  it('a heading draws two levels down, a # with no space is text', () => {
    expect(draw('# Title')).toBe('<h3>Title</h3>');
    expect(draw('#### Deep ####')).toBe('<h6>Deep</h6>');
    expect(draw('###### Six')).toBe('<h6>Six</h6>');
    expect(draw('#tag here')).toBe('<p>#tag here</p>');
    expect(draw('C# is a language')).toBe('<p>C# is a language</p>');
  });
  it('a rule, a quote, a fence', () => {
    expect(draw('a\n\n---\n\nb')).toBe('<p>a</p><hr><p>b</p>');
    expect(draw('* * *')).toBe('<hr>');
    expect(draw('> one\n> two')).toBe('<blockquote><p>one\ntwo</p></blockquote>');
    expect(draw('```js\nconst a = 1 < 2;\n```')).toBe('<pre><code>const a = 1 &lt; 2;</code></pre>');
    expect(draw('~~~\n**not bold**\n~~~')).toBe('<pre><code>**not bold**</code></pre>');
    expect(draw('```\nunclosed')).toBe('<pre><code>unclosed</code></pre>');
  });
  it('lists keep every line (S1), interrupt a paragraph (S2), keep a start (S3)', () => {
    expect(draw('- a\n- b')).toBe('<ul><li>a</li><li>b</li></ul>');
    expect(draw('- a\ncontinued\nMore text')).toBe('<ul><li>a\ncontinued\nMore text</li></ul>');
    expect(draw('- a\n  - sub\n- b')).toBe('<ul><li>a<ul><li>sub</li></ul></li><li>b</li></ul>');
    expect(draw('1. one\n   still one\n2. two')).toBe('<ol><li>one\nstill one</li><li>two</li></ol>');
    expect(draw('- a\n- b\n\nAfter the list')).toBe('<ul><li>a</li><li>b</li></ul><p>After the list</p>');
    expect(draw('Traits:\n- brave\n- loyal')).toBe('<p>Traits:</p><ul><li>brave</li><li>loyal</li></ul>');
    expect(draw('1990. The war began.')).toBe('<ol start="1990"><li>The war began.</li></ol>');
    expect(draw('In the year\n1990. The war began.')).toBe('<p>In the year\n1990. The war began.</p>');
    expect(draw('3) third')).toBe('<ol start="3"><li>third</li></ol>');
    expect(draw('Price: 5\n-\nWeight: 2')).toBe('<p>Price: 5\n-\nWeight: 2</p>');
    expect(draw('Steps\n1.\nmore')).toBe('<p>Steps\n1.\nmore</p>');
  });
  it('a table: header, rows cut or padded, escaped and code pipes kept (N4)', () => {
    const t = draw('| A | B |\n|---|:-:|\n| 1 | 2 | 3 |\n| x \\| y | `a|b` |\n| only |');
    expect(t).toBe('<div class="atlas-md-table"><table><thead><tr><th>A</th><th>B</th></tr></thead><tbody>'
      + '<tr><td>1</td><td>2 | 3</td></tr><tr><td>x | y</td><td><code>a|b</code></td></tr><tr><td>only</td><td></td></tr></tbody></table></div>');
    expect(draw('Stats\nA | B\n--|--\n1 | 2')).toBe('<p>Stats</p><div class="atlas-md-table"><table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table></div>');
    expect(draw('a | b\nnot a delimiter')).toBe('<p>a | b\nnot a delimiter</p>');
  });
  // A CHANGED ROW (SDK 4.260.1, pinned in 1.125.93): a paragraph line's leading spaces and tabs are not drawn,
  // as CommonMark reads them (four spaces open no code block here either); the spaces inside a line stay.
  it('a plain multi-line text keeps its lines and the spaces inside them with breaks on, folds them with breaks off; a line\'s leading spaces are not drawn', () => {
    expect(draw('Line one\nLine  two\n  indented')).toBe('<p>Line one\nLine  two\nindented</p>');
    expect(markdownToHtml('Line one\nLine two', { breaks: false })).toBe('<p>Line one Line two</p>');
    expect(draw('One.\n\n\n\nTwo.')).toBe('<p>One.</p><p>Two.</p>');
    expect(draw('    four spaces stay text')).toBe('<p>four spaces stay text</p>');
  });
  it('a hard break is a <br> either way (S5)', () => {
    expect(markdownToHtml('a  \nb', { breaks: false })).toBe('<p>a<br>b</p>');
    expect(markdownToHtml('a\\\nb', { breaks: false })).toBe('<p>a<br>b</p>');
  });
  it('an empty or blank text draws nothing', () => {
    expect(draw('')).toBe('');
    expect(draw('  \n \n')).toBe('');
  });
});

describe('inline', () => {
  it('strong, emphasis, strike, nested (N2)', () => {
    expect(draw('**b** *i* __b__ _i_ ~~s~~')).toBe('<p><strong>b</strong> <em>i</em> <strong>b</strong> <em>i</em> <del>s</del></p>');
    expect(draw('**a *b* c**')).toBe('<p><strong>a <em>b</em> c</strong></p>');
    expect(draw('*a **b** c*')).toBe('<p><em>a <strong>b</strong> c</em></p>');
  });
  it('an underscore inside a word stays text', () => {
    expect(draw('snake_case_name and my_var')).toBe('<p>snake_case_name and my_var</p>');
  });
  it('backslash escapes read as the character (S4), not inside code', () => {
    expect(draw('snake\\_case and 2 \\* 3 and \\`tick\\`')).toBe('<p>snake_case and 2 * 3 and `tick`</p>');
    expect(draw('`a\\*b`')).toBe('<p><code>a\\*b</code></p>');
    expect(draw('\\# not a heading')).toBe('<p># not a heading</p>');
    expect(draw('a \\ b')).toBe('<p>a \\ b</p>');
  });
  it('code binds before links (N3), and a code span keeps its text', () => {
    expect(draw('`[x](https://a.test)`')).toBe('<p><code>[x](https://a.test)</code></p>');
    expect(draw('`` a ` b ``')).toBe('<p><code>a ` b</code></p>');
    expect(draw('`unclosed')).toBe('<p>`unclosed</p>');
  });
  it('links: http(s) drawn, ow:// by the caller, mailto as text with its address, others as their label', () => {
    expect(draw('[site](https://a.test/?a=1&b=2)')).toBe('<p><a href="https://a.test/?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">site</a></p>');
    expect(draw('[Kira](ow://character/0192a000-0000-7000-8000-000000000001)')).toContain('class="atlas-element-chip"');
    expect(draw('[Gone](ow://character/0192a000-0000-7000-8000-00000000dead)')).toBe('<p>Gone</p>');
    expect(draw('[mail me](mailto:a@b.test)')).toBe('<p>mail me (a@b.test)</p>');
    expect(draw('[a@b.test](mailto:a@b.test)')).toBe('<p>a@b.test</p>');
    expect(draw('[a\\*b](https://a.test)')).toContain('>a*b</a>');
    expect(draw('[x](javascript:alert(1))')).toBe('<p>x</p>');
    expect(draw('[x](#anchor)')).toBe('<p>x</p>');
    expect(draw('[*not em*](https://a.test)')).toContain('>*not em*</a>');
  });
  it('only an ow:// address reaches the caller: any other is its label, whatever the caller would draw', () => {
    const asked: string[] = [];
    const anything: OwMarkdownDrawOptions['owLink'] = (address, label) => { asked.push(address); return `<a href="${address}">${label}</a>`; };
    const text = '[a](javascript:alert(1)) [b](data:text/html,x) [c](#/w/w1/element/x) [d](/w/x) [e](./x) [f](ftp://a.test) [g](OW://character/x)';
    expect(markdownToHtml(text, { breaks: true, owLink: anything })).toBe('<p>a b c d e f <a href="OW://character/x">g</a></p>');
    expect(asked).toEqual(['OW://character/x']);
  });
  it('an image is its alt text with its link, never <img> (nothing fetched)', () => {
    expect(draw('![a map](https://img.test/m.png)')).toBe('<p><a href="https://img.test/m.png" target="_blank" rel="noopener noreferrer">a map</a></p>');
    expect(draw('![local](pics/m.png)')).toBe('<p>local</p>');
    expect(draw('\\![not image](https://a.test)')).toBe('<p>!<a href="https://a.test" target="_blank" rel="noopener noreferrer">not image</a></p>');
    expect(draw('![x](https://a.test) <img src=https://b.test/t.png>')).not.toContain('<img');
  });
  it('raw HTML is text', () => {
    expect(draw('<b>hi</b> <script>alert(1)</script>')).toBe('<p>&lt;b&gt;hi&lt;/b&gt; &lt;script&gt;alert(1)&lt;/script&gt;</p>');
    expect(draw('<img src=x onerror=alert(1)>')).toBe('<p>&lt;img src=x onerror=alert(1)&gt;</p>');
  });
  it('the marker characters an author writes are text, never a held piece', () => {
    const html = draw('\uE0000\uE001 [x](https://a.test) \uE0000\uE001');
    expect(html).toContain('&#xe000;0&#xe001;');
    expect(offAllowlist(html)).toEqual([]);
  });
});

describe('every character but the marks reaches the reader', () => {
  it.each([
    'Born in the north.\nRaised by wolves.',
    '- a\ncontinued\nMore text',
    '1. one\n   still one\n2. two',
    '- a\n- b\nAfter the list',
    '> q1\n>\n> q2',
    '| A | B |\n|---|---|\n| 1 | 2 |',
  ])('%j', text => {
    const words = text.replace(/[-*>|#`]/g, ' ').replace(/\d+\./g, ' ').replace(/\s+/g, ' ').trim();
    const read = readText(draw(text));
    for (const w of words.split(' ')) expect(read).toContain(w);
  });
});

describe('the allowlist holds for any input', () => {
  it('fixtures', () => {
    const fixtures = [
      '# H\n\n**b** *i* ~~s~~ `c`\n\n- l\n1. o\n\n> q\n\n---\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```\ncode\n```',
      '[a](https://a.test "t") ![i](https://i.test) [k](ow://character/0192a000-0000-7000-8000-000000000001)',
      '<a href="javascript:x">x</a> <iframe src=x> " \' & <',
      '[x](https://a.test" onmouseover="alert(1)) [y](<https://a.test" onclick=1>)',
    ];
    for (const f of fixtures) expect(offAllowlist(draw(f)), f).toEqual([]);
  });
  it('a fuzz corpus of 10,000 texts', () => {
    const alphabet = ['*', '_', '~', '`', '[', ']', '(', ')', '!', '<', '>', '"', "'", '&', '|', '#', '-', '\\', '\n', ' ', '\uE000', '\uE001', '0', 'a', 'b', 'https://x.test', 'ow://character/0192a000-0000-7000-8000-000000000001', 'javascript:', 'mailto:', '<img src=x onerror=1>', '<script>'];
    let seed = 7;
    const rand = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    for (let k = 0; k < 10_000; k++) {
      let t = '';
      const len = 1 + rand(40);
      for (let j = 0; j < len; j++) t += alphabet[rand(alphabet.length)];
      const html = draw(t);
      const bad = offAllowlist(html);
      if (bad.length) throw new Error(`${JSON.stringify(t)} → ${html} → ${bad.join(', ')}`);
      expect(html).not.toMatch(/[\uE000\uE001]/);
    }
  });
});

// A busy machine draws these in 1.7 s, a quadratic reader in minutes: the limit tells those two apart, no more.
describe('cost: a long or hostile text costs its length', () => {
  const timed = (t: string) => { const t0 = performance.now(); draw(t); return performance.now() - t0; };
  it('a 1 MB text and a 200,000-line one', () => {
    const para = 'Born in **the north**, raised by [Kira](ow://character/0192a000-0000-7000-8000-000000000001). ';
    expect(timed(para.repeat(Math.ceil(1_000_000 / para.length)))).toBeLessThan(6000);
    expect(timed('- an item\n'.repeat(200_000))).toBeLessThan(6000);
  });
  it('backtick runs of every length 1 to k with no closer (code-span pairing)', () => {
    let t = '';
    for (let k = 1; t.length < 1_000_000; k++) t += `${'`'.repeat(k)}x`;
    expect(timed(t)).toBeLessThan(4000);
  });
  it.each(['*', '_', '~', '`', '[', '|', '#', '>', '-', '\\', ' ', '\r', '!', '](', '**a', '_a', '`a', '[a](', '# ', ' \n'])('100,000 of %j', unit => {
    const t = unit.repeat(Math.ceil(100_000 / unit.length));
    expect(timed(t)).toBeLessThan(4000);
    expect(timed(`x${t}y\nz`)).toBeLessThan(4000);
  });
});
