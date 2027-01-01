# RSprout 0.2 validation

**9 of 9 repositories passed** · 38,094 files across the checkouts · 31 tools · 183 verified MCP calls

[View the recorded run](https://github.com/akhilajp2004/RSprout/actions/runs/53137176035) · [Inspect the exact targets](../benchmark/run.mjs)

| Repository | Language | Checks from | Files | Tools | Passed | Seconds |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| Tailwind CSS | TypeScript | Upstream | 520 | 1 | 13 | 2.6 |
| JavaScript Algorithms | JavaScript | Upstream | 679 | 10 | 119 | 5.6 |
| [VS Code](../recipes/vscode.json) | TypeScript | Recipe | 21,777 | 3 | 9 | 11.1 |
| [Excalidraw](../recipes/excalidraw.json) | TypeScript | Recipe | 1,483 | 3 | 8 | 3.6 |
| [date-fns](../recipes/date-fns.json) | TypeScript | Recipe | 1,727 | 1 | 4 | 1.7 |
| [Django](../recipes/django.json) | Python | Recipe | 6,885 | 3 | 7 | 3.0 |
| [Boltons](../recipes/boltons.json) | Python | Recipe | 114 | 3 | 6 | 1.1 |
| [Rails](../recipes/rails.json) | Ruby | Recipe | 4,761 | 3 | 7 | 2.9 |
| [Lodash](../recipes/lodash.json) | JavaScript | Recipe | 148 | 4 | 10 | 1.7 |

We chose the functions in advance. RSprout extracted 132 checks from upstream tests for 11 tools. For 20 more tools, we supplied 51 examples in recipes. Each time includes checkout, build and verification on one GitHub runner. The largest checkout was VS Code at 366.7 MiB. These results cover the selected functions only. They say nothing about whether a whole application boots or all its tests pass.


[Whole-project benchmark runs](https://github.com/akhilajp2004/RSprout/actions/workflows/projects.yml) · [Reproduce the checks](projects.md#reproduce-the-benchmark)

The local suite passed 54 tests. A separate offline TypeScript fixture passed 512 MCP checks across 64 tools. One extra case or tool was rejected. The live benchmark lists upstream assertions separately from recipe cases.

# RSprout 0.1 validation

[View the successful GitHub Actions run](https://github.com/akhilajp2004/RSprout/actions/runs/53135318111) · [Latest checks](https://github.com/akhilajp2004/RSprout/actions/workflows/ci.yml)

RSprout passed 48 project tests and verified 124 examples across three generated servers. The project tests cover the converter itself. The examples check the tools it builds.

| Input | Tools built | Verified examples |
| --- | ---: | ---: |
| [Packing calculator](../examples/first-tool/packing.mjs) | 1 | 4 |
| [JavaScript Algorithms](https://github.com/trekhleb/javascript-algorithms/tree/85293e3e2b88f4d2ce330d956b139cf628aa1e82), twelve selected algorithms and their tests | 10 | 119 |
| [Boltons](https://github.com/mahmoud/boltons/blob/d31d821d56c8f7756af9c30a864077f2e5855321/boltons/strutils.py), one Python module | 1 | 1 |

## Live GitHub import

The GitHub-hosted Ubuntu runner used Node.js 24 to download a pinned revision of JavaScript Algorithms, check the source digest, build a tool for Levenshtein distance and verify it over MCP. Those 11 examples are already in the 119 above. The [read-only workflow](../.github/workflows/ci.yml) repeats the live check on pushes to main. Pull requests use the offline examples.

## What was checked

1. All 27 upstream files, including both licenses, matched their [recorded Git blob IDs](../examples/snapshots.json). Local verification used Node.js 24.22.1, Python 3.9.6 and Git on macOS.
2. The converter extracted functions and examples, ran them in workers and started each generated server in a separate process.
3. The verifier checked MCP initialization, discovery, tool names and required parameters over standard input and output. For every example, it checked the structured value against the expected answer and confirmed that the text result matched the structured response.
4. Only a passing server was moved to the output folder. Each bundle includes a searchable HTML report, JSON report, source manifest, digest, server and verification scripts.
5. Separate calls returned 7 boxes for 73 mugs packed 12 to a box, 3 edits between “kitten” and “sitting”, and OrderHistory for order_history.

## Upgrade simulation

A fixture initially returned the absolute difference of two numbers. It expected distance(2, 5) to return 3. A second version used subtraction and changed the test to expect −3. The new version passed its own test. Supplying the previous server as a baseline caught the change and blocked the upgrade. Another test preserved an example that disappeared from an intervening release.

[Try the packing calculator regression](../examples/README.md#4-catch-a-mistake-before-it-reaches-an-assistant)

## Reproduce locally

Review the examples first. Run these commands from the repository root with Node.js, Git and Python installed. Use a fresh output folder for each build.

~~~sh
npm test
for project in first-tool javascript-algorithms python-upstream; do
  node bin/rsprout.mjs build "examples/$project" --trust --out "generated/check-$project"
  node "generated/check-$project/verify.mjs"
done
~~~

## Limits

The scanner skipped Cartesian product and matrix rotation because it could not follow the intermediate variables in their tests. Boltons contributed one supported standalone function, under2camel. These checks cover selected examples. Neither full upstream test suite was run.

The verifier is part of RSprout. No third-party desktop assistant or full conformance suite was used. Passing the examples cannot guarantee other inputs or isolation against malicious code.
