/**
 * The whole lines of a log the shell appends to (dialogs.log, opened.log). The
 * shell may be writing its last line while a spec reads the file: a line counts
 * only once its line end is written, so a half-written last line is left for
 * the next read (a slow close once handed JSON.parse "Unterminated string").
 */
import { existsSync, readFileSync } from 'node:fs';

export function wholeLines(text: string): string[] {
  const end = text.lastIndexOf('\n');
  return end < 0 ? [] : text.slice(0, end).split('\n').map(l => l.replace(/\r$/, '')).filter(Boolean);
}

export function logLines(file: string): string[] {
  return existsSync(file) ? wholeLines(readFileSync(file, 'utf8')) : [];
}
