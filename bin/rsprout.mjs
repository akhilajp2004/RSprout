#!/usr/bin/env node
import { automatic } from '../src/auto.mjs';
import { buildProject } from '../src/project.mjs';
import { parseArgs } from 'node:util';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, rmSync } from 'node:fs';
import { serve } from '../src/stdio.mjs';
import { serveOptions } from '../src/runtime.mjs';
import { build, inspect, summary, loadBundle } from '../src/build.mjs';
import { verify } from '../src/verify.mjs';

const help = [
  'RSprout MCP • generate tools from existing tests',
  '',
  '  rsprout <github-url> [--ref <sha>] [--out <directory>] [--require-code]',
  '  rsprout auto <github-url|git-directory> [--ref <sha>] [--out <directory>] [--require-code]',
  '  rsprout scan <directory|github-url> [--review]',
  '  rsprout build <directory|github-url> --out <new-directory> --trust',
  '  rsprout serve <directory|github-url> --lock <sourceDigest> --trust',
  '  rsprout project <git-directory|github-url> --ref <sha> --only <names> --out <new-directory> --trust-project',
  '  rsprout project <github-url> --recipe <file.json> --out <new-directory> --trust-project',
  '  rsprout verify <generated-directory> --trust',
  '',
  'Scan and build options',
  '  --ref <branch|tag|sha>      GitHub revision',
  '  --subdir <path>             Restrict inputs to this part of the repository',
  '  --language js|ts|python|auto   Source selection (default auto)',
  '  --wide                      Raise the static ceiling to 24,000 sources / 192 MiB',
  '  --native                    Scan for JS/TS candidates with dependencies (scan only)',
  '  --only name,other           Include only these tools, fail if unavailable',
  '  --min-tests <1..48>         Minimum number of examples per function',
  '  --lock <sourceDigest>       Require exactly the previously scanned sources',
  '  --review                    Show extracted code and examples on scan',
  '',
  'Build options',
  '  --baseline <old-directory>  Require old tools and replay prior examples',
  '  --allow-new                 Permit new tools when comparing to a baseline',
  '',
  'Use --trust only with code you have reviewed. Workers do not isolate hostile code.',
].join('\n');

const string = {type:'string'}, bool = {type:'boolean'};
// An MCP client may launch RSprout directly against a reviewed revision.
// The tool catalogue becomes available only after a complete stdio replay.
async function direct(target,opts) {
  if (!opts.trust || !opts.lock) throw Error('Serve requires both --trust and the --lock digest from a reviewed scan.');
  const root = mkdtempSync(join(tmpdir(),'rsprout-serve-'));
  let loaded;
  try {
    const out = join(root,'bundle');
    build(target,{...opts,out});
    loaded = loadBundle(out);
  } finally {
    rmSync(root,{recursive:true,force:true});
  }
  await serve(serveOptions(loaded.data,loaded.digest));
}

async function main() {
  const [major,minor] = process.versions.node.split('.').map(Number);
  if (major < 22 || (major === 22 && minor < 13)) throw Error('Use Node.js 22.13+');
  const [command,...args] = process.argv.slice(2);
  if (!command || command==='help' || command==='--help' || args.includes('--help')) return console.log(help);
  if (command==='--version') return console.log('0.3.0');
  if (command==='auto' || command.startsWith('https://')) {
    if (major < 24) throw Error('Use Node.js 24+ for automatic builds.');
    const {values,positionals}=parseArgs({args:command==='auto'?args:[command,...args],allowPositionals:true,
      options:{ref:string,out:string,'require-code':bool}});
    if (positionals.length!==1) throw Error('Provide one GitHub repository URL.');
    return automatic(positionals[0],{ref:values.ref,out:values.out,requireCode:values['require-code']});
  }
  if (!['scan','build','serve','verify','project'].includes(command)) throw Error('Use scan, build, serve, project or verify. See --help.');
  const common = {ref:string,subdir:string,only:string,wide:bool,language:string,'min-tests':string,lock:string};
  const options = command==='verify' ? {trust:bool} : command==='project'?{...common,out:string,recipe:string,'trust-project':bool,baseline:string,'allow-new':bool}:
    command==='scan' ? {...common,review:bool,native:bool} :
    {...common,...(command==='build' ? {out:string} : {}),trust:bool,baseline:string,'allow-new':bool};
  const {values:v,positionals} = parseArgs({args,options,allowPositionals:true});
  if (positionals.length !== 1) throw Error('Expected one project or bundle. See --help.');
  const target = positionals[0];
  if (command==='verify') {
    if (!v.trust) throw Error('Verify runs the generated server. Review the bundle and provide --trust.');
    return verify(resolve(target),loadBundle(target).data);
  }
  if (!['js','ts','python','auto'].includes(v.language ?? 'auto')) throw Error('Use --language js, ts, python or auto');
  const minTests = Number(v['min-tests'] ?? 1);
  if (!Number.isInteger(minTests) || minTests < 1 || minTests > 48) throw Error('Expected --min-tests 1 to 48');
  if (v.only !== undefined && !/^\w+(,\w+)*$/.test(v.only)) throw Error('Expected --only tool1,tool2');
  if (v.lock !== undefined && !/^[0-9a-f]{64}$/.test(v.lock)) throw Error('Expected --lock followed by sourceDigest');
  if (v['allow-new'] && !v.baseline) throw Error('--allow-new needs --baseline');
  const opts = {...v,minTests,allowNew:v['allow-new']};
  if(command==='project'){
    if(v.lock) throw Error('Project mode uses an exact commit instead of --lock');
    if(major<24)throw Error('Project mode requires Node.js 24+');
    return buildProject(target,{...opts,trustProject:v['trust-project']});
  }
  if (command==='build') return build(target,opts);
  if (command==='serve') return direct(target,opts);
  const result = inspect(target,opts);
  return v.review ? result : summary(result);
}
try {
  const output = await main();
  if (output !== undefined) console.log(JSON.stringify(output,null,2));
} catch (err) {
  console.error('RSprout: ' + err.message);
  process.exitCode = 1;
}
