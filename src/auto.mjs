import {existsSync,lstatSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs';
import {join,resolve,dirname,basename} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {checkout} from './project.mjs';
import {fingerprint} from './tree.mjs';
import {readProject} from './input.mjs';
import {select,probes} from './select.mjs';
import {available,runtimeImage} from './isolate.mjs';
import {dependencies} from './dependencies.mjs';
import {execute,preflight,sha256} from './runtime.mjs';
import {build} from './build.mjs';
import {catalog} from './catalog.mjs';

function index(root){
  const paths=[],docs=[];
  let bytes=0;
  function walk(prefix){
    for(const e of readdirSync(join(root,prefix),{withFileTypes:true})){
      if(paths.length>=10000)return;
      if(e.name.startsWith('.')||['vendor','node_modules','dist'].includes(e.name))continue;
      const file=prefix+e.name;
      if(e.isDirectory()){walk(file+'/');continue;}
      if(!e.isFile()||file.length>300)continue;
      paths.push(file);
      if(!/\.(mdx?|rst|txt)$/i.test(file)||docs.length>=2000)continue;
      const path=join(root,file),size=lstatSync(path).size;
      if(size>256*1024 || bytes+size>4*1024*1024)continue;
      bytes+=size;
      for(const [i,s] of readFileSync(path,'utf8').split(/\r?\n/).entries()){
        if(docs.length>=2000)break;
        if(s.trim())docs.push(file+':'+(i+1)+' '+s.trim().slice(0,240));
      }
    }
  }
  walk('');
  return catalog(paths,docs);
}

// Tests extracted from the repository keep their independent expected answers.
// New cases are recorded only after two separate invocations agree.
export function qualify(candidate,root,image,run=execute) {
  const {hints,...tool}=candidate;
  tool.native=true;tool.isolated=true;tool.image=image;
  // Accept omitted trailing parameters only after checking every original call.
  let examples=tool.examples;
  if(examples.length){
    const actual=run(tool,examples.map(e=>e.args),root);
    if(!isDeepStrictEqual(actual,examples.map(e=>e.expected)))throw Error('Upstream expectation failed');
    const width=Math.min(...examples.map(e=>e.args.length));
    if(!width||width>tool.params.length)throw Error('Unsupported upstream signature');
    tool.params=tool.params.slice(0,width);
    examples=examples.filter(e=>e.args.length===width);
  }
  const proposed=probes({...candidate,params:tool.params,examples});
  let generated=[];
  if(proposed.length){
    try{
      const first=run(tool,proposed,root);
      const again=run(tool,proposed,root);
      if(!isDeepStrictEqual(first,again))throw Error('Unstable output');
      generated=proposed.map((args,i)=>({args,expected:first[i],file:'[generated]',line:i+1}))
        .filter(e=>e.expected!==null&&JSON.stringify(e.expected).length<=4096);
    }catch(err){
      if(!examples.length||err.message==='Unstable output')throw err;
    }
  }
  if(!examples.length && (generated.length<2||new Set(generated.map(e=>JSON.stringify(e.expected))).size<2))
    throw Error('Too few distinct stable results');
  const kept=examples.slice(0,5);
  tool.examples=kept.concat(generated);
  tool.verification=kept.length?(generated.length?'upstream+generated':'upstream'):'generated';
  const action=tool.name.replace(/([a-z])([A-Z])/g,'$1 $2').replaceAll('_',' ');
  tool.description=action+' ('+tool.params.join(', ')+'). '+kept.length+' upstream checks and '+generated.length+
    ' generated regression checks. Generated answers record observed behavior.';
  return tool;
}

export function automatic(target,{ref,out,requireCode=false}={}) {
  const url=/^https:\/\/github\.com\/([a-zA-Z0-9][\w-]*)\/([\w-][\w.-]*)\/?$/.exec(target);
  if(!url&&!existsSync(target))throw Error('Use a public https://github.com/owner/repository URL or local Git directory.');
  if(url)target=target.replace(/\/$/,'').replace(/\.git$/,'');
  const slug=(url?url[1]+'-'+basename(target):basename(resolve(target))).replace(/[^\w.-]/g,'-');
  const parent=resolve(out?dirname(out):'generated');
  mkdirSync(parent,{recursive:true});
  const temp=mkdtempSync(join(parent,'.rsprout-auto-'));
  try{
    const {root,origin,revision}=checkout(target,ref,temp,true);
    const base=resolve(out||join(parent,slug+'-'+revision.slice(0,8)));
    let dest=base;
    if(!out)for(let i=2;existsSync(dest);i++)dest=base+'-'+i;
    if(existsSync(dest))throw Error('Choose a fresh output directory.');
    const snapshot=fingerprint(root);
    const skipped=[],tools=[],images={},resolved={};
    const automation={mode:'auto',candidates:0,attempted:0,images,dependencies:resolved};
    const docker=available();
    let candidates=[];
    try {
      const {files}=readProject(root,{wide:true,ruby:true});
      candidates=select(files,skipped);
      automation.candidates=candidates.length;
    }catch(e){skipped.push({file:'[scan]',reason:e.message});}
    if(!docker)skipped.push({file:'[runtime]',reason:'Docker Linux engine unavailable. No repository code was executed.'});
    if(docker){
      const selected=new Set();
      for(const candidate of candidates){
        if(automation.attempted>=20||tools.length>=6)break;
        const {file,name,language}=candidate;
        if(selected.has(name))continue;
        const key=language==='ts'?'js':language;
        if(images[key]===null)continue;
        if(!images[key]){
          try{images[key]=runtimeImage(key);}
          catch(e){images[key]=null;skipped.push({file,reason:e.message});continue;}
          try{resolved[key]=dependencies(root,key,images[key],temp);}
          catch(e){skipped.push({file,reason:'Resolver skipped. '+e.message});}
        }
        automation.attempted++;
        try{
          const tool=qualify(candidate,root,images[key]);
          preflight(tool,root);
          tools.push(tool);
          selected.add(name);
        }catch(e){skipped.push({file,reason:name+' / '+e.message});}
      }
    }
    if(!tools.length){
      const reason=!docker?'Docker Linux engine unavailable':!candidates.length?'No compatible public functions':'No candidate passed isolated execution';
      if(requireCode)throw Error(reason+'. '+skipped.slice(-4).map(x=>x.reason).join(' / '));
      automation.mode='index-only';
      automation.reason=reason;
      tools.push(...index(root).map(t=>({...t,verification:'index'})));
      if(!tools.length)throw Error('No compatible tools or indexable files.');
    }
    automation.upstream=tools.flatMap(t=>t.examples).filter(e=>!e.file.startsWith('[')).length;
    automation.generated=tools.flatMap(t=>t.examples).filter(e=>e.file==='[generated]').length;
    const sourceDigest=sha256(JSON.stringify([snapshot.digest,tools]));
    const plan={origin,revision,tools,sourceDigest,automation,skipped:skipped.slice(-500)};
    if(automation.mode==='auto'){
      plan.root=root;
      plan.project={...fingerprint(root),mode:'auto'};
    }
    const result=build(target,{trust:true,out:dest,projectPlan:plan});
    return {mode:automation.mode,reason:automation.reason,...result,automation,config:join(dest,'mcp.json'),tests:join(dest,'tests.json')};
  }finally{rmSync(temp,{recursive:true,force:true});}
}
