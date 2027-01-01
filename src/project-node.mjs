import { readFileSync, existsSync, statSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
const {file,exported,batch}=JSON.parse(readFileSync(0,'utf8'));
const root = process.cwd()+sep;
const internal=url=>url.startsWith('file:') && fileURLToPath(url).startsWith(root);

// Respect real JS files, then follow common TS source conventions for local imports.
registerHooks({
  resolve(spec,ctx,next) {
    try {return next(spec,ctx);}
    catch(err) {
      if(!/^\.\.?\//.test(spec) || !ctx.parentURL || !internal(ctx.parentURL)) throw err;
      const url=new URL(spec,ctx.parentURL);
      if(!internal(url.href)) throw err;
      const base=fileURLToPath(url);
      for(const file of [base.replace(/\.([cm]?)js$/,'.$1ts'),base+'.ts',base+'.js',base+'/index.ts',base+'/index.js']) {
        if(existsSync(file) && statSync(file).isFile()) return {url:pathToFileURL(file).href,shortCircuit:true};
      }
      throw err;
    }
  },
  load(url,ctx,next) {
    if(internal(url) && /\.(m?ts)$/.test(url)) {
      const source=stripTypeScriptTypes(readFileSync(fileURLToPath(url),'utf8'),{mode:'transform'});
      return {format:'module',source,shortCircuit:true};
    }
    return next(url,ctx);
  }
});
const mod=await import(pathToFileURL(resolve(file)).href);
const receiver=Object.hasOwn(mod,exported)?mod:mod.default;
if(!receiver || !Object.hasOwn(receiver,exported) || typeof receiver[exported]!=='function') throw Error('Missing export');
const results=[];
for(const args of batch) results.push(await receiver[exported](...args));
const json=JSON.stringify(results,(_,v)=>{
  if(['function','symbol','undefined','bigint'].includes(typeof v) ||
    (typeof v==='number' && !Number.isFinite(v)) ||
    (v && typeof v==='object' && !Array.isArray(v) && ![Object.prototype,null].includes(Object.getPrototypeOf(v)))) throw Error('Unsupported result');
  return v;
});
process.stdout.write(json);
