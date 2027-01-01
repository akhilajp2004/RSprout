import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { readProject } from '../src/input.mjs';

const url = 'https://github.com/example/project';
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'rsprout-example-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (file, source) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), source);
  };
  write('src/a test.js', 'throw new Error("never execute");\n');
  write('src/sub/café.py', 'print("☕")\n');
  write('src/empty.cjs', '');
  write('main.mjs', 'export default 42;');
  write('node_modules/x/lib.js', 'ignore');
  write('src/coverage/c.js', 'ignore');
  write('src/.hidden/private.py', 'ignore');
  write('src/big.js', Buffer.alloc(256 * 1024 + 1, 65));
  write('src/binary.py', Buffer.from([0, 10]));
  write('src/invalid.js', Buffer.from([255]));
  write('src/info.md', 'ignore');
  if (process.platform !== 'win32') {
    symlinkSync('main.mjs', join(root, 'link.mjs'));
    symlinkSync('src', join(root, 'alias'));
  }
  return root;
}

test('local scan preserves relative names and text without running any project source', t => {
  const root = fixture(t);
  const result = readProject(root);
  assert.equal(result.origin, 'local');
  assert.equal(result.revision, 'working-tree');
  assert.equal(JSON.stringify(result).includes(root), false);
  assert.ok(result.skipped >= 7);
  assert.deepEqual(result.files, new Map([
    ['main.mjs', 'export default 42;'],
    ['src/a test.js', 'throw new Error("never execute");\n'],
    ['src/empty.cjs', ''],
    ['src/sub/café.py', 'print("☕")\n'],
  ]));
  const restricted = readProject(root, { subdir: 'src/sub' });
  assert.deepEqual([...restricted.files.keys()], ['src/sub/café.py']);
  if (process.platform !== 'win32') {
    assert.throws(() => readProject(root, { subdir: 'alias/sub' }), /directory/);
    assert.throws(() => readProject(join(root, 'alias')), /directory/);
  }
  assert.throws(() => readProject(root, { ref: 'main' }), /--ref/);
  assert.throws(() => readProject(root, { subdir: 'missing' }), /Cannot read/);
});

test('invalid URL, ref and directory values fail before any subprocess', t => {
  const git = t.mock.method(childProcess, 'spawnSync', () => assert.fail('unexpected Git invocation'));
  for (const address of ['http://github.com/x/y', 'https://user@github.com/o/r', 'https://github.com.evil/org/repo',
    'git@github.com:o/r', 'file:///tmp/a', url + '#main', url + '/../../x', 'https://github.com/org/..']) {
    assert.throws(() => readProject(address), /github/i);
  }
  for (const ref of ['-c', '--help', 'x y', 'main~1', '../config', 'x.lock', 'x//y', 'x:.git', 'x\n']) {
    assert.throws(() => readProject(url, { ref }), /--ref/);
  }
  for (const subdir of ['../escape', '/absolute', 'src/../a', 'src\\x', 'C:/foo', 'src/.git', 'src/*\n']) {
    assert.throws(() => readProject(url, { subdir }), /--subdir/);
  }
  assert.equal(git.mock.callCount(), 0);
});

test('GitHub adapter reads a real Git object database in one batch, offline', t => {
  const root = fixture(t);
  const spawn = childProcess.spawnSync;
  const run = (...args) => {
    const result = spawn('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], {
      cwd: root, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: root, GIT_CONFIG_GLOBAL: devNull,
        GIT_CONFIG_NOSYSTEM: '1', GIT_ALLOW_PROTOCOL: 'file' },
    });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  run('init', '--template=', '-b', 'main');
  run('add', '.');
  run('commit', '-qm', 'first');
  const pinned = run('rev-parse', 'HEAD');
  run('tag', 'v1.0');
  writeFileSync(join(root, 'later.py'), 'pass');
  run('add', 'later.py');
  run('commit', '-qm', 'second');
  const latest = run('rev-parse', 'HEAD');

  // Replace the transport in the test only. Git still does every operation,
  // and the only allowed origin in this test is the local fixture.
  const clones = [];
  let batches = 0;
  t.mock.method(childProcess, 'spawnSync', (program, args, options) => {
    assert.equal(program, 'git');
    assert.equal(options.shell, false);
    assert.equal(options.env.GIT_TERMINAL_PROMPT, '0');
    assert.equal(options.env.GIT_ALLOW_PROTOCOL, 'https');
    assert.equal(options.env.GIT_CONFIG_GLOBAL, devNull);
    assert.ok(args.some(arg => arg.startsWith('core.hooksPath=')));
    if (args.includes('clone')) {
      clones.push(options.cwd);
      assert.ok(args.includes('--no-checkout') && args.includes('--no-recurse-submodules'));
      assert.equal(args.at(-2), url);
      args = args.map(arg => arg === url ? pathToFileURL(root).href : arg);
    }
    if (args.includes('cat-file')) {
      assert.ok(args.includes('--batch'));
      batches++;
    }
    return spawn(program, args, { ...options, env: { ...options.env, GIT_ALLOW_PROTOCOL: 'file' } });
  });
  const main = readProject(url + '.git');
  assert.equal(main.origin, url);
  assert.equal(main.revision, latest);
  assert.deepEqual(main.files, readProject(root).files);
  const tag = readProject(url, { ref: 'v1.0', subdir: 'src' });
  assert.equal(tag.revision, pinned);
  assert.deepEqual(tag.files, readProject(root, { subdir: 'src' }).files);
  const prior = readProject(url, { ref: pinned });
  assert.equal(prior.revision, pinned);
  assert.equal(prior.files.has('later.py'), false);
  assert.equal(batches, 3);
  assert.throws(() => readProject(url, { ref: 'missing-branch' }), /Git clone failed/);
  assert.equal(clones.length, 4);
  for (const tmp of clones) assert.equal(existsSync(tmp), false);
});

test('file count and total bytes are capped before reading Git blobs', t => {
  let rows;
  t.mock.method(childProcess, 'spawnSync', (program, args) => {
    if (args.includes('clone')) return { status: 0, stdout: Buffer.alloc(0) };
    if (args.includes('rev-parse')) return { status: 0, stdout: Buffer.from('a'.repeat(40)) };
    assert.ok(args.includes('ls-tree'));
    return { status: 0, stdout: rows };
  });
  for (const [count, size] of [[4001, 1], [129, 256 * 1024]]) {
    rows = Buffer.from(Array.from({ length: count }, (_, i) =>
      '100644 blob ' + 'd'.repeat(40) + ' ' + size + '\tfile' + i + '.js\0').join(''));
    assert.throws(() => readProject(url), /smaller --subdir/);
  }
});
