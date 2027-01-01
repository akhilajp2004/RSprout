import { runWorker } from './worker-input.mjs';
import { fileURLToPath } from 'node:url';
import { stripTypeScriptTypes } from 'node:module';
import { posix } from 'node:path';
import { parse } from '../vendor/acorn.mjs';
import { extractAssertions } from './assertions.mjs';

const testName = /(?:^|\/)(?:__tests?__|tests?|specs?)\/|(?:^|[./])(?:spec|test)\.[cm]?[jt]s$/;
const functionTypes = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);
const forbidden = new Set(['prototype', '__proto__', 'constructor', 'eval', 'Function', 'globalThis',
  'import', 'process', 'require', 'module', 'arguments', 'this', 'WebAssembly', 'random']);
const builtins = new Set(('Math Array String Number Boolean RegExp JSON Set Map Object Infinity NaN ' +
  'undefined parseFloat parseInt isFinite isNaN Error RangeError TypeError encodeURIComponent decodeURIComponent').split(' '));
const identifier = value => /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(value) && !forbidden.has(value);
function fail(reason) { throw new Error(reason); }
const label = node => node?.name ?? node?.value;
function member(node) {
  return node?.type === 'MemberExpression' && !node.computed
    ? member(node.object) + '.' + node.property.name : node?.name;
}
export function exportedFunctions(source) {
  const tree = parse(source, {ecmaVersion:'latest', sourceType:'module', locations:true});
  const byName = new Map(), constants = new Map(), bindings = new Set(), exports = new Map();
  const add = (name, node) => exports.set(name, exports.has(name) ? null : node);
  for (const statement of tree.body) {
    const item = statement.declaration || statement;
    if (item.type === 'FunctionDeclaration' && item.id) {
      bindings.add(item.id.name);
      byName.set(item.id.name, item);
      if (statement.type === 'ExportNamedDeclaration') add(item.id.name, item);
    } else if (item.type === 'VariableDeclaration') {
      for (const decl of item.declarations) {
        const name = decl.id.name;
        if (!name) continue;
        bindings.add(name);
        if (item.kind !== 'const') continue;
        if (functionTypes.has(decl.init?.type)) {
          byName.set(name, decl.init);
          if (statement.type === 'ExportNamedDeclaration') add(name, decl.init);
        }
        if (decl.init?.type === 'Literal' && !decl.init.regex && !decl.init.bigint &&
            decl.init.end - decl.init.start <= 1024 && identifier(name)) {
          constants.set(name, source.slice(decl.init.start, decl.init.end));
        }
      }
    } else if (item.type === 'ImportDeclaration') {
      for (const spec of item.specifiers) bindings.add(spec.local.name);
    } else if (item.type === 'ClassDeclaration') bindings.add(item.id?.name);
    if (statement.type === 'ExportDefaultDeclaration') add('default', item);
    if (statement.type === 'ExportNamedDeclaration' && !statement.source) {
      for (const spec of statement.specifiers) add(label(spec.exported), spec.local);
    }
    const expr = statement.expression;
    if (expr?.type === 'AssignmentExpression' && expr.operator === '=') {
      const target = member(expr.left);
      if (target === 'module.exports') {
        if (expr.right.type === 'ObjectExpression') {
          for (const property of expr.right.properties) {
            if (!property.method && !property.computed && property.kind === 'init') add(label(property.key), property.value);
          }
        } else add('default', expr.right);
      } else if (/^(module\.)?exports\.\w+$/.test(target)) add(target.split('.').pop(), expr.right);
    }
  }
  return {byName, constants, bindings, exports};
}

// Conservative eligibility filter. Execution still requires operator trust.
function standalone(source, mod, file, exported) {
  let fn = mod.exports.get(exported);
  const alias = fn?.type === 'Identifier' ? fn.name : undefined;
  if (alias) fn = mod.byName.get(alias);
  if (!functionTypes.has(fn?.type)) fail('unsupported export');
  const name = exported === 'default' ? fn.id?.name ?? alias ?? posix.parse(file).name : exported;
  const params = fn.params.map(node => node.name);
  if (fn.end - fn.start > 16384 || fn.params.some(p => p.type !== 'Identifier')) fail('complex function or parameters');
  const references = new Set(), prelude = [];
  let size = 0;
  function visit(node, depth = 0, declared = new Set()) {
    if (!node?.type) return;
    if (++size > 2500 || depth > 90) fail('function too complex');
    if (node.type === 'BlockStatement' || node.type.startsWith('For')) declared = new Set(declared);
    if (functionTypes.has(node.type)) {
      if (node.type === 'FunctionDeclaration' && node.id) declared.add(node.id.name);
      declared = new Set(declared);
      if (node.async || node.generator || node.params.some(p => p.type !== 'Identifier')) fail('unsupported callback');
      if (node.id) declared.add(node.id.name);
      for (const param of node.params) declared.add(param.name);
    }
    switch (node.type) {
      case 'ImportExpression': case 'ThisExpression': case 'MetaProperty': case 'Super':
      case 'ClassExpression': case 'ClassDeclaration': case 'WithStatement': case 'DebuggerStatement':
      case 'TaggedTemplateExpression': case 'AwaitExpression': case 'YieldExpression':
        fail('unsupported operation');
        break;
      case 'VariableDeclarator':
        if (node.id.type !== 'Identifier') fail('complex binding');
        declared.add(node.id.name);
        break;
      case 'MemberExpression':
        if (forbidden.has(label(node.property))) fail('unsupported property');
        visit(node.object, depth + 1, declared);
        if (node.computed) visit(node.property, depth + 1, declared);
        return;
      case 'Property':
        if (node.kind !== 'init' || forbidden.has(label(node.key))) fail('unsupported property');
        if (node.computed) visit(node.key, depth + 1, declared);
        visit(node.value, depth + 1, declared);
        return;
      case 'Identifier':
        if (forbidden.has(node.name)) fail('unsupported identifier');
        if (!declared.has(node.name)) references.add(node.name);
        return;
    }
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) child.forEach(item => visit(item, depth + 1, declared));
      else if (typeof child === 'object') visit(child, depth + 1, declared);
    }
  }
  visit(fn);
  for (const ref of references) {
    if (mod.constants.has(ref)) prelude.push('const ' + ref + '=' + mod.constants.get(ref) + ';');
    else if (!builtins.has(ref) || mod.bindings.has(ref)) fail('depends on external binding ' + ref);
  }
  const body = source.slice(fn.start, fn.end);
  const code = prelude.length ? '(()=>{' + prelude.join('\n') + 'return (' + body + ');})()' : body;
  return {name, exported, file, line:fn.loc.start.line, params, code, language:'js'};
}

