/**
 * Text that is still being made, on the clipboard. Safari lets a page write there only while it answers a press,
 * and a world read from its folder first is too late: so the write starts at once with a promise of the text.
 * Where that is not to be had, the text is written once it is there. Rejects with what the text's making threw,
 * or with the clipboard's refusal; when the making threw, nothing is written.
 */
export async function copyWhenReady(text: Promise<string>): Promise<void> {
  if (typeof ClipboardItem === 'function' && typeof navigator.clipboard?.write === 'function') {
    const made = text.then(t => new Blob([t], { type: 'text/plain' }));
    made.catch(() => { /* said below, by the text itself */ });
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': made })]);
      return;
    } catch { /* an engine that takes no promise, or a refusal: once more the plain way, which says which */ }
  }
  await navigator.clipboard.writeText(await text);
}
