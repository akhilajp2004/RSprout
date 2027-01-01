import { Script } from 'node:vm';
import { readFileSync } from 'node:fs';

// Only strings cross this boundary. JSON validation and serialization run
// within the same time budget as the function. This is not a security sandbox.
try {
  const {code, batch} = JSON.parse(readFileSync(0, 'utf8'));
  const results = [];
  for (const args of batch) {
    const source = '"use strict";\nconst invoke = (' + code + ');\n' +
      'const result = invoke(...JSON.parse(' + JSON.stringify(JSON.stringify(args)) + '));\n' +
      'JSON.stringify(result, (key,v) => {\n' +
      ' if (typeof v === "number" && (!Number.isFinite(v) || (Number.isInteger(v) && !Number.isSafeInteger(v)))) throw Error();\n' +
      ' if (["undefined","function","symbol","bigint"].includes(typeof v)) throw Error();\n' +
      ' if (v && typeof v === "object" && !Array.isArray(v) && ![null,Object.prototype].includes(Object.getPrototypeOf(v))) throw Error();\n' +
      ' return v;\n});';
    const json = new Script(source).runInNewContext(Object.create(null), {
      timeout:250, contextCodeGeneration:{strings:false, wasm:false}, microtaskMode:'afterEvaluate',
    });
    if (typeof json !== 'string' || Buffer.byteLength(json) > 65536) throw Error();
    results.push(json);
  }
  process.stdout.write('[' + results.join(',') + ']');
} catch {
  process.exitCode = 1;
}
