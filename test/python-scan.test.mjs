import test from 'node:test';
import assert from 'node:assert/strict';
import { runWorker } from '../src/worker-input.mjs';
import { fileURLToPath } from 'node:url';

function scan(files) {
  const scanner = fileURLToPath(new URL('../src/python_scan.py', import.meta.url));
  const result = runWorker('python3', ['-I', '-S', scanner], {
    input: JSON.stringify(Object.entries(files)), encoding: 'utf8', timeout: 10_000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test('extracts source locations without executing modules, annotations, or doctest setup', () => {
  const file = 'names.py';
  const report = scan({ [file]: `raise Exception("the scanner should never import this")
def normalize(name: unknown()) -> MissingType:
    """Normalize a name.
    >>> raise Exception('never run me')
    >>> normalize('  Akhila ')
    'akhila'
    >>> normalize('ignore')  # doctest: +SKIP
    'ignored'
    >>> normalize('two', 'args')
    'ignored'
    >>> other('elsewhere')
    'ignored'
    """
    return name.strip().lower()
` });
  assert.deepEqual(report, { candidates: [{
    name: 'normalize', exported: 'normalize', file, line: 2, params: ['name'],
    code: 'def normalize(name):\n    return name.strip().lower()',
    examples: [{ args: ['  Akhila '], expected: 'akhila', file, line: 5 }],
  }], skipped: [] });
});

test('binds relative and src-layout pytest imports to the exact source, handling aliases', () => {
  const { candidates, skipped } = scan({
    'src/pkg/calc.py': 'def diff(a: int, b: int): return a - b',
    'src/pkg/other.py': 'def diff(a, b): return a + b',
    'src/pkg/calc_test.py': `from .calc import diff as delta
def test_delta():
    assert delta(-1, 3) == -4
`,
    'tests/test_delta.py': `from pkg.calc import diff
def test_diff():
    assert diff(4, 3) == 1
    assert diff(1, 1) == 0
`,
  });
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].file, 'src/pkg/calc.py');
  assert.deepEqual(candidates[0].examples, [
    { args: [-1, 3], expected: -4, file: 'src/pkg/calc_test.py', line: 3 },
    { args: [4, 3], expected: 1, file: 'tests/test_delta.py', line: 3 },
    { args: [1, 1], expected: 0, file: 'tests/test_delta.py', line: 4 },
  ]);
  assert.equal(skipped[0].file, 'src/pkg/other.py');
});

test('handles local variables, numeric operations, comprehensions and nested JSON values', () => {
  const { candidates } = scan({ 'stats.py': `def totals(rows):
    """
    >>> totals([{'n': -2.5, 'ok': True}, {'n': None, 'ok': False}])
    {'values': [6.25], 'total': 6.25}
    """
    values = [row['n'] ** 2 for row in rows if row.get('ok')]
    total = 0
    for value in values:
        total += value
    return {'values': values, 'total': total}
` });
  assert.deepEqual(candidates[0].examples, [{
    args: [[{ n: -2.5, ok: true }, { n: null, ok: false }]],
    expected: { values: [6.25], total: 6.25 }, file: 'stats.py', line: 3,
  }]);
});

test('rejects project dependencies, arbitrary calls, introspection and shadowed builtins', () => {
  const files = {};
  const bodies = [
    'return open(x)', 'return __import__(x)', 'return x.__class__', 'return x.__str__()',
    'return external + x', 'return x()', 'return globals()', 'return x.format(x)',
    'return [a for b in x]', 'return lambda: x', 'return x ** x', 'return len(x)',
    'import something\n    return x', 'def nested(): return x\n    return nested()',
    'len = x\n    return len(x)', 'return [len(x) for len in x]',
  ];
  for (const [i, body] of bodies.entries()) {
    files[i + '.py'] = `len = custom
def f(x):
    """>>> f(1)
    1
    """
    ${body}
`;
  }
  const { candidates, skipped } = scan(files);
  assert.deepEqual(candidates, []);
  assert.equal(skipped.length, bodies.length);
});

test('ignores ambiguous names, shadowed assertions, decorated tests and nonliteral values', () => {
  const files = {
    'calc.py': 'def f(x): return x',
    'src/calc.py': 'def f(x): return x',
    'test_ambiguous.py': 'from calc import f\ndef test_f(): assert f(1) == 1',
    'simple.py': 'def f(x): return x',
    'test_global.py': 'from simple import f\nf = other\ndef test_f(): assert f(2) == 2',
    'test_cases.py': `from simple import f
def test_local():
    f = other
    assert f(3) == 3
def test_param(f):
    assert f(4) == 4
@skip
def test_skip():
    assert f(5) == 5
def helper():
    assert f(6) == 6
def test_cases():
    # assert f(7) == 7
    text = 'assert f(8) == 8'
    if False: assert f(9) == 9
    assert f(10) == 10 + 0
    assert f('n') == get_result()
    assert f(x=1) == 1
    assert f(12) == 12 == 12
`,
  };
  const invalid = ['custom()', 'missing', '1e999', '2j', '9007199254740992', '(1, 2)',
    '{1: 2}', "{'x': 1, 'x': 2}", "{'__proto__': 1}", '[1] * 2', 'None if True else 1'];
  for (const expr of invalid) files['test_cases.py'] += `    assert f(${expr}) == 1\n`;
  assert.deepEqual(scan(files).candidates, []);
});

test('isolates malformed files and skips unsupported signatures and excessive examples', () => {
  const doc = '\n    """>>> f(1)\n    1\n    """\n    return x\n';
  const files = {
    'ok.py': 'def f(x):' + doc,
    'syntax.py': 'def missing(:',
    'default.py': 'def f(x=1):' + doc,
    'decorated.py': '@property\ndef f(x):' + doc,
    'duplicate.py': 'def f(x):' + doc + 'f = other\n',
    'wild.py': 'from other import *\ndef f(x):' + doc,
    'large.py': '#'.repeat(262145),
    'many.py': 'def f(x):\n    """\n' + '    >>> f(1)\n    1\n'.repeat(49) + '    """\n    return x',
  };
  const { candidates, skipped } = scan(files);
  assert.deepEqual(candidates.map(c => c.file), ['ok.py']);
  assert.equal(skipped.length, Object.keys(files).length - 1);
});

function runPython(code, batch, name = 'f') {
  const runner = fileURLToPath(new URL('../src/python_runner.py', import.meta.url));
  const result = runWorker('python3', ['-I', '-S', runner], {
    input: JSON.stringify({ code, batch, name }), encoding: 'utf8', timeout: 10_000,
  });
  assert.ifError(result.error);
  return result;
}

test('runner checks the extracted AST and returns every raw result in order', () => {
  const { candidates: [tool] } = scan({ 'words.py': `def words(data: list[str]) -> list[str]:
    """
    >>> words(['a', 'B'])
    ['A', 'B']
    >>> words([])
    []
    """
    return sorted([word.strip().upper() for word in data])
` });
  const batch = [...tool.examples.map(e => e.args), [['z', ' A', 'മ']]];
  const result = runPython(tool.code, batch, tool.exported);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), [['A', 'B'], [], ['A', 'Z', 'മ']]);
});

