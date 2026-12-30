/**
 * Whether two stored texts are one text: line ends and white space at the very end aside, which another program
 * writes its own way and nobody means. No text, null and an empty one are the same.
 */
const plain = (text: unknown): string => (typeof text === 'string' ? text.replace(/\r\n?/g, '\n').trimEnd() : '');

export const sameText = (a: unknown, b: unknown): boolean => a === b || plain(a) === plain(b);
