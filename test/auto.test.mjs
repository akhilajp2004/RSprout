import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {select} from '../src/select.mjs';
import {automatic,qualify} from '../src/auto.mjs';
import {specs} from '../src/dependencies.mjs';

function temp(t){
  const dir=mkdtempSync(join(tmpdir(),'sprout case '));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return dir;
}
test('discovers public functions in four languages without importing source',()=>{
  const files=new Map([
    ['src/math.ts','throw Error("not loaded"); export function sum(x:number, y:number){return x+y}'],
    ['src/math.test.ts',"import {sum} from './math.js'; expect(sum(1,2)).toBe(3);"],
    ['index.js','export default function slugify(text,options){return text.toLowerCase()}'],
    ['src/util.py','from .other import helper\ndef to_upper(text: str):\n    return helper(text)'],
    ['lib/util.rb','class String\n  def squish\n    strip\n  end\nend'],
    ['scripts/demo.js','export function demo(s){return s}'],
    ['delete.js','export function deleteFile(file){return file}']
  ]);
  const found=select(files,[]);
  assert.equal(found[0].name,'sum');
  assert.equal(found[0].examples[0].expected,3);
  assert.deepEqual(found.map(t=>t.language).sort(),['js','python','ruby','ts']);
  assert.deepEqual(found.find(t=>t.name==='slugify').params,['text']);
  assert.equal(found.find(t=>t.name==='to_upper').base,'src');
});
const item={name:'upper',params:['text'],language:'js',examples:[]};
const upper=(_,batch)=>batch.map(([v])=>v.toUpperCase());
test('generates distinct regression cases and labels the evidence',()=>{
  const tool=qualify(item,'','image',upper);
  assert.equal(tool.isolated,true);
  assert.equal(tool.verification,'generated');
  assert.equal(tool.examples[0].expected,'HELLO WORLD');
  assert.ok(tool.examples.length>=2);
});
test('never rewrites a failed upstream expectation as generated evidence',()=>{
  const tool={...item,examples:[{args:['Hi'],expected:'wrong'}]};
  assert.throws(()=>qualify(tool,'','image',upper),/Upstream/);
  tool.examples[0].expected='HI';
  assert.equal(qualify(tool,'','image',upper).verification,'upstream+generated');
});
test('rejects unstable or constant output without upstream evidence',()=>{
  let n=0;
  assert.throws(()=>qualify(item,'','image',()=>[++n]),/Unstable/);
  assert.throws(()=>qualify(item,'','image',(_,batch)=>batch.map(()=>null)),/distinct/);
});
test('only selects direct registry specs and ignores scripts, links and pip flags',t=>{
  const root=temp(t);
  writeFileSync(join(root,'package.json'),JSON.stringify({scripts:{postinstall:'exit 1'},
    dependencies:{foo:'^1.0.1',skip:'git+https://example.org/x',alt:'file:../',bar:'workspace:*'}}));
  writeFileSync(join(root,'requirements.txt'),'--index-url https://example.org\npackaging==24.2\nfoo @ https://example.org\n');
  assert.deepEqual(specs(root,'js'),[['foo','^1.0.1']]);
  assert.deepEqual(specs(root,'python'),['packaging==24.2']);
  writeFileSync(join(root,'pyproject.toml'),'[project]\ndependencies = ["idna>=3", "foo @ file:///other"]\n');
  assert.deepEqual(specs(root,'python'),['idna>=3']);
});
test('auto pins HEAD and builds a working index without executing repository scripts',t=>{
  const dir=temp(t),out=join(dir,'server');
  const git=(...args)=>execFileSync('git',['-c','user.name=Example','-c','user.email=nobody@example.invalid',...args],{cwd:dir,encoding:'utf8'}).trim();
  git('init','-q','--template=');
  writeFileSync(join(dir,'README.md'),'# Sample\nRead about penguins here');
  writeFileSync(join(dir,'index.js'),'throw Error("no exports")');
  git('add','.');git('commit','-qm','test');
  const r=automatic(dir,{out});
  assert.equal(r.revision,git('rev-parse','HEAD'));
  assert.equal(r.mode,'index-only');
  assert.equal(r.checks,6);
  const json=JSON.parse(readFileSync(r.config,'utf8'));
  assert.deepEqual(Object.values(json.mcpServers)[0].args,[r.server]);
  const call=JSON.parse(execFileSync(process.execPath,[r.server,'--call','search_docs','{"query":"penguin"}'],{encoding:'utf8'}));
  assert.match(call.value[0],/penguins/);
  assert.throws(()=>automatic(dir,{out}),/fresh/);
  const second=join(dir,'strict');
  assert.throws(()=>automatic(dir,{out:second,requireCode:true}),/Docker|No compatible/);
  assert.equal(existsSync(second),false);
});
test('rejects unsupported URLs and unpinned refs supplied as exact revisions',()=>{
  assert.throws(()=>automatic('http://example.com/no'),/github.com/);
  assert.throws(()=>automatic('https://github.com/example/sample',{ref:'main'}),/40-character/);
});

test('uses the shortest verified call shape for optional trailing parameters',()=>{
  const candidate={...item,params:['text','options'],examples:[
    {args:['hello'],expected:'HELLO'},
    {args:['test',{}],expected:'TEST'}
  ]};
  const tool=qualify(candidate,'','image',upper);
  assert.deepEqual(tool.params,['text']);
  assert.ok(tool.examples.every(e=>e.args.length===1));
  candidate.examples[1].expected='wrong';
  assert.throws(()=>qualify(candidate,'','image',upper),/Upstream/);
});
