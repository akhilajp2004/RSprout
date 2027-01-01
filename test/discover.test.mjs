import test from 'node:test';
import assert from 'node:assert/strict';
import { discover } from '../src/discover.mjs';
import { defineTool, positional, preflight } from '../src/runtime.mjs';

function scan(files) {
  return discover({ files: new Map(Object.entries(files)) }, { language: 'js' });
}

test('links ES exports, aliases and literal constants without running module setup', () => {
  const { candidates, skipped } = scan({
    'src/math.mjs': `throw Error("module setup must not run");
const factor = 3;
function mul(n) { return n * factor; }
export { mul as scale };
export default function absolute(n) { return Math.abs(n); }
export const untested = n => n;`,
    'src/__tests__/math.js': `import abs, {scale as triple} from '../math';
expect(triple(-2)).toBe(-6);
expect(abs(-4)).toBe(4);`,
    'tests/another.test.mjs': `import { scale } from '../src/math.mjs';
assert.strictEqual(scale(0), 0);`,
    'main.js': "import { scale } from './src/math.mjs'; assert.strictEqual(scale(1), 100);",
    'unused.py': 'not Python syntax',
  });
  assert.deepEqual(skipped, []);
  assert.deepEqual(candidates.map(t => [t.name, t.exported, t.line, t.language]), [
    ['absolute', 'default', 5, 'js'], ['scale', 'scale', 3, 'js'],
  ]);
  const scale = candidates[1];
  assert.equal(scale.file, 'src/math.mjs');
  assert.deepEqual(scale.params, ['n']);
  assert.deepEqual(scale.examples, [
    { args: [-2], expected: -6, file: 'src/__tests__/math.js', line: 2 },
    { args: [0], expected: 0, file: 'tests/another.test.mjs', line: 2 },
  ]);
  assert.doesNotMatch(scale.code, /module setup|untested/);
  for (const tool of candidates) preflight(tool);
});

test('resolves CommonJS defaults, object exports, member assignments and directory imports', () => {
  const { candidates, skipped } = scan({
    'calc/index.cjs': 'const incr = n => n + 1; module.exports = { increment: incr };',
    'trim.js': 'module.exports = function trim(s) { return s.trim(); };',
    'ops.cjs': 'exports.isZero = n => n === 0; module.exports.negate = n => -n;',
    'calc.spec.cjs': `const { increment: next } = require('./calc');
const trim = require('./trim');
const { isZero } = require('./ops');
const flip = require('./ops.cjs').negate;
assert.equal(next(2), 3);
assert.equal(trim('  hi '), 'hi');
assert.equal(isZero(4), false);
assert.equal(flip(-1), 1);`,
  });
  assert.deepEqual(skipped, []);
  assert.deepEqual(candidates.map(t => t.name), ['increment', 'isZero', 'negate', 'trim']);
  for (const tool of candidates) preflight(tool);
});

test('skips concise CommonJS methods that cannot be extracted as standalone functions', () => {
  const { candidates, skipped } = scan({
    'math.cjs': 'module.exports = { increment(n) { return n + 1; }, twice: x => x * 2 };',
    'math.test.cjs': `const { increment, twice } = require('./math');
assert.equal(increment(1), 2);
assert.equal(twice(2), 4);`,
  });
  assert.deepEqual(candidates.map(t => t.name), ['twice']);
  assert.equal(skipped.length, 1);
  assert.match(skipped[0].reason, /increment/);
});

test('a parameter in one callback cannot satisfy a dependency in a sibling callback', () => {
  const { candidates, skipped } = scan({
    'scale.js': `import { multiplier } from './other';
export const wrong = xs => xs.map(multiplier => multiplier + 1).map(x => x * multiplier);
export const right = xs => xs.map(multiplier => multiplier + 1).map(x => x * 2);`,
    'scale.test.js': `import { wrong, right } from './scale';
expect(wrong([1])).toEqual([4]);
expect(right([1])).toEqual([4]);`,
  });
  assert.deepEqual(candidates.map(t => t.name), ['right']);
  assert.equal(skipped.length, 1);
  assert.match(skipped[0].reason, /multiplier/);
  preflight(candidates[0]);
});

