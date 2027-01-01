import { createHash } from 'node:crypto';
import { readdirSync, lstatSync, readFileSync, readlinkSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';

// Include resources and non-code files. Never follow symlinks during hashing.
export function fingerprint(root) {
  root = resolve(root);
  if (!lstatSync(root).isDirectory()) throw Error('Missing project directory');
  let count=0, bytes=0;
  const hash=createHash('sha256');
  function walk(dir, depth=0) {
    if (depth>100) throw Error('Project too deep');
    for (const entry of readdirSync(dir).sort()) {
      const file=join(dir,entry), stat=lstatSync(file);
      if(stat.isDirectory()) {walk(file,depth+1);continue;}
      if (++count>120000 || stat.size>128*1024*1024 || (bytes+=stat.size)>1024**3) throw Error('Project exceeds file or byte budget');
      const link=stat.isSymbolicLink();
      if (!link && !stat.isFile()) throw Error('Unsupported project file');
      const data=link ? readlinkSync(file) : readFileSync(file);
      if (link && !resolve(dir,data).startsWith(root+sep)) throw Error('Link outside project');
      hash.update(JSON.stringify([file.slice(root.length+1).split(sep).join('/'),link,Buffer.byteLength(data)])).update(data);
    }
  }
  walk(root);
  return {count,bytes,digest:hash.digest('hex')};
}
