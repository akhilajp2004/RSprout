# RSprout 0.1 validation

Checked on macOS with Node.js 24.22.1, Python 3.9.6 and Git. The converter ran from source without an npm install.

| Pinned input | Tools built | Successful MCP calls from upstream examples |
| --- | ---: | ---: |
| [JavaScript Algorithms](https://github.com/trekhleb/javascript-algorithms/tree/85293e3e2b88f4d2ce330d956b139cf628aa1e82), twelve selected implementations and test files | 10 | 119 |
| [Boltons](https://github.com/mahmoud/boltons/blob/d31d821d56c8f7756af9c30a864077f2e5855321/boltons/strutils.py), one selected module | 1 | 1 |

The JavaScript sample omitted Cartesian product and matrix rotation because the parser could not follow the intermediate variables in their tests. Boltons contributed one supported standalone function, `under2camel`. The reports list the skipped inputs. No complete upstream test suite was run.

## What the checks establish

1. The source snapshots were retrieved through the GitHub connector. All 27 upstream files, including both licenses, matched their Git blob IDs.
2. The converter extracted source and examples, then ran them in workers. It wrote to a temporary staging folder and started the actual generated server in another process.
3. The verifier used MCP JSON-RPC over stdio. It checked initialization, discovery, listed tool names and required parameters. For each input it compared the structured result to the recorded expectation and parsed the text result to confirm agreement.
4. Only a passing server was moved to its destination. Each bundle contains `report.html`, `report.json`, `manifest.json`, `manifest.sha256`, the server, verification scripts and licenses.
5. Separate calls produced `3` for the edit distance between `saturday` and `sunday` and `MyFirstTool` for `my_first_tool`.

## Upgrade simulation

A fixture initially returned the absolute difference of two numbers. Its original assertion required `distance(2, 5)` to return `3`. A second version used simple subtraction and changed the test expectation to `-3`. That version built successfully on its own. The previous bundle supplied as `--baseline` caught the regression and blocked the new output. A later upgrade test also preserved a case removed from an intervening release.

## Reproduce

~~~sh
npm test
node bin/rsprout.mjs build examples/javascript-algorithms --trust --out generated/check-js
node bin/rsprout.mjs build examples/python-upstream --trust --out generated/check-py
node generated/check-js/verify.mjs
node generated/check-py/verify.mjs
~~~

The local test suite passed all 48 tests. It includes Git branch, tag and pinned commit resolution, assertion extraction, input validation, mixed-language operation, MCP request framing, reproducible selection, failed-example exclusion, the baseline simulation and rejection of a changed manifest.

## Boundaries

This environment could not reach GitHub via Git HTTPS. The importer was exercised with a temporary Git repository and local transport substituted in the test harness. Actual Git clone, fetch, tree traversal and batch blob reads were used. The public GitHub URL path still needs an online end-to-end run. The results above came from exact local copies of the selected GitHub files.

The verifier is part of RSprout. No third-party desktop assistant or full conformance suite was used. The examples establish observed behavior for those calls on the tested platform. They do not establish whole-project compatibility or isolation against malicious source.
