import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { Script } from 'node:vm';
import { renderReport } from '../src/report.mjs';

const revision = '4321abcd'.repeat(5);
const origin = 'https://github.com/org/project.git';
const sample = { file: 'test/a b#c.js', line: 21, args: [12, [1, 2]], expected: false };
const tool = {
  name: 'has', params: ['needle', 'values'], language: 'js', file: 'src/has.js', line: 8,
  examples: [sample],
};
const report = { origin, revision, digest: 'abc', tools: [tool], checks: 1, baselineChecks: 0, skipped: [] };

test('review links both files to the pinned source and renders named MCP inputs', () => {
  const html = renderReport(report);
  const base = 'https://github.com/org/project/blob/' + revision;
  assert.ok(html.includes('href="' + base + '/src/has.js#L8"'));
  assert.ok(html.includes('href="' + base + '/test/a%20b%23c.js#L21"'));
  assert.match(html, /href="#tool-0"/);
  assert.match(html, /data-copy/);
  assert.match(html, /&quot;needle&quot;: 12/);
  assert.match(html, /&quot;values&quot;: \[/);
  assert.match(html, /<code>false<\/code>/);
});

test('local, unpinned, or untrusted sources remain plain text', () => {
  for (const change of [
    { origin: 'local' }, { origin: 'https://github.com.evil/a/b' },
    { origin: 'https://github.com/a/..' }, { revision: 'main' }, { revision: revision + '"' },
  ]) {
    assert.doesNotMatch(renderReport({ ...report, ...change }), /href="https?:/);
  }
  for (const file of ['../src.js', '/src.js', 'a\\b.js', '\ud800']) {
    const html = renderReport({ ...report, tools: [{ ...tool, file, examples: [{ ...sample, file }] }] });
    assert.doesNotMatch(html, /\/blob\//);
  }
});

test('untrusted report values cannot change the offline script or inject markup', () => {
  const attack = '"><img src=x></title></script><script>alert(1)</script>';
  const html = renderReport({
    ...report, origin: attack, revision: attack, digest: attack,
    skipped: [{ file: attack, reason: attack }],
    tools: [{ ...tool, name: attack, file: attack, language: attack, params: [attack],
      examples: [{ ...sample, args: [attack], expected: attack, file: attack }] }],
  });
  assert.match(html, /&lt;img src=x&gt;/);
  assert.doesNotMatch(html, /<img|<link|<script src/i);
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1);
  const code = scripts[0][1];
  assert.doesNotMatch(code, /alert\(1\)/);
  assert.doesNotThrow(() => new Script(code));
  const hash = createHash('sha256').update(code).digest('base64');
  assert.ok(html.includes("script-src 'sha256-" + hash + "'"));
  assert.ok(html.includes("default-src 'none'"));
});
