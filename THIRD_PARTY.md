# Third-party notices

The MIT license in the project root covers original RSprout code. Upstream files retain their own terms and notices.

| Material | Original source | Included notice |
| --- | --- | --- |
| Acorn 8.18.0 ESM parser | [Node.js v24.22.1 vendored distribution](https://github.com/nodejs/node/blob/v24.22.1/deps/acorn/acorn/dist/acorn.mjs) · Git blob `3f4fc2f4df981df3c5e086297f778c91b0b7e4db` | [MIT](vendor/ACORN-LICENSE) |
| Twelve algorithms with their JavaScript test files | [Oleksii Trekhleb, JavaScript Algorithms](https://github.com/trekhleb/javascript-algorithms/tree/85293e3e2b88f4d2ce330d956b139cf628aa1e82) | [MIT](examples/javascript-algorithms/LICENSE) |
| Python string utilities | [Mahmoud Hashemi, Boltons](https://github.com/mahmoud/boltons/blob/d31d821d56c8f7756af9c30a864077f2e5855321/boltons/strutils.py) | [BSD 3-Clause](examples/python-upstream/LICENSE) |

The examples are selected, byte-checked upstream files. The manifest [snapshots.json](examples/snapshots.json) records their relative paths, commit IDs, Git blob identifiers and SHA-256 digests. The source scanner uses the complete scanned file set to recognize these examples. The generated sample servers include extracted functions and literal examples together with the respective upstream license. Acorn is used only by the compiler.
