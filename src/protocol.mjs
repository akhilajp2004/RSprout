// Stdio serves both the 2026 stateless protocol and the legacy handshake.
// https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning
const MODERN = '2026-07-28';
const LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const supported = [MODERN, ...LEGACY];
const protocol = 'io.modelcontextprotocol/protocolVersion';
const capabilitiesKey = 'io.modelcontextprotocol/clientCapabilities';
const clientKey = 'io.modelcontextprotocol/clientInfo';
const serverKey = 'io.modelcontextprotocol/serverInfo';

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const implementation = value =>
  record(value) && typeof value.name === 'string' && typeof value.version === 'string';

function error(id, code, message, data) {
  const detail = { code, message };
  if (data !== undefined) detail.data = data;
  return { jsonrpc: '2.0', id, error: detail };
}

export function createHandler({ tools, call, version, name = 'rsprout-mcp' }) {
  const serverInfo = { name, version };
  const capabilities = { tools: {} };
  const names = new Set(tools.map(tool => tool.name));
  let legacyInitialized = false;

  return function handle(request) {
    if (!record(request) || request.jsonrpc !== '2.0' || typeof request.method !== 'string') {
      return error(null, -32600, 'Invalid Request');
    }
    // Never execute a tool or send a reply in response to a notification.
    if (!Object.hasOwn(request, 'id')) return null;
    const { id, method, params = {} } = request;
    if (typeof id !== 'string' && !Number.isSafeInteger(id)) {
      return error(null, -32600, 'Invalid request ID');
    }
    const invalid = message => error(id, -32602, message);
    const unknown = () => error(id, -32601, 'Method not found');
    if (!record(params) || (params._meta !== undefined && !record(params._meta))) {
      return invalid('Expected an object for params and _meta');
    }

    // Other metadata (e.g. a progress token) is also valid on legacy requests.
    const meta = params._meta ?? {};
    const modern = [protocol, capabilitiesKey, clientKey].some(key => Object.hasOwn(meta, key));
    const success = result => ({
      jsonrpc: '2.0',
      id,
      result: modern ? { resultType: 'complete', _meta: { [serverKey]: serverInfo }, ...result } : result,
    });

    if (modern) {
      const requested = meta[protocol];
      if (typeof requested !== 'string' || !record(meta[capabilitiesKey]) ||
          (meta[clientKey] !== undefined && !implementation(meta[clientKey]))) {
        return invalid('Invalid or missing MCP protocolVersion, clientCapabilities or clientInfo metadata');
      }
      if (requested !== MODERN) {
        return error(id, -32022, 'Unsupported protocol version', { supported, requested });
      }
      if (method === 'server/discover') return success({ supportedVersions: supported, capabilities });
    } else {
      if (method === 'initialize') {
        const { protocolVersion, clientInfo } = params;
        if (typeof protocolVersion !== 'string' || !record(params.capabilities) || !implementation(clientInfo)) {
          return invalid('Expected protocolVersion, capabilities and clientInfo for initialize');
        }
        legacyInitialized = true;
        return success({
          protocolVersion: LEGACY.includes(protocolVersion) ? protocolVersion : LEGACY[0],
          capabilities,
          serverInfo,
        });
      }
      if (method === 'ping') return success({});
      if (method === 'server/discover' ||
          (!legacyInitialized && (method === 'tools/list' || method === 'tools/call'))) {
        return invalid('Provide MCP request metadata or initialize a legacy client first');
      }
    }

    if (method === 'tools/list') {
      // The entire catalogue fits on one page. We never issue a cursor.
      if (params.cursor !== undefined) return invalid('Invalid cursor');
      return success({ tools });
    }
    if (method !== 'tools/call') return unknown();

    const { name, arguments: args = {} } = params;
    if (typeof name !== 'string' || !record(args)) return invalid('Expected a tool name and argument object');
    if (!names.has(name)) return invalid('Unknown tool');

    // Tool validation failures are actionable tool results, not transport errors.
    let output;
    try {
      output = call(name, args);
    } catch (failure) {
      const text = failure instanceof Error ? failure.message : 'Tool execution failed';
      return success({ isError: true, content: [{ type: 'text', text }] });
    }
    return success({
      isError: false,
      structuredContent: output,
      content: [{ type: 'text', text: JSON.stringify(output) }],
    });
  };
}
