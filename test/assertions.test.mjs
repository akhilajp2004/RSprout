import test from 'node:test';
import assert from 'node:assert/strict';
import { extractAssertions } from '../src/assertions.mjs';

const example = (from, exported, args, expected, line) => ({ from, exported, args, expected, line });

test('collects literal Jest examples in order with one-based assertion lines', () => {
  const source = [
    "import distance from '../levenshteinDistance';",
    "describe('distance', () => {",
    "  it('counts edits', () => {",
    "    expect(distance('', '')).toBe(0);",
    "    expect(distance('kitten', 'sitting')).toEqual(3);",
    '  });',
    '});',
  ].join('\n');
  assert.deepEqual(extractAssertions(source), [
    example('../levenshteinDistance', 'default', ['', ''], 0, 4),
    example('../levenshteinDistance', 'default', ['kitten', 'sitting'], 3, 5),
  ]);
});

test('resolves named imports, framework aliases, nested values and scalar consts', () => {
  assert.deepEqual(extractAssertions(`
    import { expect as check, it as verify } from 'vitest';
    import { compare as cmp } from './compare.js';
    const count = -4.5;
    verify('shape', () => check(cmp([null, true], { n: count })).toStrictEqual({ rows: [false, 'മ'] }));
  `), [example('./compare.js', 'compare', [[null, true], { n: -4.5 }], { rows: [false, 'മ'] }, 5)]);
});

test('reads direct require bindings, destructured aliases and node assert methods', () => {
  assert.deepEqual(extractAssertions(`
    const assert = require('node:assert/strict');
    const a = require('./a'), { b: other } = require('../b.js');
    const c = require('./c.cjs').value;
    assert.equal(a(1), 2);
    assert.deepEqual(other([]), [], 'handles empty arrays');
    assert.strictEqual(c(), null);
    test('local', () => {
      const { d } = require('./d');
      assert.deepStrictEqual(d(null), { ok: true });
    });
  `), [
    example('./a', 'default', [1], 2, 5),
    example('../b.js', 'b', [[]], [], 6),
    example('./c.cjs', 'value', [], null, 7),
    example('./d', 'd', [null], { ok: true }, 10),
  ]);
});

test('accepts node:test, namespace assert and a named assertion import', () => {
  assert.deepEqual(extractAssertions(`
    import run from 'node:test';
    import * as check from 'node:assert';
    import { strictEqual as same } from 'node:assert/strict';
    import d from './d';
    run('node', function () {
      check.deepStrictEqual(d(3), [1, 2, 3]);
      return same(d(false), 0);
    });
  `), [
    example('./d', 'default', [3], [1, 2, 3], 7),
    example('./d', 'default', [false], 0, 8),
  ]);
});

test('ignores shadowed imports, globals and hoisted vars without leaking bindings', () => {
  assert.deepEqual(extractAssertions(`
    import f from './f';
    it('parameter', f => expect(f(1)).toBe(1));
    it('destructuring', ({f}) => expect(f(2)).toBe(2));
    it('alias', () => { const f = local; expect(f(3)).toBe(3); });
    it('hoisted', () => { expect(f(4)).toBe(4); if (false) { var f; } });
    it('expect', () => { const expect = other; expect(f(5)).toBe(5); });
    it('assert', () => { function assert() {} assert.equal(f(6), 6); });
    it('shadowed require', require => { const g = require('./g'); expect(g(1)).toBe(1); });
    { const f = require('./replacement'); expect(f(7)).toBe(7); }
    expect(f(8)).toBe(8);
  `), [
    example('./replacement', 'default', [7], 7, 10),
    example('./f', 'default', [8], 8, 11),
  ]);
});

test('skipped and uncalled callbacks, comments, dynamic checks and indirect calls yield no examples', () => {
  assert.deepEqual(extractAssertions(`
    import f from './f';
    import pkg from 'other';
    const indirect = f;
    // expect(f(1)).toBe(2);
    const text = 'expect(f(2)).toBe(3)';
    describe.skip('suite', () => it('nested', () => expect(f(3)).toBe(3)));
    test.skip('skip', () => expect(f(4)).toBe(4));
    test.todo('todo', () => expect(f(5)).toBe(5));
    test('skip', { skip: true }, () => assert.equal(f(6), 6));
    test('skip', t => { t.skip(); assert.equal(f(6), 6); });
    it('skip', function () { this.skip(); expect(f(6)).toBe(6); });
    xit('ignore', () => expect(f(7)).toBe(7));
    function helper() { expect(f(8)).toBe(8); }
    if (false) expect(f(9)).toBe(9);
    expect(indirect(1)).toBe(1);
    expect(pkg(1)).toBe(1);
    expect(f.call(null, 1)).toBe(1);
    expect(f(1)).not.toBe(1);
    expect(f(1)).toBeGreaterThan(0);
    expect(f?.(1)).toBe(1);
    expect(f(2)).toBe(f(2));
    expect(f(3)).toBe(1 + 2);
    const arr = [1]; arr.push(2); expect(f(arr)).toBe(2);
  `), []);
});

test('rejects non-JSON data, computed keys, prototype fields and executable expressions', () => {
  const invalid = [
    'Infinity', 'NaN', '1e999', '1n', '/a/', 'undefined', '() => 1', 'foo()', '[,1]', '[...items]',
    '{...obj}', '{[key]: 1}', '{ __proto__: null }', '{ nested: { constructor: 2 }}', '{ prototype: [] }',
    '{ get x() { throw new Error() } }', 'process.exit(1)', '...args',
  ];
  for (const value of invalid) {
    assert.deepEqual(extractAssertions("import f from './f'; expect(f(" + value + ")).toBe(1);"), [], value);
  }
});

test('propagates syntax errors', () => {
  assert.throws(() => extractAssertions('function () {'), SyntaxError);
});
