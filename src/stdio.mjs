import { once } from 'node:events';
import { createHandler } from './protocol.mjs';

// MCP stdio uses one JSON-RPC message per line. Keep diagnostics off stdout.
export async function serve(options, input = process.stdin, output = process.stdout) {
  const handle = createHandler(options);
  const max = 1024 * 1024;
  const frame = Buffer.allocUnsafe(max);
  let size = 0, dropped = false;
  const error = (code, message) => ({ jsonrpc: '2.0', error: {code, message}, id: null });
  for await (const chunk of input) {
    let from = 0;
    while (from < chunk.length) {
      const newline = chunk.indexOf(10, from);
      const end = newline === -1 ? chunk.length : newline;
      if (size + end - from > max) dropped = true;
      if (!dropped) size += chunk.copy(frame, size, from, end);
      if (newline === -1) break;
      from = newline + 1;
      let response;
      if (dropped) {
        response = error(-32600, 'Message too large');
      } else if (size) {
        let request;
        try {
          request = JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(frame.subarray(0, size)));
        } catch {
          response = error(-32700, 'Parse error');
        }
        if (!response) {
          try { response = handle(request); }
          catch { response = error(-32603, 'Internal error'); }
        }
      }
      size = 0;
      dropped = false;
      if (response && !output.write(JSON.stringify(response) + '\n')) await once(output, 'drain');
    }
  }
}
