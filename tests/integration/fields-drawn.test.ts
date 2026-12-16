/**
 * A standard text field's Markdown, drawn in the element view (the standard:
 * a text field MAY hold CommonMark). The value is content, never a button;
 * the field's label is the door to its editor, by mouse and by keyboard; a
 * press on a drawn link does what the link does; the editor takes the text
 * as written; a plain multi-line value keeps its lines.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { renderSection } from '../../src/middle/element-detail-fields';
import { MockFolderStore } from '../fixtures/mock-folder-store';
import { setActiveStore } from '../../src/core/active-store';
import { getState, patchSlice } from '../../src/core/state';
import { defaultRegistry } from '../../src/core/types';
import type { Element } from '../../src/core/types';
import type { FsFolderStore } from '../../src/store/folder-store-fs';
import { isMarkdownField } from '@onlyworlds/sdk';
import { buildCompiledTree, renderProseFragment } from '../../src/middle/writing-compiled';

afterEach(() => {
  document.body.innerHTML = '';
  patchSlice('active', null);
  patchSlice('registry', defaultRegistry());
  location.hash = '';
});

async function world(fields: Record<string, unknown>, extra: Array<Partial<Element>> = []): Promise<{ el: Element; others: Element[] }> {
  const store = new MockFolderStore();
  await store.open(null as never);
  setActiveStore(store as unknown as FsFolderStore);
  patchSlice('registry', defaultRegistry());
  patchSlice('active', { ...(getState().active ?? {}), worldId: 'w-drawn' } as never);
  const others: Element[] = [];
  for (const x of extra) others.push(await store.createElement(x.type as never, x));
  const el = await store.createElement('character' as never, { name: 'Ann', ...fields } as Partial<Element>);
  patchSlice('data', { elements: await store.listElements() });
  return { el: (await store.getElement(el.id)) as Element, others };
}

const section = (el: Element, name = 'description'): HTMLElement => {
  const s = renderSection({ name: 'S', order: 1, fields: [{ name, widget: 'text-long' }] as never }, el, true)!;
  document.body.appendChild(s);
  return s;
};

describe('which fields draw (the SDK\'s isMarkdownField, read by every reader that draws a field)', () => {
  it('the standard text fields and story, not the one-line ones, not a machine field, not a custom field', () => {
    expect(isMarkdownField('character', 'description')).toBe(true);
    expect(isMarkdownField('character', 'background')).toBe(true);
    for (const f of ['name', 'supertype', 'subtype', 'image_url']) expect(isMarkdownField('character', f)).toBe(false);
    expect(isMarkdownField('narrative', 'story')).toBe(true);
    expect(isMarkdownField('map', 'background_color')).toBe(false);
    expect(isMarkdownField('pin', 'element_type')).toBe(false);
    expect(isMarkdownField('zone', 'shape')).toBe(false);
    expect(isMarkdownField('character', 'x_notes')).toBe(false);
    expect(isMarkdownField('character', 'birth_date')).toBe(false);
    // An own-key read: a name every object answers to is no type and no field (a page's payload is untrusted).
    for (const name of ['__proto__', 'constructor', 'toString']) {
      expect(isMarkdownField(name, 'description')).toBe(false);
      expect(isMarkdownField('character', name)).toBe(false);
    }
  });
});

describe('a drawn field', () => {
  it('draws its Markdown, and its value is content, not a button', async () => {
    const { el } = await world({ description: '## Origins\n\nBorn **north**.\n\n- brave\n- loyal' });
    const v = section(el).querySelector<HTMLElement>('.atlas-field-value')!;
    expect(v.classList.contains('atlas-field-value-drawn')).toBe(true);
    expect(v.querySelector('h4')?.textContent).toBe('Origins');
    expect(v.querySelector('strong')?.textContent).toBe('north');
    expect(v.querySelectorAll('li').length).toBe(2);
    expect(v.getAttribute('role')).toBeNull();
    expect(v.hasAttribute('tabindex')).toBe(false);
    expect(v.hasAttribute('aria-label')).toBe(false);
  });

  // A CHANGED ROW (SDK 4.260.1, pinned in 1.125.93): a paragraph line's leading spaces and tabs are not drawn,
  // as CommonMark reads them; the spaces inside a line stay. Until 1.125.93 the renderer kept them.
  it('a plain multi-line value keeps its lines and the spaces inside them; a line\'s leading spaces are not drawn', async () => {
    const { el } = await world({ description: 'Line one\nLine  two\n  indented' });
    const v = section(el).querySelector<HTMLElement>('.atlas-field-value')!;
    expect(v.querySelector('p')?.textContent).toBe('Line one\nLine  two\nindented');
  });

  it('its label is the door: a button named for the press, Enter opens the editor with the text as written', async () => {
    const text = 'Born **north**.';
    const { el } = await world({ description: text });
    const s = section(el);
    const label = s.querySelector<HTMLElement>('.atlas-field-label')!;
    expect(label.getAttribute('role')).toBe('button');
    expect(label.tabIndex).toBe(0);
    expect(label.getAttribute('aria-label')).toBe('Edit Description');
    label.focus();
    label.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    const editor = document.querySelector<HTMLTextAreaElement>('.atlas-edit-popover textarea');
    expect(editor).not.toBeNull();
    expect(editor!.value).toBe(text);
    document.querySelector<HTMLElement>('.atlas-edit-popover-backdrop')?.remove();
  });

  it('an empty drawn field has the same door', async () => {
    const { el } = await world({});
    const s = section(el);
    expect(s.querySelector('.atlas-field-label')!.getAttribute('role')).toBe('button');
    expect(s.querySelector('.atlas-field-value')!.getAttribute('role')).toBeNull();
  });

  it('a press on a drawn link never opens the editor; a press beside it does', async () => {
    const { el, others } = await world({}, [{ type: 'character' as never, name: 'Kira' }]);
    const kira = others[0];
    const withLinks = { ...el, description: `See [her](ow://character/${kira.id}) and [the site](https://a.test).` } as Element;
    const v = section(withLinks).querySelector<HTMLElement>('.atlas-field-value')!;
    const web = v.querySelector<HTMLAnchorElement>('a[href^="https:"]')!;
    const chip = v.querySelector<HTMLAnchorElement>('a.atlas-element-chip')!;
    expect(chip.textContent).toBe('her');
    expect(chip.getAttribute('href')).toBe(`#/w/w-drawn/element/${kira.id}`);
    web.addEventListener('click', e => e.preventDefault()); // jsdom: no navigation
    web.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    expect(document.querySelector('.atlas-edit-popover')).toBeNull();
    chip.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    expect(document.querySelector('.atlas-edit-popover')).toBeNull();
    expect(getState().ui.selectedElementId).toBe(kira.id);
    v.querySelector('p')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    expect(document.querySelector('.atlas-edit-popover')).not.toBeNull();
    document.querySelector<HTMLElement>('.atlas-edit-popover-backdrop')?.remove();
  });

  it('a modified press on an element link is the browser\'s: the page stays, no editor', async () => {
    const { el, others } = await world({}, [{ type: 'character' as never, name: 'Kira' }]);
    const withLink = { ...el, description: `See [her](ow://character/${others[0].id}).` } as Element;
    const chip = section(withLink).querySelector<HTMLAnchorElement>('a.atlas-element-chip')!;
    const before = getState().ui.selectedElementId;
    const hashBefore = location.hash;
    let prevented: boolean | null = null;
    document.addEventListener('click', e => { prevented = e.defaultPrevented; e.preventDefault(); }, { once: true });
    chip.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, ctrlKey: true }));
    expect(prevented).toBe(false);
    expect(getState().ui.selectedElementId).toBe(before);
    expect(location.hash).toBe(hashBefore);
    expect(document.querySelector('.atlas-edit-popover')).toBeNull();
  });

  it('the inline editor\'s Escape puts the drawn value back as it was, focus on the door', async () => {
    const { el, others } = await world({}, [{ type: 'character' as never, name: 'Kira' }]);
    const reg = getState().registry;
    patchSlice('registry', { ...reg, editor_settings: { ...(reg.editor_settings ?? {}), field_edit_mode: 'inline-multi' } } as never);
    const withMarks = { ...el, description: `Born **north**, friend of [her](ow://character/${others[0].id}).` } as Element;
    const s = section(withMarks);
    const label = s.querySelector<HTMLElement>('.atlas-field-label')!;
    const v = s.querySelector<HTMLElement>('.atlas-field-value')!;
    label.focus();
    label.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await new Promise(r => setTimeout(r, 10));
    const ta = v.querySelector<HTMLTextAreaElement>('.atlas-field-inline-textarea')!;
    expect(ta).not.toBeNull();
    ta.focus();
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(v.querySelector('.atlas-field-inline-textarea')).toBeNull();
    expect(v.querySelector('strong')?.textContent).toBe('north');
    expect(v.querySelector('a.atlas-element-chip')?.textContent).toBe('her');
    expect(document.activeElement).toBe(label);
  });

  it('an element address not in this world draws its label as text', async () => {
    const { el } = await world({ description: 'See [gone](ow://character/0192a000-0000-7000-8000-00000000dead).' });
    const v = section(el).querySelector<HTMLElement>('.atlas-field-value')!;
    expect(v.querySelector('a')).toBeNull();
    expect(v.textContent).toBe('See gone.');
  });

  it('an address that is not ow:// draws its label as text, even one naming an element of this world', async () => {
    const { el, others } = await world({}, [{ type: 'character' as never, name: 'Kira' }]);
    const kira = others[0];
    const description = `[a](#/w/w-drawn/element/${kira.id}) [b](/w/w-drawn/character/${kira.id}) [c](./${kira.id}) [d](javascript:alert(1)) [e](data:text/html,x)`;
    const v = section({ ...el, description } as Element).querySelector<HTMLElement>('.atlas-field-value')!;
    expect(v.querySelector('a')).toBeNull();
    expect(v.textContent).toBe('a b c d e');
    // the same text with the ow:// address draws the chip: the row above refuses the address, not the element
    const ow = section({ ...el, description: `[a](ow://character/${kira.id})` } as Element).querySelector<HTMLElement>('.atlas-field-value')!;
    expect(ow.querySelector('a.atlas-element-chip')?.textContent).toBe('a');
  });

  it('a stranger\'s HTML is text', async () => {
    const { el } = await world({ description: '<img src=x onerror="alert(1)"><script>alert(1)</script>[x](javascript:alert(1))' });
    const v = section(el).querySelector<HTMLElement>('.atlas-field-value')!;
    expect(v.querySelector('img, script, [onerror]')).toBeNull();
    expect(v.querySelector('a')).toBeNull();
    expect(v.textContent).toContain('<img src=x onerror="alert(1)">');
  });

  it('a story draws as every story reader reads it: a scene saved before 1.125.34 the same here and in the compiled view', async () => {
    const { others } = await world({}, [{ type: 'character' as never, name: 'Kira' }]);
    const L = `ow://character/${others[0].id}`;
    const chip = (label: string) => ({ type: 'elementChip', attrs: { id: others[0].id, type: 'character', label } });
    const t = (text: string, marks?: unknown[]) => ({ type: 'text', text, ...(marks ? { marks } : {}) });
    const sidecar = { type: 'doc', content: [{ type: 'paragraph', content: [
      chip('Kira [the elder]'), t(' met '), t('Ki]ra', [{ type: 'link', attrs: { href: `${L}@5` } }]), t(' and '), chip('Kira\\'), t(' left.'),
    ] }] };
    // The story as 1.125.33 and before wrote it: a chip's `]` escaped, its `\` not.
    const OLD = `[Kira [the elder\\]](${L}) met [Ki]ra](${L}@5) and [Kira\\](${L}) left.`;
    const scene = { id: '0193a1c2-7d3e-7f00-8a11-0000000005ce', type: 'narrative', name: 'the meeting', story: OLD, atlas_richtext_json: sidecar } as unknown as Element;
    const elements = [...getState().data.elements, scene];
    patchSlice('data', { elements });
    const s = section(scene, 'story');
    const v = s.querySelector<HTMLElement>('.atlas-field-value')!;
    expect(v.classList.contains('atlas-field-value-drawn')).toBe(true);
    const compiled = renderProseFragment(buildCompiledTree(scene, elements, 'w-drawn').prose, new Map(elements.map(e => [e.id, e])));
    // Read as text, each chip as its id and label (the two views' chips differ in tag: an anchor here, a span there).
    const read = (node: Node): string => {
      if (node instanceof HTMLElement && node.classList.contains('atlas-element-chip')) return `[CHIP ${node.dataset.id}:${node.textContent}]`;
      if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
      return [...node.childNodes].map(read).join('');
    };
    // Each chip whole (the moment link's text is written raw, conv. 198, so it stays its source).
    expect(read(v)).toBe(`[CHIP ${others[0].id}:Kira [the elder]] met [Ki]ra](${L}@5) and [CHIP ${others[0].id}:Kira\\] left.`);
    expect(read(v)).toBe(read(compiled));
    // The editor still opens on the story as stored.
    const label = s.querySelector<HTMLElement>('.atlas-field-label')!;
    label.focus();
    label.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(document.querySelector<HTMLTextAreaElement>('.atlas-edit-popover textarea')?.value).toBe(OLD);
    document.querySelector<HTMLElement>('.atlas-edit-popover-backdrop')?.remove();
  });

  it('a field that does not draw keeps its value as the door', async () => {
    const { el } = await world({ supertype: '**Hero**' });
    const s = section(el, 'supertype');
    const v = s.querySelector<HTMLElement>('.atlas-field-value')!;
    expect(v.getAttribute('role')).toBe('button');
    expect(v.textContent).toBe('**Hero**');
    expect(s.querySelector('.atlas-field-label')!.getAttribute('role')).toBeNull();
  });
});
