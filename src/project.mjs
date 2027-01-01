import { spawnSync } from 'node:child_process';
import { existsSync, realpathSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join, dirname, resolve, sep } from 'node:path';
import { devNull } from 'node:os';
import { pathToFileURL } from 'node:url';
import { build,inspect } from './build.mjs';
import { fingerprint } from './tree.mjs';
import { sha256 } from './runtime.mjs';

const ident = x => typeof x==='string' && /^[A-Za-z_]\w{0,63}$/.test(x) &&
  !['__proto__','constructor','prototype'].includes(x);
const valid = path => typeof path==='string' && path.split('/').every(p=>/^[\w@][\w.@+-]*$/.test(p));
const languages = {js:'js',mjs:'js',cjs:'js',ts:'ts',mts:'ts',py:'python',rb:'ruby'};
export function checkout(target,ref,workspace,allowHead=false) {
  if (!(allowHead && ref===undefined) && !/^[0-9a-f]{40}$/.test(ref)) throw Error('Supply an exact 40-character Git commit via --ref or recipe revision');
  const remote=/^https:\/\/github\.com\/[a-z0-9][a-z0-9-]*\/[\w-][\w.-]*$/i.test(target);
  if(!remote && (!existsSync(target) || !lstatSync(target).isDirectory())) throw Error('Expected a local Git directory or public GitHub URL');
  const url=remote ? target : pathToFileURL(realpathSync(target)).href;
  const root=join(workspace,'checkout');
  mkdirSync(root);
  const env={PATH:process.env.PATH,HOME:workspace,GIT_CONFIG_GLOBAL:devNull,GIT_CONFIG_NOSYSTEM:'1',
    GIT_TERMINAL_PROMPT:'0',GIT_ALLOW_PROTOCOL:remote?'https':'file',GIT_LFS_SKIP_SMUDGE:'1'};
  function git(...args){
    const result=spawnSync('git',['-c','credential.helper=','-c','core.hooksPath='+devNull,
      '-c','http.followRedirects=false','-c','core.autocrlf=false',...args],
      {cwd:root,env,encoding:'utf8',timeout:150000,killSignal:'SIGKILL',maxBuffer:1024*1024});
    if(result.status!==0)throw Error('Git '+args[0]+' failed. Check the repository and pinned revision.');
    return result.stdout.trim();
  }
  git('init','-q','--template=');
  git('fetch','-q','--no-tags','--depth=1','--no-recurse-submodules','--',url,ref ?? 'HEAD');
  const resolved=git('rev-parse','--verify','FETCH_HEAD^{commit}');
  if(!/^[0-9a-f]{40}$/.test(resolved) || (ref!==undefined && resolved!==ref)) throw Error('Revision mismatch');
  ref=resolved;
  git('checkout','--detach','--quiet','--no-recurse-submodules',ref);
  rmSync(join(root,'.git'),{force:true,recursive:true});
  return {origin:remote?target:'local',revision:ref,root};
}

function recipeTools(root,list){
  if(!Array.isArray(list)||!list.length||list.length>64)throw Error('Expected 1–64 recipe tools');
  const names=new Set();
  return list.map(({name,file,exported,params,cases,base,line})=>{
    if (!ident(name)||names.has(name)||!valid(file)||!Array.isArray(params)||params.length>16||
        !params.every(ident)||new Set(params).size!==params.length) throw Error('Bad recipe name, file or parameters');
    names.add(name);
    const language=languages[file.split('.').at(-1)];
    if (!language || !(language==='ruby'?typeof exported==='string' && /^[A-Z]\w*(?:::[A-Z]\w*)*[.#][a-z]\w*[?]?$/.test(exported):ident(exported)))
      throw Error('Unsupported language or export in '+name);
    if(base!==undefined && (!valid(base)||!file.startsWith(base+'/'))) throw Error('Invalid package base');
    const entry=join(root,file);
    if(!lstatSync(entry).isFile() || !realpathSync(entry).startsWith(realpathSync(root)+sep)) throw Error('Invalid entry file');
    if (!Array.isArray(cases)||!cases.length||cases.length>48) throw Error('Expected 1–48 recipe cases');
    const examples=cases.map((item,i)=>{
      if(!Array.isArray(item)||item.length!==2||!Array.isArray(item[0])||item[0].length!==params.length) throw Error('Invalid case for '+name);
      return {args:item[0],expected:item[1],file:'[recipe]',line:i+1};
    });
    const source=readFileSync(entry,'utf8').split('\n');
    const symbol=exported.split(/[.#]/).at(-1);
    const at=source.findIndex(l=>l.includes('function '+symbol+'(')||l.includes('def '+symbol)||l.includes('const '+symbol+' '));
    if(line!==undefined && (!Number.isSafeInteger(line)||line<1||line>source.length))throw Error('Invalid source line');
    return {native:true,language,name,file,exported,base,params,line:line??(at<0?1:at+1),examples};
  });
}

export function buildProject(target,options){
  if(!options.trustProject) throw Error('Native imports execute entire modules. Explicitly approve the reviewed checkout with --trust-project.');
  if(!options.out || existsSync(options.out))throw Error('Choose a new --out directory.');
  if(!options.only && !options.recipe)throw Error('Choose --only for auto-discovery or provide --recipe');
  const recipe=options.recipe?JSON.parse(readFileSync(options.recipe,'utf8')):null;
  if(recipe && (recipe.repository && recipe.repository!==target || options.ref && recipe.revision && options.ref!==recipe.revision))throw Error('Recipe repository or revision differs');
  if(recipe && (options.only || options.subdir || options.language))throw Error('Recipe already selects the language and tools');
  const parent=dirname(resolve(options.out));
  mkdirSync(parent,{recursive:true});
  const temp=mkdtempSync(join(parent,'.rsprout-import-'));
  try{
    const project=checkout(target,options.ref??recipe?.revision,temp);
    const snapshot=fingerprint(project.root);
    const plan=recipe?{tools:recipeTools(project.root,recipe.tools),skipped:[]}:
      inspect(project.root,{only:options.only,language:options.language,subdir:options.subdir,wide:true,native:true,minTests:options.minTests});
    if(plan.tools.some(t=>t.examples.length<(options.minTests??1)))throw Error('Too few examples in recipe');
    const sourceDigest=sha256(JSON.stringify([snapshot.digest,plan.tools]));
    const projectPlan={...plan,...project,snapshot:undefined,sourceDigest,project:{...snapshot,mode:recipe?'recipe':'inferred'}};
    const result=build(target,{...options,trust:true,projectPlan});
    return {...result,project:projectPlan.project};
  }finally{rmSync(temp,{recursive:true,force:true});}
}
