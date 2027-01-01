import assert from 'node:assert/strict';
import { Readable, Writable } from 'node:stream';
import test from 'node:test';
import { serve } from '../src/stdio.mjs';

const tools = [{ name: 'echo', inputSchema: { type: 'object' } }];
const _meta = {
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientCapabilities': {},
};
const frame = (id, method, params = {}) =>
  JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n';

async function exchange(chunks) {
  const calls = [];
  const input = Readable.from(chunks.map(chunk => Buffer.from(chunk)));
  const writes = [];
  const output = new Writable({
    // Force backpressure on every response to exercise the drain path.
    highWaterMark: 1,
    write(chunk, encoding, done) {
      writes.push(chunk);
      setImmediate(done);
    },
  });
  await serve({
    tools, version: '1.0.0',
    call(name, args) {
      calls.push({ name, args });
      return { value: args.text };
    },
  }, input, output);
  const lines = Buffer.concat(writes).toString('utf8').split('\n');
  assert.equal(lines.pop(), '', 'every response must end with a newline');
  const replies = lines.map(line => JSON.parse(line));
  for (const reply of replies) assert.equal(reply.jsonrpc, '2.0');
  return { calls, replies };
}

test('preserves split UTF-8 characters and distinct modern requests in one stream', async () => {
  const text = 'café 🥭\nनमस्ते';
  const call = Buffer.from(frame('unicode', 'tools/call', { _meta, name: 'echo', arguments: { text } }));
  const split = call.indexOf('🥭') + 2;
  const { calls, replies } = await exchange([
    frame(0, 'server/discover', { _meta }) + frame(1, 'tools/list', { _meta }),
    call.subarray(0, split), call.subarray(split, -1), '\n',
  ]);
  assert.deepEqual(replies.map(r => r.id), [0, 1, 'unicode']);
  assert.ok(replies[0].result.supportedVersions.includes(_meta['io.modelcontextprotocol/protocolVersion']));
  assert.deepEqual(replies[1].result.tools, tools);
  assert.deepEqual(calls, [{ name: 'echo', args: { text } }]);
  const { result } = replies[2];
  assert.equal(result.resultType, 'complete');
  assert.deepEqual(result.structuredContent, { value: text });
  assert.deepEqual(JSON.parse(result.content[0].text), { value: text });
});

test('responds once per malformed JSON or invalid UTF-8 frame and resumes parsing', async () => {
  const { calls, replies } = await exchange([
    '{"id":1,\n{"method":"', Buffer.from([0xff]), '"}\n' + frame(2, 'ping'),
  ]);
  assert.deepEqual(replies.map(r => [r.id, r.error?.code]), [[null, -32700], [null, -32700], [2, undefined]]);
  assert.deepEqual(replies[2].result, {});
  assert.deepEqual(calls, []);
});

test('accepts exactly 1 MiB, drops the rest of an oversized frame and recovers at newline', async () => {
  const full = frame(1, 'ping').slice(0, -1).padEnd(1024 * 1024);
  const { replies } = await exchange([full, '\n', full, ' ', 'trailing data\n' + frame(3, 'ping')]);
  assert.deepEqual(replies.map(r => r.id), [1, null, 3]);
  assert.deepEqual(replies[0].result, {});
  assert.equal(replies[1].error.code, -32600);
  assert.deepEqual(replies[2].result, {});
});

test('notifications neither invoke tools nor produce any stdout bytes', async () => {
  const { calls, replies } = await exchange([
    frame(undefined, 'notifications/initialized'),
    frame(undefined, 'tools/call', { _meta, name: 'echo', arguments: { text: 'ignored' } }),
    frame(undefined, 'notifications/cancelled', { requestId: 3 }),
  ]);
  assert.deepEqual(calls, []);
  assert.deepEqual(replies, []);
});