test('runner accepts nested JSON and handles the exact 64 KiB UTF-8 result boundary', () => {
  const data = [null, true, { n: -1.25, nums: [2, 3] }];
  const result = runPython('def f(x): return x', [[data], ['é'.repeat(32767)]]);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), [data, 'é'.repeat(32767)]);
});

test('runner refuses extra statements, unsupported AST, mismatches, or invalid input and output', () => {
  const cases = [
    ['def f(x): return x\nprint(123)', [[1]]],
    ['def f(x): return x.__class__', [[1]]],
    ['def f(x): return open(x)', [['file']]],
    ['def g(x): return x', [[1]]],
    ['def f(x): return x', [[1, 2]]],
    ['def f(x): return 1', [[2 ** 53]]],
    ['def f(x): return x ** 2', [[2 ** 27]]],
    ['def f(x): return float(x)', [['nan']]],
    ['def f(x): return {x: 1}', [[2]]],
    ['def f(x): return x', [['é'.repeat(32768)]]],
    ['def f(x): return x', [['\n'.repeat(32768)]]],
    ['def f(x): x.append(x); return x', [[[]]]],
    ['def f(x): return 1 / x', [[1], [0]]],
  ];
  for (const [code, batch] of cases) {
    const result = runPython(code, batch);
    assert.notEqual(result.status, 0, code);
    assert.equal(result.stdout, '', code);
    assert.match(result.stderr, /^Python tool failed \(\w+\)/, code);
  }
});
