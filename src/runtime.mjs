import { isolatedRun } from './isolate.mjs';
import { searchIndex } from './catalog.mjs';
import { fingerprint } from './tree.mjs';
import { runWorker } from './worker-input.mjs';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

export const sha256 = data => createHash('sha256').update(data).digest('hex');
const path = name => fileURLToPath(new URL(name, import.meta.url));
const typeOf = value => value === null ? 'null' : Array.isArray(value) ? 'array' :
  Number.isInteger(value) ? 'integer' : typeof value;
function infer(values, depth=0) {
  const types = new Set(values.map(typeOf));
  if (types.has('number')) types.delete('integer');
  if (types.size !== 1) return {anyOf:[...types].sort().map(type => ({type}))};
  const [type] = types;
  if (type === 'array' && depth < 4) {
    const all = values.flat();
    return {type, maxItems:2048, ...(all.length ? {items:infer(all, depth+1)} : {})};
  }
  return type === 'string' ? {type, maxLength:4096} : {type};
}
export function defineTool(t) {
  const properties = Object.fromEntries(t.params.map((name,i) =>
    [name,infer(t.examples.map(ex => ex.args[i]))]));
  const human = t.name.replace(/([a-z])([A-Z])/g, '$1 $2').replaceAll('_',' ').toLowerCase();
  return {
    name:t.name, description:t.description ?? ('Compute ' + human + ' with ' + ({js:'JavaScript',ts:'TypeScript',python:'Python',ruby:'Ruby'}[t.language]) +
      '. Verified against ' + t.examples.length + (t.examples[0].file==='[recipe]' ? ' recipe case(s).' : ' extracted example(s).') + ' Returns value and source evidence.'),
    inputSchema:{type:'object', properties, required:t.params, additionalProperties:false},
    ...(t.native ? {} : {annotations:{readOnlyHint:true, destructiveHint:false, idempotentHint:true, openWorldHint:false}}),
  };
}
function matches(schema,value) {
  if (schema.anyOf) return schema.anyOf.some(variant => matches(variant,value));
  if (typeOf(value) !== schema.type && !(schema.type === 'number' && typeof value === 'number')) return false;
  if (schema.items) return value.every(item => matches(schema.items,item));
  return true;
}
function guard(value,depth=0) {
  if (depth>24 || (typeof value === 'number' && (!Number.isFinite(value) ||
      (Number.isInteger(value) && !Number.isSafeInteger(value)))) ||
      (typeof value === 'string' && value.length>4096) ||
      (Array.isArray(value) && value.length>2048)) throw Error('Input exceeds allowed size, depth or numeric range');
  if (value && typeof value === 'object') {
    for (const [key,v] of Object.entries(value)) {
      if (['__proto__','constructor','prototype'].includes(key)) throw Error('Unsupported key');
      guard(v,depth+1);
    }
  }
}
export function positional(t,args,definition=defineTool(t)) {
  guard(args);
  if (Buffer.byteLength(JSON.stringify(args)) > 32768) throw Error('Input exceeds 32 KiB');
  if (Object.keys(args).some(k => !t.params.includes(k))) throw Error('Unknown argument');
  return t.params.map(key => {
    if (!Object.hasOwn(args,key) || !matches(definition.inputSchema.properties[key],args[key])) {
      throw Error('Missing or invalid argument "' + key + '". Check the tool input schema.');
    }
    return args[key];
  });
}
function validateOutput(value,depth=0) {
  if(depth>32 || (typeof value==='number' && (!Number.isFinite(value) ||
     (Number.isInteger(value) && !Number.isSafeInteger(value)))))throw Error('Invalid result depth or number');
  if(value && typeof value==='object')for(const v of Object.values(value)) validateOutput(v,depth+1);
}
export function execute(t,batch,root) {
  if(t.language==='catalog')return batch.map(([q])=>searchIndex(t,q));
  const python = t.language === 'python';
  if (!python && !['js','ts','ruby'].includes(t.language)) throw Error('Unsupported tool language');
  if(t.native && !root)throw Error('Missing project checkout');
  const command = python ? 'python3' : t.language==='ruby' ? 'ruby' : process.execPath;
  const args = python ? ['-I','-S',path('python_runner.py')] :
    ['--permission','--max-old-space-size=64',path('js_worker.mjs')];
  const projectArgs=python?['-I','-B','-S',path('project-python.py')]:t.language==='ruby'?
    ['--disable-gems',path('project-ruby.rb')]:['--max-old-space-size=256',path('project-node.mjs')];
  const res = t.isolated ? {status:0,stdout:isolatedRun(t,root,JSON.stringify({
    isolated:true,file:t.file,base:t.base,exported:t.exported,batch
  }))} : runWorker(command,t.native?projectArgs:args,{
    cwd:t.native?root:undefined,
    input:JSON.stringify({code:t.code,name:t.name,file:t.file,base:t.base,exported:t.exported,batch}), timeout:t.native?8000:3500, killSignal:'SIGKILL',
    maxBuffer:4*1024*1024, encoding:'utf8', env:{PATH:process.env.PATH, LANG:'en_US.UTF-8'},
  });
  if (res.error?.code === 'ENOENT' && python) throw Error('Python 3.9+ is required');
  if (res.error?.code==='ENOENT' && t.language==='ruby')throw Error('Ruby is required');
  if(t.native && res.status!==0)throw Error('Project import or call failed for '+t.name+'. Check runtime, dependencies, export and inputs.');
  if (res.status !== 0) throw Error('Tool failed or exceeded its execution limits. Check input values.');
  let output;
  try { output=JSON.parse(res.stdout); } catch { throw Error('Invalid worker response'); }
  if (!Array.isArray(output) || output.length !== batch.length) throw Error('Incomplete worker response');
  for(const value of output){
    validateOutput(value);
    if(Buffer.byteLength(JSON.stringify(value))>65536) throw Error('Result exceeds 64 KiB');
  }
  return output;
}
export const named = (t,args) => Object.fromEntries(t.params.map((key,i)=>[key,args[i]]));
export function preflight(t,root) {
  const def = defineTool(t);
  const examples = t.examples.concat(t.baseline ?? []);
  if (!t.examples.length) throw Error('Missing test evidence');
  const batch = examples.map(ex => positional(t,named(t,ex.args),def));
  const results = execute(t,batch,root);
  examples.forEach((ex,i) => {
    if (!isDeepStrictEqual(results[i],ex.expected)) throw Error('Result mismatch in ' + ex.file + ' at line ' + ex.line);
  });
}
export function serveOptions(manifest,digest) {
  const root=manifest.project?path('project'):undefined;
  if(root && fingerprint(root).digest!==manifest.project.digest) throw Error('Project files changed. Rebuild from the reviewed revision.');
  const index = new Map();
  for (const t of manifest.tools) {
    // Auto servers already verified every case in disposable workers during build.
    // Avoid starting several containers before the MCP handshake.
    if(!t.isolated)preflight(t,root);
    index.set(t.name,{t,def:defineTool(t)});
  }
  return {
    tools:[...index.values()].map(item => item.def), version:'0.3.0',
    name:'rsprout-' + digest.slice(0,10),
    call(name,args) {
      const {t,def} = index.get(name);
      const [value] = execute(t,[positional(t,args,def)],root);
      return {value,evidence:{origin:manifest.origin, revision:manifest.revision,
        file:t.file, line:t.line, examples:t.examples.length, verification:t.verification ?? (t.examples[0].file==='[recipe]'?'recipe':'upstream'), manifestSha256:digest}};
    },
  };
}
