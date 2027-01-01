import {
  readFileSync, writeFileSync, copyFileSync, existsSync, mkdirSync,
  mkdtempSync, renameSync, rmSync, lstatSync,
} from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { discover } from './discover.mjs';
import { readProject } from './input.mjs';
import { preflight, sha256, defineTool } from './runtime.mjs';
import { verify } from './verify.mjs';
import { renderReport } from './report.mjs';

const examples = new URL('../examples/', import.meta.url);
const snapshots = JSON.parse(readFileSync(new URL('snapshots.json',examples),'utf8'));
const pretty = data => JSON.stringify(data,null,2) + '\n';
const getSnapshot = files => snapshots.find(row =>
  files.size === Object.keys(row.sha256).length-1 && files.size > 0 &&
  [...files].every(([file,content]) => sha256(content) === row.sha256[file]));

export function inspect(target,options={}) {
  const source = readProject(target,options);
  const sample = source.origin === 'local' && getSnapshot(source.files);
  const origin = sample?.origin ?? source.origin;
  const revision = sample?.revision ?? source.revision;
  const hashes = [...source.files].map(([path,data]) => [path,sha256(data)]).sort(([a],[b])=>a<b?-1:1);
  const sourceDigest = sha256(JSON.stringify(hashes));
  if (options.lock && options.lock !== sourceDigest) throw Error('Source differs from the reviewed scan. Scan again.');
  const {candidates,skipped} = discover(source,options);
  const only = options.only ? new Set(options.only.split(',')) : undefined;
  if (only) {
    const missing = [...only].filter(name => !candidates.some(t => t.name === name));
    if (missing.length) throw Error('Unavailable tool selection: ' + missing.join(', '));
  }
  const chosen = candidates.filter(t => {
    if (only && !only.has(t.name)) return false;
    if (t.examples.length >= (options.minTests ?? 1)) return true;
    if (only) throw Error(t.name + ' has too few examples');
    skipped.push({file:t.file,reason:t.name + ' / below --min-tests'});
    return false;
  });
  return {origin,revision,sourceDigest,sourceFiles:source.files.size,ignored:source.skipped,
    snapshot:sample?.id,tools:chosen,skipped};
}

export function summary(result) {
  return {...result, tools:result.tools.map(t => ({
    name:t.name,language:t.language,file:t.file,line:t.line,examples:t.examples.length,
    inputSchema:defineTool(t).inputSchema,
  }))};
}

export function loadBundle(dir) {
  const path = join(dir,'manifest.json');
  if (!lstatSync(path).isFile() || lstatSync(path).size > 16*1024*1024) throw Error('Invalid bundle manifest');
  const raw = readFileSync(path);
  const digest = sha256(raw);
  if (digest !== readFileSync(join(dir,'manifest.sha256'),'utf8').trim()) throw Error('Manifest digest mismatch');
  const data = JSON.parse(raw);
  if (data.format !== 1 || !Array.isArray(data.tools) || !data.tools.length) throw Error('Unsupported manifest');
  return {data,digest};
}

// Treat the previous bundle as data. Keep previously checked inputs even
// when the newer project deleted the corresponding tests.
function preserve(candidate,old) {
  if (!isDeepStrictEqual(old.params,candidate.params)) throw Error('Parameter change for ' + old.name);
  const distinct = new Map();
  for (const ex of [...old.examples,...(old.baseline ?? [])]) {
    const key = JSON.stringify([ex.args,ex.expected]);
    if (!distinct.has(key)) distinct.set(key,ex);
  }
  if (distinct.size > 80) throw Error('Too many historical checks for ' + old.name + '. Choose a fresh reviewed baseline.');
  return {...candidate,baseline:[...distinct.values()]};
}

const bundleReadme = manifest => [
  '# RSprout MCP', '',
  ...(manifest.project?.mode==='auto' ? ['**Automatic build.** Docker with the recorded local images is required. Project modules run in disposable containers with networking disabled. Generated examples record observed behavior and cannot establish correctness. Check third-party licenses before distributing.', ''] : manifest.project ? ['**Trusted project mode.** This bundle contains an entire Git checkout without its .git directory. It executes native modules with your user permissions. Review all files and licenses before running or sharing. Use Node 24+, and Python or Ruby for those tools. No dependencies are installed by RSprout.', ''] : []),
  'This portable stdio server contains ' + manifest.tools.length + ' verified tool(s). Open **report.html** for examples and sources.',
  '', 'Use Node.js 22.13+ (tested with 24). ' +
  (manifest.tools.some(t=>t.language==='python')?'Python 3.9+ must be on PATH. ':'') +
  'Run these commands in the extracted directory.', '',
  '~~~sh','node verify.mjs','node server.mjs --list','node server.mjs --config','~~~','',
  'The last command prints a configuration with absolute paths for clients that use mcpServers. Merge the entry into your client configuration and restart the client. Generate it again if you move this folder.',
  '', 'For a plain stdio connection use **node server.mjs**. No port or API key is required.',
  '', '## Scope and trust', '',
  'Only run bundles you trust. The manifest contains source code and data extracted from tests. Limits on the workers reduce accidents. They cannot safely isolate hostile code. Keep the entire directory together.',
  '', 'Startup checks the manifest digest. Use node verify.mjs to replay the selected examples. The digest detects accidental edits and is not an authenticated signature. The examples cover individual inputs. They cannot guarantee other behavior or replace the upstream test suite.',
  '', 'Source origin and revision are recorded in manifest.json. The RSprout license covers the server code. Check the source license before sharing any generated code or test data.',
  '', ...manifest.tools.map(t=>'- **' + t.name + '** (' + t.params.join(', ') + ') · ' + t.examples.length + ' examples'), '',
].join('\n');

