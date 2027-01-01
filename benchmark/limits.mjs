import {build} from '../src/build.mjs';
import {mkdtempSync,writeFileSync,rmSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';

const dir=mkdtempSync(join(tmpdir(),'rsprout-load-'));
const src=join(dir,'input');
mkdirSync(src);
try {
  const add=(i,n)=>{
    writeFileSync(join(src,'f'+i+'.ts'),'export const f'+i+' = (x:number):number=>x+'+i+';');
    writeFileSync(join(src,'f'+i+'.test.ts'),"import { f"+i+" } from './f"+i+"';\n"+
      Array.from({length:n},(_,j)=>'expect(f'+i+'('+j+')).toBe('+(i+j)+');').join('\n'));
  };
  for(let i=0;i<64;i++) add(i,8);
  const start=Date.now();
  const pass=build(src,{out:join(dir,'max'),trust:true});
  assert.equal(pass.tools.length,64);
  assert.equal(pass.checks,512);
  console.log('64 tools and 512 MCP checks passed in '+(Date.now()-start)+' ms');
  add(0,9);
  assert.throws(()=>build(src,{out:join(dir,'over'),trust:true}),/512/);
  add(64,1);
  assert.throws(()=>build(src,{out:join(dir,'overflow'),trust:true}),/64 tools/);
  console.log('513 cases and 65 tools were rejected as expected');
} finally {rmSync(dir,{recursive:true,force:true});}
