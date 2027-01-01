import { parse } from '../vendor/acorn.mjs';

const equalities = new Set(['equal', 'strictEqual', 'deepEqual', 'deepStrictEqual']);
const matchers = new Set(['toBe', 'toEqual', 'toStrictEqual']);
const wrappers = new Set(['describe', 'test', 'it']);
const forbidden = new Set(['__proto__', 'prototype', 'constructor']);
const globals = ['require', 'assert', 'expect', ...wrappers];

function binding(from, exported) {
  if (/^\.{1,2}\//.test(from)) return { from, exported };
  if (['assert', 'assert/strict', 'node:assert', 'node:assert/strict'].includes(from)) {
    if (exported === 'default' || exported === 'strict') return 'assert';
    if (equalities.has(exported)) return 'assert.' + exported;
  }
  if (from === 'node:test' && exported === 'default') return 'test';
  if (from === 'expect' && exported === 'default') return 'expect';
  if (['@jest/globals', 'vitest', 'node:test', 'expect'].includes(from) &&
      (wrappers.has(exported) || exported === 'expect' || exported === 'assert')) return exported;
  return null;
}

const keyName = key => key.type === 'Identifier' ? key.name : String(key.value);
const member = node => node?.type === 'MemberExpression' && !node.computed && !node.optional;
const direct = node => node?.type === 'CallExpression' && !node.optional;
const resolve = (node, env) => node?.type === 'Identifier' ? env.get(node.name) : null;

// Undefined means non-literal. Preserve null, false, zero and the empty string.
function literal(node, env, depth = 0) {
  if (!node || depth > 60) return;
  if (node.type === 'Identifier') return env.get(node.name)?.scalar;
  if (node.type === 'Literal') {
    const value = node.value;
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
    if (Number.isFinite(value) && (!Number.isInteger(value) || Number.isSafeInteger(value))) return value;
  }
  if (node.type === 'TemplateLiteral' && !node.expressions.length) return node.quasis[0].value.cooked;
  if (node.type === 'UnaryExpression' && node.operator === '-' && node.argument.type === 'Literal') {
    const value = literal(node.argument, env, depth + 1);
    if (typeof value === 'number' && value !== 0) return -value;
  }
  if (node.type === 'ArrayExpression') {
    const values = node.elements.map(item => literal(item, env, depth + 1));
    if (!values.includes(undefined)) return values;
  }
  if (node.type === 'ObjectExpression') {
    const result = {};
    for (const prop of node.properties) {
      if (prop.type !== 'Property' || prop.kind !== 'init' || prop.computed || prop.method) return;
      const name = keyName(prop.key);
      if (forbidden.has(name) || Object.hasOwn(result, name)) return;
      const value = literal(prop.value, env, depth + 1);
      if (value === undefined) return;
      result[name] = value;
    }
    return result;
  }
}

function shadow(pattern, env) {
  if (!pattern) return;
  switch (pattern.type) {
    case 'Identifier': env.set(pattern.name, null); break;
    case 'RestElement': shadow(pattern.argument, env); break;
    case 'AssignmentPattern': shadow(pattern.left, env); break;
    case 'ArrayPattern': for (const item of pattern.elements) shadow(item, env); break;
    case 'ObjectPattern': for (const p of pattern.properties) shadow(p.value ?? p.argument, env); break;
  }
}

// Even var declarations nested in an unsupported branch shadow the whole function.
function hoistVars(node, env) {
  if (!node || typeof node !== 'object') return;
  if (node.type === 'VariableDeclaration') {
    if (node.kind === 'var') for (const d of node.declarations) shadow(d.id, env);
    return;
  }
  if (Array.isArray(node) || /(?:Statement|Clause|Case)$/.test(node.type)) {
    for (const child of Object.values(node)) hoistVars(child, env);
  }
}

function bindConst({ id, init }, env) {
  const req = member(init) ? init.object : init;
  if (direct(req) && resolve(req.callee, env) === 'require' && req.arguments.length === 1 &&
      req.arguments[0].type === 'Literal' && typeof req.arguments[0].value === 'string') {
    const from = req.arguments[0].value;
    if (id.type === 'Identifier') {
      env.set(id.name, binding(from, req === init ? 'default' : init.property.name));
    } else if (id.type === 'ObjectPattern' && req === init) {
      for (const p of id.properties) {
        if (p.type === 'Property' && !p.computed && p.value.type === 'Identifier') {
          env.set(p.value.name, binding(from, keyName(p.key)));
        }
      }
    }
    return;
  }
  // A const reference to an array or object does not make its contents immutable.
  if (id.type === 'Identifier' && init && !['ArrayExpression', 'ObjectExpression'].includes(init.type)) {
    const scalar = literal(init, env);
    if (scalar !== undefined) env.set(id.name, { scalar });
  }
}

function assertion(node, env) {
  const { callee, arguments: args } = node;
  let invocation, expected;
  if (member(callee) && matchers.has(callee.property.name) && direct(callee.object) &&
      resolve(callee.object.callee, env) === 'expect' && callee.object.arguments.length === 1 && args.length === 1) {
    [invocation] = callee.object.arguments;
    [expected] = args;
  } else {
    const method = member(callee) && resolve(callee.object, env) === 'assert'
      ? 'assert.' + callee.property.name : resolve(callee, env);
    if (typeof method !== 'string' || !method.startsWith('assert.') || !equalities.has(method.slice(7))) return;
    if (args.length !== 2 && !(args.length === 3 && typeof literal(args[2], env) === 'string')) return;
    [invocation, expected] = args;
  }
  if (invocation?.type === 'AwaitExpression') invocation = invocation.argument;
  if (!direct(invocation)) return;
  const target = resolve(invocation.callee, env);
  if (!target?.from) return;
  const values = invocation.arguments.map(arg => literal(arg, env));
  const result = literal(expected, env);
  if (values.includes(undefined) || result === undefined) return;
  return { ...target, args: values, expected: result, line: node.loc.start.line };
}

export function extractAssertions(source) {
  const ast = parse(source, { ecmaVersion: 'latest', sourceType: 'module', locations: true });
  const cases = [];
  function expression(node, env) {
    if (node?.type === 'AwaitExpression') node = node.argument;
    if (!direct(node)) return;
    const hit = assertion(node, env);
    if (hit) { cases.push(hit); return; }

    // Enter only recognized test callbacks. Never descend into .skip, .todo,
    // arbitrary functions, dynamically generated tests or conditional branches.
    const callee = node.callee;
    const runner = member(callee) && callee.property.name === 'only' ? callee.object : callee;
    if (!wrappers.has(resolve(runner, env))) return;
    const callback = node.arguments[1] ?? node.arguments[0];
    if (!['ArrowFunctionExpression', 'FunctionExpression'].includes(callback?.type) || callback.generator) return;
    // Node's test context and Mocha's this can skip an entire test at runtime.
    if (callback.body.type === 'BlockStatement' && callback.body.body.some(stmt => {
      const call = stmt.expression;
      if (!direct(call) || !member(call.callee) || call.callee.property.name !== 'skip') return false;
      const receiver = call.callee.object;
      return receiver.type === 'ThisExpression' ||
        (receiver.type === 'Identifier' && callback.params.some(p => p.name === receiver.name));
    })) return;
    const local = new Map(env);
    shadow(callback.id, local);
    for (const param of callback.params) shadow(param, local);
    if (callback.body.type === 'BlockStatement') block(callback.body.body, local, true);
    else expression(callback.body, local);
  }

  function block(statements, env, functionScope) {
    if (functionScope) hoistVars(statements, env);
    for (const stmt of statements) {
      const decl = stmt.declaration ?? stmt;
      if (decl.type === 'VariableDeclaration') for (const d of decl.declarations) shadow(d.id, env);
      if (decl.type === 'ClassDeclaration' || decl.type === 'FunctionDeclaration') shadow(decl.id, env);
      if (decl.type === 'ImportDeclaration') {
        for (const spec of decl.specifiers) {
          const imported = spec.imported ? keyName(spec.imported) : 'default';
          const value = binding(decl.source.value, imported);
          env.set(spec.local.name, spec.type === 'ImportNamespaceSpecifier' && value !== 'assert' ? null : value);
        }
      }
    }
    for (const stmt of statements) {
      const decl = stmt.declaration ?? stmt;
      if (decl.type === 'VariableDeclaration' && decl.kind === 'const') {
        for (const d of decl.declarations) bindConst(d, env);
      } else if (stmt.type === 'ExpressionStatement') {
        expression(stmt.expression, env);
      } else if (stmt.type === 'BlockStatement') {
        block(stmt.body, new Map(env), false);
      } else if (stmt.type === 'ReturnStatement') {
        expression(stmt.argument, env);
        break;
      } else if (stmt.type === 'ThrowStatement') break;
    }
  }
  block(ast.body, new Map(globals.map(name => [name, name])), true);
  return cases;
}
