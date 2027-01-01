import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir,devNull } from 'node:os';
import { join,dirname } from 'node:path';
import { execFileSync,spawnSync } from 'node:child_process';
import { buildProject } from '../src/project.mjs';
import { build,inspect,loadBundle } from '../src/build.mjs';
import { defineTool } from '../src/runtime.mjs';
import { verify } from '../src/verify.mjs';

const root=dir=>join(dir,'repo');
function setup(t,files) {
  const dir=mkdtempSync(join(tmpdir(),'rsprout modules ')),src=root(dir);
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  for(const [path,text] of Object.entries(files)){
    const filename=join(src,path);mkdirSync(dirname(filename),{recursive:true});writeFileSync(filename,text);
  }
  const git=(...args)=>execFileSync('git',['-c','user.name=Example','-c','user.email=test@example.invalid',...args],{
    cwd:src,encoding:'utf8',env:{HOME:dir,PATH:process.env.PATH,GIT_CONFIG_GLOBAL:devNull,GIT_CONFIG_NOSYSTEM:'1'}
  }).trim();
  git('init','-q','--template=');git('add','.');git('commit','-qm','example');
  const ref=git('rev-parse','HEAD'),out=join(dir,'out');
  const run=options=>buildProject(src,{ref,out,trustProject:true,...options});
  const recipe=tools=>{const path=join(dir,'recipe.json');writeFileSync(path,JSON.stringify({revision:ref,tools}));return path;};
  return {src,dir,run,out,recipe,ref};
}

test('standalone TypeScript uses original test lines without loading modules',t=>{
  const {src,out}=setup(t,{
    'roll.ts':'throw Error("skip top-level");\nexport function roll(n: number): number {return n + 1}',
    'roll.test.ts':"import { roll } from './roll.js';\nexpect(roll(2)).toBe(3);"
  });
  const result=inspect(src,{language:'ts'});
  assert.equal(result.tools[0].line,2);
  assert.equal(result.tools[0].examples[0].line,2);
  assert.equal(inspect(src,{language:'js'}).tools.length,0);
  assert.equal(build(src,{out,trust:true,only:'roll'}).checks,1);
});

test('project mode imports TS helpers and awaits async calls at the selected revision',t=>{
  const {src,out,run}=setup(t,{
    'helper.ts':'export const fee: number = 3',
    'total.ts':"import {fee} from './helper.js'; export async function total(cost: number) {return fee + cost}",
    'total.test.ts':"import {total} from './total'; test('total',async()=>{expect(await total(4)).toBe(7)})"
  });
  assert.equal(inspect(src).tools.length,0);
  assert.equal(inspect(src,{native:true}).tools.length,1);
  writeFileSync(join(src,'helper.ts'),'throw Error("dirty checkout");');
  writeFileSync(join(src,'.env'),'never copy');
  const result=run({only:'total'});
  assert.equal(result.checks,1);
  assert.equal(result.project.count,3);
  assert.ok(!existsSync(join(out,'project','.env')));
  assert.ok(!existsSync(join(out,'project','.git')));
  const {data}=loadBundle(out);
  assert.equal(defineTool(data.tools[0]).annotations,undefined);
  rmSync(src,{recursive:true});
  assert.equal(verify(out,data).checks,1);
  writeFileSync(join(out,'project','helper.ts'),'export const fee = 1;');
  const check=spawnSync(process.execPath,[join(out,'server.mjs'),'--list'],{encoding:'utf8'});
  assert.notEqual(check.status,0);assert.match(check.stderr,/Project files changed/);
});

test('recipe uses native JS, Python package imports, and Ruby methods across files',t=>{
  const {run,recipe,out}=setup(t,{
    'calc.cjs':'const fee=require("./fee.cjs"); exports.total = x => fee + x;',
    'fee.cjs':'module.exports=3;',
    'lib/words/__init__.py':'from .helper import tidy',
    'lib/words/helper.py':'def tidy(text): return text.strip().upper()',
    'lib/tools.rb':"require_relative 'helper'\nmodule Box\n def self.pack(x); x * FACTOR; end\nend",
    'lib/helper.rb':'FACTOR = 4',
    'lib/names.rb':'class String; def label; self.strip.downcase; end; end'
  });
  const result=run({recipe:recipe([
    {name:'total',file:'calc.cjs',exported:'total',params:['x'],cases:[[[4],7]]},
    {name:'tidy',file:'lib/words/__init__.py',base:'lib',exported:'tidy',params:['text'],cases:[[[' a '],'A']]},
    {name:'pack',file:'lib/tools.rb',exported:'Box.pack',params:['x'],cases:[[[3],12]]},
    {name:'label',file:'lib/names.rb',exported:'String#label',params:['text'],cases:[[[' ABC '],'abc']]}
  ])});
  assert.equal(result.checks,4);
  assert.match(readFileSync(join(out,'report.html'),'utf8'),/Recipe case 1/);
  assert.equal(verify(out,loadBundle(out).data).checks,4);
});

test('project consent, selection, path and revision are mandatory',t=>{
  const {run,recipe,out}=setup(t,{'main.js':'module.exports=()=>2'});
  assert.throws(()=>run({trustProject:false}),/trust-project/);
  assert.throws(()=>run({}),/--only/);
  assert.throws(()=>run({ref:'main',only:'missing'}),/exact/);
  assert.throws(()=>run({recipe:recipe([{file:'../outside.js',name:'outside',params:[]}])}),/Bad recipe/);
  assert.ok(!existsSync(out));
});

test('broken dependency or wrong expected result blocks publication',t=>{
  const {run,recipe,out}=setup(t,{'entry.mjs':"import './missing.js';export const f=x=>x;",'bad.mjs':'export function f(x){return x}'});
  for(const file of ['entry.mjs','bad.mjs']){
    const path=recipe([{file,name:'demo',exported:'f',params:['x'],cases:[[[1],2]]}]);
    assert.throws(()=>run({recipe:path}),/Failed demo/);
    assert.ok(!existsSync(out));
  }
});

test('wide mode scans above the previous source file ceiling',t=>{
  const dir=mkdtempSync(join(tmpdir(),'rsprout-wide-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  for(let i=0;i<4001;i++)writeFileSync(join(dir,i+'.ts'),'');
  assert.throws(()=>inspect(dir),/limits/);
  assert.equal(inspect(dir,{wide:true}).sourceFiles,4001);
});
