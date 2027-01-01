import {execFileSync} from 'node:child_process';
import {appendFileSync,readFileSync,mkdtempSync,rmSync,writeFileSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';

const sources={
  tailwind:['tailwindlabs/tailwindcss','b24457a9f4101f20a3c3ab8df39debe87564fe8a','ts'],
  algorithms:['trekhleb/javascript-algorithms','85293e3e2b88f4d2ce330d956b139cf628aa1e82','js'],
  boltons:['mahmoud/boltons','d31d821d56c8f7756af9c30a864077f2e5855321','python'],
  rails:['rails/rails','3235827585d87661942c91bc81f64f56d710f0b2','ruby'],
  slugify:['sindresorhus/slugify','99b35c2b0d6ccfad2b96ba9ce6997c6365b9a4b7','js'],
};
const cli=fileURLToPath(new URL('../bin/rsprout.mjs',import.meta.url));
function report(s){
  console.log(s);
  if(process.env.GITHUB_STEP_SUMMARY)appendFileSync(process.env.GITHUB_STEP_SUMMARY,s+'\n');
}
function check(key){
  const cwd=mkdtempSync(join(tmpdir(),'sprout-'));
  try{
    const [repo,ref,language]=sources[key]??[];
    let args;
    if(key==='python-dependency'){
      const src=join(cwd,'example');mkdirSync(src);
      writeFileSync(join(src,'words.py'),'import idna\ndef to_ascii(text: str):\n    return idna.encode(text.strip().replace(" ","-").replace("_","-")).decode("ascii")\n');
      writeFileSync(join(src,'requirements.txt'),'idna==3.10\n');
      const git=(...a)=>execFileSync('git',['-c','user.name=Demo','-c','user.email=test@example.invalid',...a],{cwd:src});
      git('init','-q');git('add','.');git('commit','-qm','fixture');
      args=['auto',src];
    }else{
      assert(repo,'Unknown benchmark');
      args=['https://github.com/'+repo];
      if(!process.argv.includes('--head'))args.push('--ref',ref);
    }
    const output=execFileSync(process.execPath,[cli,...args],{cwd,encoding:'utf8',timeout:720000});
    const r=JSON.parse(output);
    const plan=JSON.parse(readFileSync(join(r.out,'manifest.json')));
    const info=JSON.parse(readFileSync(join(r.out,'report.json')));
    if(r.mode!=='auto'){
      console.error(r.reason,info.skipped.slice(-12));
      throw Error('Index-only fallback cannot pass this benchmark');
    }
    assert.ok(plan.tools.length>0 && plan.tools.every(t=>t.isolated&&t.image));
    assert.ok(plan.tools.some(t=>t.language===(language||'python')));
    assert.equal(r.checks,r.automation.upstream+r.automation.generated);
    assert.ok(r.automation.generated>0);
    assert.ok(existsConfig(r));
    if(key==='slugify')assert.ok(r.automation.dependencies.js.requested>=2);
    if(key==='python-dependency')assert.equal(r.automation.dependencies.python.versions.idna,'3.10');
    const label=repo?'['+repo+'](https://github.com/'+repo+'/tree/'+r.revision+')':key;
    report('### '+label);
    report('Discovered '+r.automation.candidates+' candidates, tried '+r.automation.attempted+' and verified **'+r.tools.length+' tools**.');
    report('Upstream checks **'+r.automation.upstream+'** · Generated regression checks **'+r.automation.generated+'** · MCP calls **'+r.checks+'**');
    report('Tools · '+r.tools.join(', '));
    console.log('Runtime packages',JSON.stringify(r.automation.dependencies).slice(0,1500));
    const first=plan.tools[0];
    const sample=Object.fromEntries(first.params.map((name,i)=>[name,first.examples[0].args[i]]));
    const invocation=execFileSync(process.execPath,[r.server,'--call',first.name,JSON.stringify(sample)],{cwd,encoding:'utf8'});
    assert.deepEqual(JSON.parse(invocation).value,first.examples[0].expected);
  }finally{rmSync(cwd,{force:true,recursive:true});}
}
function existsConfig(r){
  return Object.values(JSON.parse(readFileSync(r.config)).mcpServers)[0].args[0]===r.server;
}
const key=process.argv[2];
if(key)check(key);
else for(const name of [...Object.keys(sources),'python-dependency'])check(name);
