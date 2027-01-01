import {lstatSync,readFileSync,writeFileSync,renameSync,mkdirSync,chmodSync} from 'node:fs';
import {join} from 'node:path';
import {install} from './isolate.mjs';

function read(root,file) {
  const path=join(root,file), stat=lstatSync(path,{throwIfNoEntry:false});
  if(!stat?.isFile() || stat.size>1024*1024)return '';
  return readFileSync(path,'utf8');
}
const npmName=/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const npmVersion=/^[~^<>=* 0-9][0-9a-zA-Z. *+|~^<>=-]{0,79}$/;
const pythonPackage=/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}(?:\[[a-zA-Z0-9,._-]+\])?(?:\s*(?:[~!><=]=|[><])\s*[\w.*+-]+(?:,\s*(?:[~!><=]=|[><])\s*[\w.*+-]+)*)?$/;
export function specs(root,key){
  if(key==='js'){
    const entries=Object.entries(JSON.parse(read(root,'package.json')||'{}').dependencies??{});
    return entries.filter(([n,v])=>npmName.test(n)&&n.length<=150&&typeof v==='string'&&npmVersion.test(v));
  }
  if(key==='python'){
    const req=read(root,'requirements.txt');
    const section=read(root,'pyproject.toml').split(/^\s*\[project\]\s*$/m)[1]?.split(/^\s*\[[A-Za-z]/m)[0]??'';
    const list=section.match(/^\s*dependencies\s*=\s*\[([\s\S]*?)\]\s*$/m)?.[1]??'';
    const values=list?[...list.matchAll(/["']([^"'\n]+)["']/g)].map(m=>m[1]):req.split(/\r?\n/);
    return values.map(line=>line.split('#')[0].trim()).filter(s=>s.length<=200&&pythonPackage.test(s));
  }
  return [];
}

export function dependencies(root,key,image,workspace){
  const requests=specs(root,key);
  if(!requests.length)return {requested:0};
  if(requests.length>32)throw Error('Over 32 runtime dependencies. Trying self-contained imports only.');
  const dest=join(root,key==='js'?'node_modules':'.rsprout-python');
  if(lstatSync(dest,{throwIfNoEntry:false}))throw Error('Dependency directory already exists');
  const stage=join(workspace,'packages-'+key);
  mkdirSync(stage);if(process.getuid?.()===0)chmodSync(stage,0o777); // private parent, non-root resolver
  if(key==='js'){
    writeFileSync(join(stage,'package.json'),JSON.stringify({private:true,dependencies:Object.fromEntries(requests)}));
    const opts=['--omit=dev','--no-audit','--no-fund','--ignore-scripts','--no-bin-links','--registry=https://registry.npmjs.org/'];
    install(image,stage,['npm','install','--package-lock-only',...opts]);
    const lock=JSON.parse(read(stage,'package-lock.json'));
    const versions={};
    for(const [path,item] of Object.entries(lock.packages)){
      if(!path)continue;
      if(!/^https:\/\/registry\.npmjs\.org\//.test(item.resolved)||!item.integrity||item.link)
        throw Error('Unexpected package origin');
      versions[path]=item.version;
    }
    install(image,stage,['npm','ci',...opts]);
    renameSync(join(stage,'node_modules'),dest);
    return {requested:requests.length,versions};
  }
  install(image,stage,['python3','-I','-m','pip','--isolated','install','--disable-pip-version-check',
    '--no-cache-dir','--only-binary=:all:','--no-compile','--index-url','https://pypi.org/simple',
    '--target=/packages/libs','--report=/packages/resolved.json',...requests]);
  const report=JSON.parse(read(stage,'resolved.json'));
  renameSync(join(stage,'libs'),dest);
  return {requested:requests.length,versions:Object.fromEntries(report.install.map(x=>[x.metadata.name,x.metadata.version]))};
}
