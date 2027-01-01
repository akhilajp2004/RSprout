import assert from 'node:assert/strict';
import test from 'node:test';
import { createHandler } from '../src/protocol.mjs';

const info = { name: 'rsprout-mcp', version: '1.0.0' };
const tools = [{ name: 'lookup', description: 'Look up an key', inputSchema: { type: 'object' } }];
const create = (call = (name, args) => ({ name, args })) => createHandler({ tools, call, version: info.version });
const request = (method, params = {}, id = 0) => ({ jsonrpc: '2.0', id, method, params });
const init = (protocolVersion = '2025-11-25') => request('initialize', {
  protocolVersion,
  capabilities: {},
  clientInfo: { name: 'tester', version: '1' },
});
const protocol = 'io.modelcontextprotocol/protocolVersion';
const capabilities = 'io.modelcontextprotocol/clientCapabilities';
const identity = 'io.modelcontextprotocol/serverInfo';
const _meta = { [protocol]: '2026-07-28', [capabilities]: {} };

test('server identity can be reused across both protocol generations', () => {
  const handle = createHandler({ tools, call: () => ({}), name: 'another-server', version: '2.0.0' });
  const expected = { name: 'another-server', version: '2.0.0' };
  assert.deepEqual(handle(request('server/discover', { _meta })).result._meta[identity], expected);
  assert.deepEqual(handle(init()).result.serverInfo, expected);
});

test('modern clients can call tools immediately, with or without discovery', () => {
  const handle = create();
  const result = handle(request('tools/call', { _meta, name: 'lookup', arguments: { key: 'bi' } }, 'q'));
  assert.equal(result.id, 'q');
  assert.equal(result.result.resultType, 'complete');
  assert.deepEqual(result.result._meta[identity], info);
  assert.equal(result.result.isError, false);
  assert.deepEqual(result.result.structuredContent, { name: 'lookup', args: { key: 'bi' } });
  assert.deepEqual(JSON.parse(result.result.content[0].text), result.result.structuredContent);

  const discovery = handle(request('server/discover', { _meta })).result;
  assert.equal(discovery.resultType, 'complete');
  assert.deepEqual(discovery._meta[identity], info);
  assert.deepEqual(discovery.capabilities, { tools: {} });
  assert.ok(discovery.supportedVersions.includes('2026-07-28'));
  assert.ok(discovery.supportedVersions.includes('2025-11-25'));
  assert.deepEqual(handle(request('tools/list', { _meta })).result.tools, tools);
  assert.equal(handle(request('tools/list')).error.code, -32602);
  assert.equal(handle(request('ping', { _meta })).error.code, -32601);
});

test('modern version mismatch includes supported versions, missing metadata is invalid', () => {
  const handle = create();
  const requested = '2099-01-01';
  const response = handle(request('server/discover', { _meta: { ..._meta, [protocol]: requested } }));
  assert.equal(response.error.code, -32022);
  assert.equal(response.error.data.requested, requested);
  assert.deepEqual(response.error.data.supported, handle(request('server/discover', { _meta })).result.supportedVersions);
  for (const partial of [{}, { [protocol]: '2026-07-28' }, { [capabilities]: {} }, { ..._meta, [capabilities]: [] }]) {
    assert.equal(handle(request('server/discover', { _meta: partial })).error.code, -32602);
  }
});

test('legacy handshake negotiates a version, remains local, and permits unrelated metadata', () => {
  for (const wanted of ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05', 'future']) {
    const handle = create();
    assert.deepEqual(handle(request('ping')), { jsonrpc: '2.0', id: 0, result: {} });
    const { result } = handle(init(wanted));
    assert.equal(result.protocolVersion, wanted === 'future' ? '2025-11-25' : wanted);
    assert.deepEqual(result.serverInfo, info);
    assert.equal(handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);
    assert.deepEqual(handle(request('tools/list', { _meta: { progressToken: 4 } })).result, { tools });
    assert.equal(handle(request('tools/list', { _meta })).result.resultType, 'complete');
    assert.deepEqual(handle(request('tools/call', { name: 'lookup' })).result.structuredContent.args, {});
  }
  const fresh = create();
  assert.equal(fresh(request('initialize')).error.code, -32602);
  assert.equal(fresh(request('tools/list')).error.code, -32602);
});

test('malformed, unknown and notification requests never execute a tool', () => {
  let called = 0;
  const handle = create(() => { called++; return {}; });
  for (const value of [null, [], false, {}, request('ping', {}, null), request('ping', {}, 1.5)]) {
    assert.equal(handle(value).error.code, -32600);
  }
  assert.equal(handle({ jsonrpc: '2.0', method: 'tools/call', params: { _meta, name: 'lookup' } }), null);
  assert.equal(handle(request('not-a-method', { _meta })).error.code, -32601);
  for (const value of [null, [], { _meta, name: 'constructor' }, { _meta, name: 'lookup', arguments: [] },
    { _meta, name: 'lookup', arguments: null }, { _meta }, { _meta: 3 }]) {
    assert.equal(handle(request('tools/call', value)).error.code, -32602);
  }
  assert.equal(handle(request('tools/list', { _meta, cursor: '' })).error.code, -32602);
  assert.equal(called, 0);
});

test('a tool input error reaches clients as a failed tool result', () => {
  const handle = create(() => { throw new Error('Provide an key'); });
  const { result } = handle(request('tools/call', { _meta, name: 'lookup' }));
  assert.equal(result.isError, true);
  assert.equal(result.resultType, 'complete');
  assert.deepEqual(result.content, [{ type: 'text', text: 'Provide an key' }]);
});
