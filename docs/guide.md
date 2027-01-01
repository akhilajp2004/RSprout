# RSprout technical guide

**Turn GitHub code into tested MCP tools.**

RSprout reads a public GitHub repository or local checkout, extracts supported assertions, infers input schemas and builds a standalone [MCP](https://modelcontextprotocol.io/) server. It starts the new server and replays the examples over stdio before releasing the output directory.

**Keep working behavior across releases.** Pass a previous bundle as a baseline. If an update changes both a function and its tests to accept an incorrect answer, RSprout still checks what the previous version promised. It also catches missing tools and renamed parameters.

## Try the offline samples

Use **Node.js 22.13+**, preferably 24. Install **Python 3.9+** as `python3` for Python discovery and execution. Git is needed for GitHub URLs. The samples, parser and test runner are included. You can skip package installation.

From the extracted project directory, review the code and examples.

~~~sh
node bin/rsprout.mjs scan examples/javascript-algorithms --only levenshteinDistance --review
node bin/rsprout.mjs scan examples/python-upstream --only under2camel --review
~~~

Build from reviewed sources. The following JavaScript sample uses all ten eligible functions. Remove `--trust` to prevent execution or use `scan` for inspection alone.

~~~sh
node bin/rsprout.mjs build examples/javascript-algorithms --out generated/algorithms --trust
node generated/algorithms/server.mjs --call levenshteinDistance '{"a":"saturday","b":"sunday"}'
node generated/algorithms/verify.mjs
node generated/algorithms/server.mjs --config
~~~

The example returns `3` with the source commit, file, line, number of extracted examples and manifest digest. The verifier checks all 119 JavaScript examples. Open `generated/algorithms/report.html` for the searchable review and links to the original assertions.

~~~sh
node bin/rsprout.mjs build examples/python-upstream --out generated/boltons --trust
node generated/boltons/server.mjs --call under2camel '{"under_string":"my_first_tool"}'
~~~

The Python example returns `MyFirstTool`. Start each new build in a fresh output directory. Existing output is never replaced.

## Use a GitHub URL

For a small reproducible example, select the [Levenshtein distance implementation](https://github.com/trekhleb/javascript-algorithms/tree/85293e3e2b88f4d2ce330d956b139cf628aa1e82/src/algorithms/string/levenshtein-distance) and its tests. These commands use a POSIX shell. Direct Git access requires an online environment with public GitHub HTTPS access.

~~~sh
repo=https://github.com/trekhleb/javascript-algorithms
commit=85293e3e2b88f4d2ce330d956b139cf628aa1e82
part=src/algorithms/string/levenshtein-distance

node bin/rsprout.mjs scan "$repo" --ref "$commit" --subdir "$part" --review
~~~

Check the selected source and expected results. Then build with the same commit.

~~~sh
node bin/rsprout.mjs build "$repo" --ref "$commit" --subdir "$part" \
  --only levenshteinDistance --min-tests 5 --out generated/distance --trust
~~~

For a private project, point the same command at a **local checkout** instead of providing credentials. For any review, add `--lock` with the scan's `sourceDigest` to ensure the scanned source set has stayed byte-for-byte identical. A digest covers the source files read and their relative paths, including tests. It excludes ignored files, build options and dependency environments.

## Connect an assistant

Run `node generated/algorithms/server.mjs --config` from this project. Merge the printed entry into an MCP client that accepts `mcpServers` JSON. Move the server folder before generating this config so the printed paths remain valid. For clients with separate command and arguments fields, use the printed Node executable as the command and the absolute path of `server.mjs` as its only argument. Restart the client and ask it to calculate the edit distance between “saturday” and “sunday.”

A client can also launch the converter itself. This version rebuilds in a temporary directory, runs all MCP checks, removes the directory, then serves the verified tools from memory. The lock is mandatory. This costs extra startup time, especially for remote repositories. Use the standalone bundle if your client has a short startup timeout.

~~~sh
node bin/rsprout.mjs serve examples/javascript-algorithms \
  --only levenshteinDistance --trust \
  --lock 342c35c7f8a742affa528c52bc0ae93ab539bd19912ebd0d6a7b67b2bd5d5fa7
~~~

This command waits for newline-delimited MCP requests on standard input. Use absolute paths for both the script and local project when configuring a client. The server supports tools/list, tools/call, the 2025-11-25 initialization flow and 2026-07-28 request metadata and discovery.

## Protect upgrades

~~~sh
node bin/rsprout.mjs build ./my-project --out ./v1 --trust
# After reviewing a later revision of the same project
node bin/rsprout.mjs build ./my-project --out ./v2 --baseline ./v1 --trust
node bin/rsprout.mjs verify ./v2 --trust
~~~

The previous bundle is read as data during an upgrade. Its code is never run by `--baseline`. Historical cases are carried forward and deduplicated by argument and expected result. When you accept a new tool, use `--allow-new`. Select only the wanted names with `--only name1,name2`. A deliberately breaking change requires a separate reviewed baseline. For local directories, check for yourself that both versions came from the same project.

## Standalone discovery

For TypeScript, the scanner strips erasable types before looking for JavaScript assertions. See [full projects](projects.md) for imported code, Ruby and recipe examples.

| Source | Accepted examples | Limits |
| --- | --- | --- |
| JavaScript ES modules and common CommonJS exports | Direct Jest or Vitest equality assertions, and simple Node assert calls with relative imports | Synchronous functions, simple parameters and self-contained logic. Some primitive file constants can be included. |
| Python | Literal doctest inputs and expected results, and simple imported pytest equality assertions | Standalone definitions with positional parameters, supported expressions, built-ins and selected methods. |
| Other projects | Use scan to see the eligibility report | TypeScript, web apps, authenticated services, framework setup, shell commands and dependency-heavy code require other adapters. |

Supported examples use JSON-compatible arguments and expected values. Discovery skips unsupported syntax, many fixtures, mutable shared values, mocks and dynamic assertions. Examples can be a fraction of a test file. The JS parser looks in test directories and files named with a test or spec suffix. Python requires selected doctests or direct test functions. Code that depends on module setup can behave differently when extracted.

The input schema reflects observed values, so it can be too narrow or too broad for other inputs. One failing extracted example drops that function. A failing named selection or historical comparison stops the build. The server validates inputs, checks its manifest digest and repeats the examples at startup. `--call` is a local convenience. `verify.mjs` uses the actual MCP wire protocol, including text and structured results.

## Trust and operational limits

- **Use only reviewed code and bundles.** The worker processes, AST filters, timeouts and memory limits are precautions. They cannot safely run malicious code. Use a disposable isolated environment without credentials for unfamiliar projects.
- Scan reads source without importing project modules or invoking package managers and test runners. GitHub acquisition uses a temporary shallow clone, without hooks, checkout, credential helpers or submodules. Subdirectory selection limits the files read after cloning. It does not cap download size.
- Tools run locally in short-lived processes. A JavaScript case has a 250 ms VM budget. Worker batches have a 3.5 second wall limit. Python resource limits depend on the host. No long-running jobs or concurrent processing are intended.
- Limits include 4,000 source files, 256 KiB per file, 32 MiB total scanned source, 64 tools, 48 current examples per function, 80 distinct historical cases per function and 512 checks per bundle. Requests use a 1 MiB line limit, with 32 KiB for input arguments and 64 KiB for each tool value.
- Bundles include selected code and examples. Reports can expose data from your tests. Check for private data and review upstream license terms before sharing. Snapshot licenses are included automatically for the two complete bundled examples. For new projects, include all applicable license notices yourself.
- A manifest hash detects accidental edits. A party able to replace a bundle can also replace its hash. Review where bundles come from. Passing examples do not establish correctness on all other inputs.

## Development

Run `npm test` with Node 24+, Python, Ruby and Git installed. No network connection is required. See [validation](validation.md) for observed results and [third-party notices](../THIRD_PARTY.md) for exact upstream revisions. The RSprout code is MIT licensed.
