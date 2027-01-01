/**
 * What a press on a name in the text does, the same in the writing room, a knowledge entry and a page's text (1.172.0).
 *
 *   Under a finger or a pen a press on a name, dotted or linked, shows its card (`writing-workspace-chip-preview.ts`):
 *   who that is, Open, and on a dotted one Link the name here. Nothing is linked by the press alone.
 *   Under a mouse a click links a dotted name and shows a linked one in the Web on the right, as it always did; where
 *   the Web is not in sight the card answers for it, since nothing else would.
 *   A text that can't be written (a view-only world) links nothing, by either hand.
 *   Under the guided tour both hands do what its steps say: a press links.
 */
import type { EditorView } from '@tiptap/pm/view';
import { firstSentence, type NamedBlock } from '../core/first-sentence';
import { isPicture } from '../core/kept-as-typed';
import { webInSight } from '../layout/narrow-layout';
import { isTourFlagActive } from '../tour/tour-flag';
import { AUTOLINK_PLUGIN_KEY } from './writing-workspace-autolink';
import type { ChipPreviewController } from './writing-workspace-chip-preview';
import type { WorkspaceEditorOptions } from './writing-workspace-editor';

/** The sentence `id` first stands in, in the open text, unless the name at `pressed` stands in it too. */
export function sentenceOf(view: EditorView, id: string, pressed: number): string | null {
  const index = AUTOLINK_PLUGIN_KEY.getState(view.state)?.index;
  const me = id.toLowerCase();
  const blocks: NamedBlock[] = [];
  view.state.doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    if (node.type.spec.code) return false;
    let text = '';
    let pressedAt: number | undefined;
    const chips: Array<{ start: number; end: number; mine: boolean }> = [];
    node.forEach((child, offset) => {
      const at = pos + 1 + offset;
      if (pressed >= at && pressed < at + child.nodeSize) pressedAt = text.length + (child.isText ? pressed - at : 0);
      if (child.isText) text += child.text ?? '';
      else if (child.type.name === 'elementChip' && !isPicture(child.attrs)) {
        const label = String(child.attrs.label ?? '');
        chips.push({ start: text.length, end: text.length + label.length, mine: String(child.attrs.id ?? '').toLowerCase() === me });
        text += label;
      } else text += child.type.name === 'hardBreak' ? '\n' : ' ';
    });
    const written = (index?.find(text) ?? []).filter(f => f.candidate.id.toLowerCase() === me && !chips.some(c => f.start < c.end && f.end > c.start));
    blocks.push({ text, pressedAt, names: [...chips.filter(c => c.mine), ...written] });
    return false;
  });
  return firstSentence(blocks);
}

export function namePresses(preview: ChipPreviewController): Pick<WorkspaceEditorOptions, 'onChipHover' | 'onChipUnhover' | 'onChipClick' | 'onHintPress'> {
  return {
    onChipHover: (chip, id, type, sentence) => preview.scheduleHoverShow(chip, id, type, sentence),
    onChipUnhover: () => preview.scheduleHoverHide(),
    onChipClick: (chip, id, type, press) => {
      if (!isTourFlagActive() && (press.finger || !webInSight())) {
        preview.showSticky(chip, id, type, { finger: press.finger, sentence: press.sentence });
        return;
      }
      // The right pane is where somebody is looked at in detail; the card that hovers is for a quick look.
      preview.hideNow();
      document.dispatchEvent(new CustomEvent('atlas:context-select-element', { detail: { id } }));
    },
    onHintPress: (name, hint, press) => {
      if (isTourFlagActive() || (!press.finger && press.link)) return false;
      // While the text is read its dotted names have no line under them: a finger on one rests there.
      if (press.finger && name.closest('.is-reading-mode')) return true;
      preview.showSticky(name, hint.id, hint.type, { finger: press.finger, sentence: press.sentence, link: press.link });
      return true;
    },
  };
}
