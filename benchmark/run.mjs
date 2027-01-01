import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildProject } from '../src/project.mjs';

if (process.argv[2] !== '--trust-project') {
  throw Error('Review the pinned code and use --trust-project in a disposable environment.');
}

const targets = [
  {
    repository: 'https://github.com/tailwindlabs/tailwindcss',
    ref: 'b24457a9f4101f20a3c3ab8df39debe87564fe8a',
    language: 'ts', only: 'segment',
  },
  {
    repository: 'https://github.com/trekhleb/javascript-algorithms',
    ref: '85293e3e2b88f4d2ce330d956b139cf628aa1e82',
    language: 'js',
    only: 'dpLongestIncreasingSubsequence,dpMaximumSubarray,dpRainTerraces,hammingDistance,interpolationSearch,isPalindrome,levenshteinDistance,longestCommonSubsequence,longestCommonSubstring,regularExpressionMatching',
  },
];
for (const name of ['vscode','excalidraw','date-fns','django','boltons','rails','lodash']) {
  const recipe = fileURLToPath(new URL('../recipes/'+name+'.json',import.meta.url));
  const { repository, revision } = JSON.parse(readFileSync(recipe,'utf8'));
  targets.push({repository,ref:revision,recipe});
}

function report(row) {
  console.log(row);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY,row+'\n');
}
report('## Complete Git checkouts · selected MCP tools\n');
report('| Repository | Cases from | Files | MiB | Tools | MCP checks | Seconds | Outcome |');
report('| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |');
let passed=0, tools=0, checks=0, files=0;
for (const {repository,...options} of targets) {
  const temp=mkdtempSync(join(tmpdir(),'rsprout-benchmark-'));
  const start=Date.now();
  const seconds=()=>((Date.now()-start)/1000).toFixed(1);
  const label=repository.slice('https://github.com/'.length);
  const prefix='| ['+label+']('+repository+'/tree/'+options.ref+') | '+(options.recipe?'Recipe':'Upstream tests')+' | ';
  try {
    const result=buildProject(repository,{...options,trustProject:true,out:join(temp,'server')});
    const {count,bytes}=result.project;
    report(prefix+[count,(bytes/1048576).toFixed(1),result.tools.length,result.checks,seconds(),'Pass'].join(' | ')+' |');
    passed++;
    tools+=result.tools.length;
    checks+=result.checks;
    files+=count;
  } catch (err) {
    const reason=err.message.replace(/[^\w .,():/-]/g,' ').slice(0,240);
    report(prefix+'— | — | — | — | '+seconds()+' | Failed · '+reason+' |');
    process.exitCode=1;
  } finally {
    rmSync(temp,{recursive:true,force:true});
  }
}
report('\n**'+passed+'/'+targets.length+' passed** · '+files+' files · '+tools+' tools · '+checks+' MCP checks in successful builds.');
report('\nThese checks cover selected functions. Each checkout is discarded after verification.');
