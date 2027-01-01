import { spawnSync } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Large synchronous stdin writes can stall on macOS around a pipe boundary.
// Pass the same bytes on fd 0 through an unlinked, private temporary file.
// No path or source goes into command-line arguments.
export function runWorker(command, args, options) {
  const {input, ...settings} = options;
  if (process.platform !== 'darwin' || Buffer.byteLength(input) < 48 * 1024) {
    return spawnSync(command, args, options);
  }
  const dir = mkdtempSync(join(tmpdir(), 'rsprout-input-'));
  const path = join(dir, 'stdin');
  let fd;
  try {
    writeFileSync(path, input, {mode:0o600,flag:'wx'});
    fd = openSync(path,'r');
    unlinkSync(path);
    return spawnSync(command, args, {...settings, stdio:[fd,'pipe','pipe']});
  } finally {
    if (fd !== undefined) closeSync(fd);
    rmSync(dir,{force:true,recursive:true});
  }
}