export function build(target,options) {
  if (!options.trust) throw Error('Build runs selected source. Review it, then pass --trust to execute.');
  if (!options.out) throw Error('Choose a new directory with --out');
  const dir = resolve(options.out);
  if (existsSync(dir)) throw Error('Output exists. Choose a new --out directory.');
  const plan = options.projectPlan ?? inspect(target,options);
  const {origin,revision,sourceDigest,skipped} = plan;
  const previous = options.baseline ? loadBundle(options.baseline) : undefined;
  const before = new Map(previous?.data.tools.map(t=>[t.name,t]) ?? []);
  if (previous && previous.data.origin !== origin) throw Error('Baseline comes from a different origin');
  if (plan.tools.length > 64) throw Error('Limit is 64 tools. Narrow --only or --subdir.');
  const tools = [];
  let count = 0;
  for (const candidate of plan.tools) {
    const old = before.get(candidate.name);
    if (previous && !old && !options.allowNew) throw Error('New tool needs --allow-new or narrower --only: ' + candidate.name);
    const selected = old ? preserve(candidate,old) : candidate;
    count += selected.examples.length + (selected.baseline?.length ?? 0);
    if (count > 512) throw Error('Limit is 512 checks. Narrow --only or --subdir.');
    try {
      preflight(selected,plan.root);
      tools.push(selected);
    } catch (e) {
      if (old || options.only || plan.root) throw Error((old?'Regression in ':'Failed ') + selected.name + ' / ' + e.message);
      skipped.push({file:selected.file,reason:selected.name + ' / ' + e.message});
    }
  }
  for (const name of before.keys()) {
    if (!tools.some(t=>t.name===name)) throw Error('Missing baseline tool: ' + name);
  }
  if (!tools.length) throw Error('No tools passed. ' + (skipped[0]?.reason ?? 'Run scan and check supported tests.'));
  const manifest = {automation:plan.automation,project:plan.project,format:1,origin,revision,sourceDigest,baselineDigest:previous?.digest,tools};
  const raw = pretty(manifest);
  if (Buffer.byteLength(raw)>16*1024*1024) throw Error('Manifest too large. Narrow selection.');
  const digest = sha256(raw);
  mkdirSync(dirname(dir),{recursive:true});
  const staging = mkdtempSync(join(dirname(dir),'.rsprout-'));
  let committed = false;
  try {
    const write = (path,data) => writeFileSync(join(staging,path),data);
    const files = ['protocol.mjs','stdio.mjs','server.mjs','verify.mjs','runtime.mjs','worker-input.mjs','tree.mjs','isolate.mjs','catalog.mjs'];
    if (plan.root) {
      renameSync(plan.root,join(staging,'project'));
      files.push('project-node.mjs','project-python.py','project-ruby.rb');
    }
    if (tools.some(t=>!t.native && ['js','ts'].includes(t.language))) files.push('js_worker.mjs');
    if (tools.some(t=>!t.native && t.language==='python')) files.push('python_runner.py','python_scan.py');
    for (const file of files) copyFileSync(new URL(file,import.meta.url),join(staging,file));
    copyFileSync(new URL('../LICENSE',import.meta.url),join(staging,'LICENSE'));
    if (plan.snapshot) {
      const license = readFileSync(new URL(plan.snapshot + '/LICENSE',examples));
      if (sha256(license) !== snapshots.find(x=>x.id===plan.snapshot).sha256.LICENSE) throw Error('Example license changed');
      write('UPSTREAM-LICENSE',license);
    }
    write('manifest.json',raw);
    if(plan.automation){
      write('mcp.json',pretty({mcpServers:{['rsprout-'+digest.slice(0,10)]:{command:process.execPath,args:[join(dir,'server.mjs')]}}}));
      write('tests.json',pretty(tools.map(({name,verification,examples})=>({name,verification,examples}))));
    }
    write('manifest.sha256',digest+'\n');
    write('README.md',bundleReadme(manifest));
    const result = verify(staging,manifest);
    const report = {...manifest,tools:tools.map(({code,...item})=>item),skipped,digest,...result};
    write('report.json',pretty(report));
    write('report.html',renderReport(report));
    if (existsSync(dir)) throw Error('Output appeared during verification. Choose a new directory.');
    renameSync(staging,dir);
    committed = true;
    return {origin,revision,sourceDigest,digest,tools:tools.map(t=>t.name),...result,
      skipped:skipped.length,out:dir,server:join(dir,'server.mjs'),report:join(dir,'report.html')};
  } finally {
    if (!committed) rmSync(staging,{recursive:true,force:true});
  }
}
