import { runWorker } from './worker-input.mjs';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const legacy = '2025-11-25';
const modern = '2026-07-28';

function exchange(dir, messages, automated) {
  const child = runWorker(process.execPath, ['server.mjs'], {
    cwd: dir,
    input: messages.map(message => JSON.stringify(message)).join('\n') + '\n',
    encoding: 'utf8',
    timeout: automated ? 240_000 : 90_000,
    killSignal: 'SIGKILL',
    maxBuffer: 32 * 1024 * 1024,
    windowsHide: true,
  });
  if (child.error) throw child.error;
  if (child.status !== 0) {
    throw new Error('Server exited with ' + (child.signal ?? child.status) + ': ' + child.stderr.slice(0, 512));
  }
  const responses = new Map();
  for (const line of child.stdout.split(/\r?\n/)) {
    if (!line) continue;
    let reply;
    try { reply = JSON.parse(line); }
    catch { throw new Error('Invalid JSON on server stdout'); }
    if (reply?.jsonrpc !== '2.0' || !Number.isSafeInteger(reply.id) || responses.has(reply.id)) {
      throw new Error('Invalid or duplicate JSON-RPC response');
    }
    responses.set(reply.id, reply);
  }
  return responses;
}

function checkExample(result, expected, label) {
  const content = result?.content?.[0];
  if (result?.isError) throw new Error(label + ': ' + (content?.text ?? 'Tool failed'));
  if (content?.type !== 'text' || typeof content.text !== 'string') {
    throw new Error(label + ': Missing text content');
  }
  let parsed;
  try { parsed = JSON.parse(content.text); }
  catch { throw new Error(label + ': Invalid JSON in text content'); }
  if (!isDeepStrictEqual(result.structuredContent?.value, expected)) {
    throw new Error(label + ': Returned value differs from the assertion');
  }
  if (!isDeepStrictEqual(parsed, result.structuredContent)) {
    throw new Error(label + ': Text and structured content differ');
  }
}

export function verify(dir, manifest) {
  const messages = [];
  const cases = [];
  let checks = 0, baselineChecks = 0;
  function request(method, params) {
    const id = messages.length + 1;
    messages.push({ jsonrpc: '2.0', id, method, params });
    return id;
  }
  const init = request('initialize', {
    protocolVersion: legacy, capabilities: {}, clientInfo: { name: 'rsprout-verify', version: '1.0.0' },
  });
  messages.push({ jsonrpc: '2.0', method: 'notifications/initialized' });
  const list = request('tools/list', {});
  const discover = request('server/discover', {
    _meta: {
      'io.modelcontextprotocol/protocolVersion': modern,
      'io.modelcontextprotocol/clientCapabilities': {},
    },
  });
  for (const { name, params, examples, baseline = [] } of manifest.tools) {
    checks += examples.length;
    baselineChecks += baseline.length;
    if (checks + baselineChecks > 512) throw new Error('Verification limit is 512 examples including baseline');
    for (const example of [...examples, ...baseline]) {
      const label = [name, example.file, example.line].join(':');
      if (!Array.isArray(example.args) || example.args.length !== params.length || !Object.hasOwn(example, 'expected')) {
        throw new Error(label + ': Invalid example');
      }
      const args = Object.fromEntries(params.map((key, i) => [key, example.args[i]]));
      const id = request('tools/call', { name, arguments: args });
      cases.push({ id, label, expected: example.expected });
    }
  }

  const responses = exchange(dir, messages, manifest.project?.mode==='auto');
  function result(id, label) {
    const reply = responses.get(id);
    responses.delete(id);
    if (reply?.error) throw new Error(label + ': ' + reply.error.message);
    if (!reply?.result) throw new Error(label + ': Missing response');
    return reply.result;
  }
  const handshake = result(init, 'initialize');
  if (handshake.protocolVersion !== legacy || !handshake.capabilities?.tools || !handshake.serverInfo?.name) {
    throw new Error('Invalid initialize response');
  }
  const info = result(discover, 'server/discover');
  if (info.resultType !== 'complete' || !info.capabilities?.tools ||
      !Array.isArray(info.supportedVersions) || !info.supportedVersions.includes(modern) ||
      !isDeepStrictEqual(info._meta?.['io.modelcontextprotocol/serverInfo'], handshake.serverInfo)) {
    throw new Error('Invalid server/discover response');
  }
  const { tools } = result(list, 'tools/list');
  const names = tools => tools.map(tool => tool.name).sort();
  if (!Array.isArray(tools) || !isDeepStrictEqual(names(tools), names(manifest.tools))) {
    throw new Error('tools/list names differ from the manifest');
  }
  const schemas = new Map(tools.map(tool => [tool.name, tool.inputSchema]));
  for (const { name, params } of manifest.tools) {
    const schema = schemas.get(name);
    if (schema?.type !== 'object' || !isDeepStrictEqual(schema.required ?? [], params)) {
      throw new Error(name + ': Required parameters differ from the manifest');
    }
  }
  for (const { id, label, expected } of cases) checkExample(result(id, label), expected, label);
  if (responses.size) throw new Error('Unexpected JSON-RPC response');
  return { checks, baselineChecks };
}

const filename = fileURLToPath(import.meta.url);
if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === filename) {
  try {
    const dir = dirname(filename);
    const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
    console.log(JSON.stringify(verify(dir, manifest)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