test('reports unsupported dependencies, signatures and operations without losing valid tools', () => {
  const { candidates, skipped } = scan({
    'lib.js': `import { helper, Math } from './deps';
let factor = 4;
export const external = x => helper(x);
export const shadowed = x => Math.floor(x);
export const mutable = x => x * factor;
export const fallback = (x = 0) => x;
export const later = async x => x;
export const roll = () => Math.random();
export const identity = x => x;`,
    'lib.test.js': `import { external, shadowed, mutable, fallback, later, roll, identity } from './lib';
expect(external(1)).toBe(2);
expect(shadowed(1)).toBe(1);
expect(mutable(2)).toBe(8);
expect(fallback(1)).toBe(1);
expect(later(1)).toBe(1);
expect(roll()).toBe(1);
expect(identity(1)).toBe(1);`,
  });
  assert.deepEqual(candidates.map(t => t.name), ['identity']);
  assert.equal(skipped.length, 6);
  for (const symbol of ['helper', 'Math', 'factor']) {
    assert.ok(skipped.some(s => s.file === 'lib.js' && s.reason.includes('external binding ' + symbol)));
  }
  for (const name of ['fallback', 'later', 'roll']) {
    assert.ok(skipped.some(s => s.reason.startsWith(name + ' / ')));
  }
});

test('omits every candidate with a duplicate tool name across modules', () => {
  const { candidates, skipped } = scan({
    'one.js': 'export function convert(x) { return x + 1; }',
    'two.js': 'export default function convert(x) { return x - 1; }',
    'spec/convert.js': `import { convert as up } from '../one';
import down from '../two';
assert.equal(up(1), 2);
assert.equal(down(1), 0);`,
  });
  assert.deepEqual(candidates, []);
  assert.deepEqual(skipped.map(s => s.file).sort(), ['one.js', 'two.js']);
  for (const item of skipped) assert.match(item.reason, /ambiguous tool name/);
});

test('rejects arity mismatches and excess evidence instead of truncating the example set', () => {
  function examples(count) {
    return scan({
      'id.js': 'export default x => x;',
      'id.test.js': "import id from './id';\n" + 'expect(id(1)).toBe(1);\n'.repeat(count),
    });
  }
  assert.equal(examples(48).candidates[0].examples.length, 48);
  const excess = examples(49);
  const arity = scan({
    'id.js': 'export default x => x;',
    'id.test.js': "import id from './id'; expect(id(1)).toBe(1); expect(id(2, 3)).toBe(2);",
  });
  for (const { candidates, skipped } of [excess, arity]) {
    assert.deepEqual(candidates, []);
    assert.match(skipped[0].reason, /fixed-arity/);
  }
});

test('validates named inputs, nested array types, size limits and recorded baseline results', () => {
  const { candidates: [tool] } = scan({
    'add.js': 'export const add = (xs, n) => xs.map(x => x + n);',
    'add.test.js': "import {add} from './add'; expect(add([1,2],3)).toEqual([4,5]);",
  });
  const { inputSchema } = defineTool(tool);
  assert.deepEqual(inputSchema.required, ['xs', 'n']);
  assert.equal(inputSchema.additionalProperties, false);
  assert.deepEqual(positional(tool, { n: 3, xs: [1, 2] }), [[1, 2], 3]);
  assert.throws(() => positional(tool, { xs: [1] }), /Missing/);
  assert.throws(() => positional(tool, { xs: ['1'], n: 3 }), /invalid argument/);
  assert.throws(() => positional(tool, { xs: [1], n: 3, extra: 1 }), /Unknown argument/);
  assert.throws(() => positional(tool, { xs: Array(2049).fill(1), n: 3 }), /exceeds/);
  assert.throws(() => positional(tool, { xs: [1], n: 2 ** 53 }), /numeric range/);
  preflight(tool);
  const baseline = [{ args: [[1], 2], expected: [4], file: 'old.test.js', line: 9 }];
  assert.throws(() => preflight({ ...tool, baseline }), /old\.test\.js.*9/);
});