const typed = path => /\.[cm]?ts$/.test(path);
const javascript = path => /\.[cm]?[jt]s$/.test(path);
const sourceText = (path, text) => typed(path) ? stripTypeScriptTypes(text,{mode:'strip'}) : text;
function link(files,file,from) {
  const base = posix.join(posix.dirname(file),from);
  const choices = ['', '.js','.mjs','.cjs','.ts','.mts','.cts','/index.js','/index.mjs','/index.cjs','/index.ts','/index.mts','/index.cts'].map(ext=>base+ext);
  if(typed(file)) choices.push(base.replace(/\.([cm]?)js$/,'.$1ts'));
  return choices.find(key=>javascript(key) && files.has(key));
}

function nativeExport(mod,file,exported) {
  let fn = mod.exports.get(exported);
  const alias = fn?.type === 'Identifier' ? fn.name : undefined;
  if (alias) fn = mod.byName.get(alias);
  if (!functionTypes.has(fn?.type) || fn.generator || fn.params.some(p=>p.type!=='Identifier')) fail('unsupported project signature');
  const name = exported === 'default' ? fn.id?.name ?? alias ?? posix.parse(file).name : exported;
  return {name,exported,file,line:fn.loc.start.line,params:fn.params.map(p=>p.name),native:true};
}
export function jsCandidates(files, skipped, native) {
  const groups = new Map(), candidates = [];
  for (const [file, text] of files) {
    if (!javascript(file) || !testName.test(file)) continue;
    let cases;
    try { cases = extractAssertions(sourceText(file,text)); }
    catch { skipped.push({file, reason:'unsupported test syntax'}); continue; }
    if (!cases.length) skipped.push({file, reason:'no direct supported literal assertions'});
    for (const {from, exported, args, expected, line} of cases) {
      const path = link(files,file,from);
      if (!path) { skipped.push({file, reason:'cannot resolve relative test import'}); continue; }
      if (!groups.has(path)) groups.set(path, new Map());
      const group = groups.get(path);
      if (!group.has(exported)) group.set(exported, []);
      const entries = group.get(exported);
      if (entries.length < 49) entries.push({args, expected, file, line});
    }
  }
  for (const [file, group] of groups) {
    const source = files.get(file);
    let mod;
    try { mod = exportedFunctions(sourceText(file,source)); }
    catch { skipped.push({file,reason:'unsupported module syntax'}); continue; }
    for (const [exported, examples] of group) {
      try {
        const item = native ? nativeExport(mod,file,exported) : standalone(sourceText(file,source), mod, file, exported);
        item.language = typed(file) ? 'ts' : 'js';
        candidates.push({...item,examples});
      } catch (e) { skipped.push({file, reason:exported + ' / ' + e.message}); }
    }
  }
  return candidates;
}

export function discover({files}, {language='auto',native=false} = {}) {
  const skipped = [];
  let candidates = language === 'python' ? [] : jsCandidates(files, skipped, native).filter(t=>language==='auto'||language===t.language);
  const python = [...files].filter(([key]) => key.endsWith('.py'));
  if (['auto','python'].includes(language) && python.length) {
    const result = runWorker('python3', ['-I','-S',fileURLToPath(new URL('python_scan.py',import.meta.url))], {
      input:JSON.stringify(python), encoding:'utf8', timeout:30000, killSignal:'SIGKILL',
      maxBuffer:32*1024*1024, env:{PATH:process.env.PATH,LANG:'en_US.UTF-8'},
    });
    if (result.status !== 0) fail('Python scan failed. Install Python 3.9+, narrow --subdir or select --language js.');
    const detail = JSON.parse(result.stdout);
    candidates = candidates.concat(detail.candidates.map(item => (native ? {...item, code:undefined, native:true, language:'python'} : {...item, language:'python'})));
    for (const skip of detail.skipped) skipped.push(skip);
  }
  const seen = new Set(), ambiguous = new Set();
  for (const {name} of candidates) {
    if (seen.has(name)) ambiguous.add(name);
    seen.add(name);
  }
  candidates = candidates.filter(({name,params,examples,file}) => {
    let reason;
    if (ambiguous.has(name)) reason = 'ambiguous tool name, narrow --subdir';
    else if (!identifier(name) || !params.every(identifier) || params.length > 16 ||
        new Set(params).size !== params.length) reason = 'unsupported tool name or parameters';
    else if (!examples.length || examples.length > 48 || examples.some(ex => ex.args.length !== params.length)) {
      reason = 'expected 1–48 fixed-arity examples';
    }
    if (reason) skipped.push({file,reason:name + ' / ' + reason});
    return !reason;
  }).sort((a,b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  return {candidates, skipped};
}
