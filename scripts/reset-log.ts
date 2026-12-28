import { closeSync, mkdirSync, openSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';

/** ISO 8601 in the executing machine's local timezone, including milliseconds and UTC offset. */
export function resetTimestamp(date: Date, windows = process.platform === 'win32') {
  const offset = -date.getTimezoneOffset();
  const absolute = Math.abs(offset);
  const hours = String(Math.floor(absolute / 60)).padStart(2, '0');
  const minutes = String(absolute % 60).padStart(2, '0');
  const local = new Date(date.getTime() + offset * 60_000).toISOString().slice(0, -1);
  const sign = offset < 0 ? '-' : '+';
  // Basic ISO 8601 on Windows, where ":" is forbidden in filenames.
  return windows ? local.replace(/[-:]/g, '') + sign + hours + minutes : local + sign + hours + ':' + minutes;
}

export function openResetLog(directory = resolve('.personal_infos/reset-logs'), now = new Date()) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  let fd: number, path: string;
  // Never replace another execution's audit trail, including concurrent runs.
  for (let attempt = 0; ; attempt++) {
    path = resolve(directory, 'reset-' + resetTimestamp(new Date(now.getTime() + attempt)) + '.log');
    try { fd = openSync(path, 'wx', 0o600); break; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || attempt >= 1000) throw error;
    }
  }
  let buffer: string[] = [], bytes = 0;
  const flush = () => {
    if (!buffer.length) return;
    writeFileSync(fd, buffer.join(''), { encoding: 'utf8' });
    buffer = []; bytes = 0;
  };
  const write = (message: string) => {
    const line = message + '\n';
    buffer.push(line); bytes += Buffer.byteLength(line);
    if (bytes >= 64 * 1024 || buffer.length >= 128) flush();
  };
  return { path, displayPath: relative(process.cwd(), path).replace(/^([^\.])/, './$1'),
    write, flush, close: () => { try { flush(); } finally { closeSync(fd); } } };
}
