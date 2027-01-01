import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sha256, serveOptions } from './runtime.mjs';
import { serve } from './stdio.mjs';

try {
  const raw = readFileSync(new URL('manifest.json',import.meta.url));
  const digest = sha256(raw);
  const pin = readFileSync(new URL('manifest.sha256',import.meta.url),'utf8').trim();
  if (digest !== pin) throw Error('Manifest changed. Rebuild the server from reviewed source.');
  const manifest = JSON.parse(raw);
  const name = 'rsprout-' + digest.slice(0,10);
  if (process.argv[2] === '--config') {
    const command = process.execPath;
    const args = [fileURLToPath(import.meta.url)];
    console.log(JSON.stringify({mcpServers:{[name]:{command,args}}},null,2));
  } else {
    const options = serveOptions(manifest,digest);
    if (process.argv[2] === '--call') {
      const tool = process.argv[3];
      const args = JSON.parse(process.argv[4] ?? '{}');
      if (!options.tools.some(x => x.name === tool) || !args || typeof args !== 'object' || Array.isArray(args)) {
        throw Error('Expected a known tool name and one JSON argument object.');
      }
      console.log(JSON.stringify(options.call(tool,args),null,2));
    } else if (process.argv[2] === '--list') {
      console.log(JSON.stringify(options.tools,null,2));
    } else if (process.argv.length === 2) await serve(options);
    else throw Error('Use --config, --list, --call NAME JSON or no arguments for stdio.');
  }
} catch (e) {
  console.error('RSprout: ' + e.message);
  process.exitCode = 1;
}
