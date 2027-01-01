import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { realpathSync, mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync, appendFileSync } from 'node:fs';
import { inspect, build, loadBundle } from '../src/build.mjs';
import { verify } from '../src/verify.mjs';

const path = file => fileURLToPath(new URL('../' + file,import.meta.url));
const bin = path('bin/rsprout.mjs');
const run = (args,input) => spawnSync(process.execPath,args,{encoding:'utf8',input,timeout:30000});
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(),'rsprout-cases-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const root = join(dir,'project');
  mkdirSync(root);
  const write = (file,data) => writeFileSync(join(root,file),data);
  function version(body,tests) {
    write('distance.js','export const distance = (a,b) => ' + body + ';');
    write('distance.test.js',"import {distance} from './distance';\n" + tests);
  }
  version('Math.abs(a-b)','expect(distance(2,5)).toBe(3);');
  return {dir,root,write,version};
}
const call = (name,args,id=1) => ({
  jsonrpc:'2.0',id,method:'tools/call',params:{name,arguments:args,_meta:{
    'io.modelcontextprotocol/protocolVersion':'2026-07-28',
    'io.modelcontextprotocol/clientCapabilities':{},
  }},
});
const send = requests => requests.map(request=>JSON.stringify(request)).join('\n')+'\n';

test('scan and trust gate, selection, lock and direct MCP launch',t=>{
  const {dir,root,write} = fixture(t);
  const out = join(dir,'out');
  const scan = run([bin,'scan',root]);
  assert.equal(scan.status,0,scan.stderr);
  const {tools,sourceDigest} = JSON.parse(scan.stdout);
  assert.equal(tools[0].examples,1);
  assert.equal(tools[0].code,undefined);
  assert.match(run([bin,'build',root,'--out',out]).stderr,/--trust/);
  assert.match(run([bin,'serve',root,'--trust']).stderr,/--lock/);
  const args = [bin,'serve',root,'--lock',sourceDigest,'--only','distance','--trust'];
  const request = send([call('distance',{a:1,b:13}),call('distance',{a:1,b:false},2),call('fake',{},3)]);
  const server = run(args,request);
  assert.equal(server.status,0,server.stderr);
  const [good,bad,unknown] = server.stdout.trim().split('\n').map(line=>JSON.parse(line));
  assert.equal(good.result.structuredContent.value,12);
  assert.equal(bad.result.isError,true);
  assert.equal(unknown.error.code,-32602);
  write('extra.js','export const identity = x => x;');
  const changed = run(args,request);
  assert.notEqual(changed.status,0);
  assert.match(changed.stderr,/differs/);
  assert.equal(changed.stdout,'');
  assert.ok(!existsSync(out));
});

test('one wrong assertion excludes a whole tool, with explicit selections failing closed',t=>{
  const {dir,root,write} = fixture(t);
  write('bad.js','export const bad = n => n;');
  write('bad.test.js',"import {bad} from './bad'; expect(bad(2)).toBe(2); expect(bad(4)).toBe(5);");
  const out = join(dir,'out');
  assert.throws(()=>build(root,{trust:true,out,only:'bad'}),/Result mismatch/);
  assert.throws(()=>build(root,{trust:true,out,only:'missing'}),/Unavailable/);
  assert.throws(()=>build(root,{trust:true,out,only:'distance',minTests:2}),/too few/);
  assert.ok(!existsSync(out));
  const result = build(root,{trust:true,out});
  assert.deepEqual(result.tools,['distance']);
  assert.equal(result.skipped,1);
  assert.match(readFileSync(result.report,'utf8'),/bad.test.js/);
  assert.throws(()=>build(root,{trust:true,out}),/exists/);
  const cfg = run([result.server,'--config']);
  assert.equal(Object.values(JSON.parse(cfg.stdout).mcpServers)[0].args[0],realpathSync(result.server));
  const verification = run([bin,'verify',out,'--trust']);
  assert.deepEqual(JSON.parse(verification.stdout),{checks:1,baselineChecks:0});
  appendFileSync(join(out,'manifest.json'),' ');
  assert.throws(()=>loadBundle(out),/mismatch/);
  assert.match(run([result.server],send([call('distance',{a:1,b:2})])).stderr,/Manifest changed/);
});

test('baseline rejects tests rewritten around a regression, removals, renames and unreviewed additions',t=>{
  const {dir,root,version,write} = fixture(t);
  const baseline = join(dir,'v1');
  build(root,{out:baseline,trust:true});
  const out = join(dir,'v2');
  const next = {out,trust:true,baseline};
  version('a-b','expect(distance(2,5)).toBe(-3);');
  assert.equal(build(root,{out:join(dir,'without-baseline'),trust:true}).checks,1);
  assert.throws(()=>build(root,next),/Regression.*distance/);
  write('distance.js','export const distance = (x,y) => Math.abs(x-y);');
  assert.throws(()=>build(root,next),/Parameter change/);
  write('distance.test.js','');
  assert.throws(()=>build(root,next),/Missing baseline/);
  version('Math.abs(b-a)','expect(distance(9,2)).toBe(7);');
  write('extra.js','export const double = n => n*2;');
  write('extra.test.js',"import {double} from './extra'; expect(double(2)).toBe(4);");
  assert.throws(()=>build(root,next),/--allow-new/);
  assert.ok(!existsSync(out));
  const upgraded = build(root,{...next,allowNew:true});
  assert.equal(upgraded.checks,2);
  assert.equal(upgraded.baselineChecks,1);
  assert.equal(loadBundle(out).data.baselineDigest,loadBundle(baseline).digest);
  version('a-b','expect(distance(9,2)).toBe(7);');
  assert.throws(()=>build(root,{baseline:out,trust:true,out:join(dir,'v3')}),/Regression/);
});

test('one bundle serves both languages and drops unrelated module bodies',t=>{
  const {dir,root,write} = fixture(t);
  write('friendly.py', 'raise RuntimeError("never import me")\ndef title(text: str):\n    """\n    >>> title("my tools")\n    \'My Tools\'\n    """\n    return text.title()\n');
  const out = join(dir,'mixed');
  const result = build(root,{out,trust:true});
  assert.deepEqual(result.tools,['distance','title']);
  assert.doesNotMatch(readFileSync(join(out,'manifest.json'),'utf8'),/never import me/);
  const reply = run([result.server],send([call('title',{text:'new value'})]));
  assert.equal(JSON.parse(reply.stdout).result.structuredContent.value,'New Value');
  const altered = loadBundle(out).data;
  altered.tools[0].examples[0].expected = 111;
  assert.throws(()=>verify(out,altered),/differs/);
});

test('the two pinned source samples retain their original identities and examples',()=>{
  const a = inspect(path('examples/javascript-algorithms'));
  assert.equal(a.tools.length,10);
  assert.equal(a.tools.reduce((s,t)=>s+t.examples.length,0),119);
  assert.equal(a.revision,'85293e3e2b88f4d2ce330d956b139cf628aa1e82');
  const b = inspect(path('examples/python-upstream'));
  assert.equal(b.revision,'d31d821d56c8f7756af9c30a864077f2e5855321');
  assert.equal(b.tools.find(t=>t.name==='under2camel').examples[0].expected,'ComplexTokenizer');
});

test('a nested local output does not get scanned on the next build',t=>{
  const {root} = fixture(t);
  const first=inspect(root);
  build(root,{out:join(root,'generated','example'),trust:true});
  const second=inspect(root,{lock:first.sourceDigest});
  assert.equal(second.sourceFiles,first.sourceFiles);
  assert.deepEqual(second.tools,first.tools);
});
