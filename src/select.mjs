import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';
import { posix } from 'node:path';
import { exportedFunctions,jsCandidates } from './discover.mjs';
import { runWorker } from './worker-input.mjs';

const id=s=>typeof s==='string'&&/^[a-zA-Z]\w{0,63}$/.test(s)&&!['constructor','prototype','__proto__'].includes(s);
const avoid=/(^|\/)(tests?|__tests__|specs?|examples?|docs?|fixtures?|benchmarks?|scripts?|cli|migrations|__mocks__|internal|_lib|demo)(\/|$)|[.-](test|spec|min)\./i;
const sideEffect=/^(?:run|load|save|delete|connect|install|update|create|send|post|write|upload|download|import|fetch|execute|start|open|read|remove|dispatch|spawn|sync|request|register|set|init|exit|exec|publish|eval|main|render|random|now)(?:$|[A-Z_])/;
const useful=/^(?:is|to|from|parse|format|decode|encode|convert|normalize|slug|escape|strip|sort|split|join|trim|truncate|squish|camel|upper|lower|count|sum|add|round|clamp|calculate|distance|compare|validate|check|segment|filter|map|chunk|unique|range|find)/i;

function javascript(file,text) {
  const ts=/\.[cm]?ts$/.test(file);
  const src=ts?stripTypeScriptTypes(text,{mode:'strip'}):text;
  const mod=exportedFunctions(src), result=[];
  for(const [exported,binding] of mod.exports){
    const fn=binding?.type==='Identifier'?mod.byName.get(binding.name):binding;
    if(!fn?.params || fn.generator)continue;
    const name=exported==='default'?(fn.id?.name||binding.name||posix.parse(file).name.replace(/-([a-z])/g,(_,c)=>c.toUpperCase())):exported;
    const params=[],hints=[];
    for(const p of fn.params){
      if(p.type==='AssignmentPattern'||p.type==='RestElement')break;
      if(p.type!=='Identifier'){params.length=0;break;}
      if(params.length&&/^(options|opts|config)$/.test(p.name))break;
      const tail=text.slice(p.start+p.name.length,p.start+p.name.length+80);
      if(ts&&/^\s*\?/.test(tail))break;
      params.push(p.name);
      hints.push(ts?tail.match(/^\s*:\s*([\w\[\]]+)/)?.[1]:'');
    }
    result.push({name,params,hints,exported,file,line:fn.loc.start.line,language:ts?'ts':'js',examples:[]});
  }
  return result;
}

function ruby(file,text){
  const result=[];
  let owner;
  for(const [i,line] of text.split('\n').entries()){
    const header=line.match(/^(?:class|module)\s+([A-Z]\w*(?:::[A-Z]\w*)*)\b/);
    if(header)owner=header[1];
    if(!owner)continue;
    const m=line.match(/^  def (self\.)?([a-z]\w*)(\??)(?:\(([^)]*)\))?\s*$/);
    if(!m||(!m[1]&&!['String','Integer','Array'].includes(owner)))continue;
    const params=m[1]?[]:['value'];
    for(const param of (m[4]||'').split(',')){
      if(!param.trim()||/[=*:&]/.test(param))break;
      params.push(param.trim());
    }
    const index=file.indexOf('lib/');
    result.push({file,base:index<0?undefined:file.slice(0,index+3),name:m[2],exported:owner+(m[1]?'.':'#')+m[2]+m[3],
      params,hints:m[1]?[]:[owner.toLowerCase()],line:i+1,language:'ruby',examples:[]});
  }
  return result;
}

export function select(files,skipped) {
  const eligible=t=>id(t.name)&&!sideEffect.test(t.name)&&!avoid.test(t.file)&&
    t.params.length>0&&t.params.length<=5&&t.params.every(id)&&new Set(t.params).size===t.params.length;
  const seen=new Map();
  function add(t) {
    if(!eligible(t))return;
    const key=t.file+':'+t.exported;
    if(!seen.has(key))seen.set(key,t);
    else if(t.hints)seen.get(key).hints=t.hints;
  }
  for(const t of jsCandidates(files,skipped,true))add(t);
  const py=[...files].filter(([f])=>f.endsWith('.py'));
  if(py.length){
    const r=runWorker('python3',['-I','-S',fileURLToPath(new URL('python_scan.py',import.meta.url)),'--auto'],
      {input:JSON.stringify(py),encoding:'utf8',timeout:30000,maxBuffer:32*1024*1024});
    if(r.status===0){
      for(const t of JSON.parse(r.stdout).candidates)add({...t,language:'python'});
    }else skipped.push({file:'*.py',reason:'Python AST scan unavailable. Check python3 or repository size.'});
  }
  const modules=[...files.keys()].filter(f=>!avoid.test(f)&&!f.endsWith('.py'))
    .sort((a,b)=>a.length-b.length||a.localeCompare(b));
  for(const file of modules.slice(0,3000)){
    try{
      const text=files.get(file);
      const items=file.endsWith('.rb')?ruby(file,text):javascript(file,text);
      for(const t of items)add(t);
    }catch{ /* unsupported source syntax */ }
  }
  function score(t){
    const entry=/(?:^|\/)(?:index|main)\.[^.]+$/.test(t.file);
    return (t.examples.length?100+Math.min(t.examples.length,12):0)+(useful.test(t.name)?18:0)+
      (entry?10:0)+(t.exported==='default'?6:0)-t.params.length*2-t.file.split('/').length;
  }
  return [...seen.values()].sort((a,b)=>score(b)-score(a)||a.name.localeCompare(b)||a.file.localeCompare(b.file));
}

// Vary one argument at a time. A snapshot records repeatability, not an oracle.
export function probes(tool) {
  const seed=tool.examples[0]?.args;
  const variants=tool.params.map((param,i)=>{
    const hint=tool.hints?.[i]||'',v=seed?.[i];
    if(Array.isArray(v)||(!seed&&(/list|array|\[\]/i.test(hint)||/^(arr|items|numbers|values|nums|list|array)$/i.test(param))))return [[1,2,3],[2,2,7],[]];
    if(typeof v==='boolean'||(!seed&&/bool/i.test(hint)))return [true,false];
    if(typeof v==='number'||(!seed&&(/^(int|float|number|integer)$/i.test(hint)||/^(n|a|b|x|y|amount|count|start|end|size|total|num|index|length|value|limit|min|max|width|height|factor|days|price|.*_to|.*_count)$/i.test(param)&&!hint.match(/str/i))))return [2+i,7+i,1];
    if(v&&typeof v==='object')return [v];
    if(/date/i.test(param))return ['2024-02-29','2000-01-01','2025-12-01'];
    return ['Hello World','blue_sky','  hello   world  '];
  });
  const inputs=seed?[...seed]:variants.map(v=>v[0]);
  const seen=new Set(tool.examples.map(ex=>JSON.stringify(ex.args)));
  const out=[];
  for(const [i,values] of variants.entries())for(const value of values){
    const args=inputs.slice();args[i]=value;
    const key=JSON.stringify(args);
    if(!seen.has(key)){seen.add(key);out.push(args);}
  }
  return out.slice(0,3);
}
