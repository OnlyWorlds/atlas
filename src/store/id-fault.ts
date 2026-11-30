/**
 * THE ONE PREDICATE for an element id that cannot name anything on disk (folder spec §3.2,
 * conv. 201): why it cannot, or null. Asked by the pin, the creates and the media in
 * `FsFolderStore`, and by `MockFolderStore`'s creates. Its own module, importing only the
 * SDK, so the in-memory store can share it without importing the disk store (tests mock
 * that one).
 */
import { elementIdFault } from '@onlyworlds/sdk/folder';

/**
 * The SDK's `elementIdFault`, and a lone surrogate, which that SDK accepts but the browser
 * converts to U+FFFD on its way to the disk, so two ids Atlas tells apart could land on one
 * file or folder.
 */
export function idFault(id: string): string | null {
  return elementIdFault(id) ?? (hasLoneSurrogate(id) ? 'it holds half of a character' : null);
}

/** Not well formed (`!id.isWellFormed()`): a lone surrogate, which a JSON body can carry (`"\ud800"`). */
export function hasLoneSurrogate(id: string): boolean {
  return /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(id);
}
