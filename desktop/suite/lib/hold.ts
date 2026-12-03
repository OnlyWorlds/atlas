/** A file held open by another process, as OneDrive, an editor or antivirus holds one. */
import { spawn } from 'node:child_process';

export type Share = 'None' | 'Read' | 'ReadWrite';

/** Holds `path` open from a separate PowerShell process until the returned release is called. */
export async function holdFile(path: string, access: 'Read' | 'ReadWrite' = 'ReadWrite', share: Share = 'None'): Promise<() => Promise<void>> {
  const quoted = path.replace(/'/g, "''");
  const ps = spawn('powershell', ['-NoProfile', '-Command',
    `$f=[IO.File]::Open('${quoted}','Open','${access}','${share}'); 'held'; [Console]::In.ReadLine() | Out-Null; $f.Close()`]);
  await new Promise<void>((res, rej) => {
    let err = '';
    ps.stdout.on('data', d => { if (String(d).includes('held')) res(); });
    ps.stderr.on('data', d => { err += String(d); });
    ps.on('exit', c => rej(new Error(`holder exited ${c}: ${err}`)));
  });
  return () => new Promise<void>(res => { ps.on('exit', () => res()); ps.stdin.end('\n'); });
}
