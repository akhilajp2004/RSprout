# From a GitHub URL to an MCP server

RSprout 0.3 can choose functions and build a local server without a recipe, API key or model. Give it the **repository URL**. You can try a real package that turns text into a URL slug.

~~~sh
node bin/rsprout.mjs https://github.com/sindresorhus/slugify
~~~

Run this in the RSprout folder with Node.js 24+, Git and a running local Docker Linux engine. Install Python 3.9+ as `python3` for Python discovery. The first build can take a few minutes while Docker downloads runtime images. No global package installation is required.

## Open the result

The command prints JSON with an absolute `out` directory, the exact Git revision, `mode`, tool names and check counts. New builds use a fresh directory under `generated/`. Look inside that directory for these files.

| File | Purpose |
| --- | --- |
| `mcp.json` | Merge its `mcpServers` entry into your local MCP client. Keep the folder in place. |
| `server.mjs` | Run `node server.mjs --list` to see inputs or `node server.mjs` to start stdio. |
| `tests.json` | Inspect every example used for final verification, including its source. |
| `verify.mjs` | Run `node verify.mjs` to replay the checks over MCP. |
| `report.html` | Browse examples, source locations and skipped candidates offline. |
| `manifest.json` | Inspect the source commit, dependency versions, image IDs and test evidence. |

For example, if the generated list includes `slugify` with a `string` input, try `node server.mjs --call slugify '{"string":"A new idea"}'` from the output directory.

**Check the mode.** In `auto` the server runs selected project functions. In `index-only` it searches a static selection of filenames and documentation, with no project code execution. This happens if Docker is unavailable, sources are unsupported or no candidate passes. The command prints a reason. Use `--require-code` to fail instead. Index tools list up to eight matches at a time, from up to 10,000 paths and 2,000 documentation lines.

## What runs automatically?

1. Git fetches the default branch tip without submodule contents or LFS downloads. RSprout records the full SHA. Pass `--ref` with that SHA to select a known commit, or use `node bin/rsprout.mjs auto ./my-git-folder` for local committed code.
2. The scanner looks for simple exported JavaScript and TypeScript functions, Python functions and common Ruby methods. It ranks candidates by available tests, names, module location and signature. It avoids common setup and mutation names. These are heuristics. Discovery considers up to 3,000 JS, TS and Ruby source modules beyond the upstream assertion scan. It tries up to 20 candidates and packages up to six tools.
3. A separate network-enabled resolver uses a temporary directory containing filtered dependency declarations. It supports up to 32 direct npm registry dependencies from the root package, with lifecycle scripts disabled, or simple PyPI requirements with wheels from `pyproject.toml` or `requirements.txt`. It records resolved versions. It does not reproduce every upstream lockfile or install gems, build native extensions, configure services or handle every monorepo. Local imports use the full checkout.
4. Each probe and tool call runs in a fresh non-root Docker container. Network access is disabled, the checkout is read-only, and CPU, memory, process and time limits apply. These controls reduce risk. Use a disposable machine for unfamiliar code. The process needs access to a local Docker daemon. Avoid sensitive repositories. Treat tool outputs and documentation as untrusted data.
5. RSprout checks compatible upstream answers first. It varies inputs based on examples, argument names and type hints. Two independent runs must agree before a new answer becomes a regression case. Without upstream tests, at least two distinct stable results are required. A failed upstream assertion disqualifies the candidate. The generated suite retains up to five upstream examples and three generated cases per tool.
6. RSprout starts the generated server and verifies the tool list, input schemas and responses through MCP before moving the build into its final directory. Generated answers describe observed behavior. A consistently wrong answer can pass a generated regression check. Inspect the evidence before trusting a tool.

The server needs the recorded Docker images locally. Rebuild on another machine or if the images are removed. Dependency ranges can resolve differently on a later build. The explicit [project mode](projects.md) still supports hand-selected functions and runs trusted code directly.

## Reproduce the automatic checks

Run `node benchmark/auto.mjs` for the pinned suite or `node benchmark/auto.mjs slugify --head` to test the live default branch. The [workflow](https://github.com/akhilajp2004/RSprout/actions/workflows/automatic.yml) checks that real functions ran in containers. A search-only server cannot pass. The older [0.2 benchmark](validation.md) used manually selected functions and measures a different workload.

## Automatic conversion results

[GitHub Actions run on 1 January 2027](https://github.com/akhilajp2004/RSprout/actions/runs/53141843352) · [Benchmark source](../benchmark/auto.mjs)

Each build received a repository URL and a commit for reproducibility. RSprout picked the functions and inputs. No recipe or function list was provided.

| Repository | Candidates | Tried | Tools | Upstream checks | Generated checks | MCP calls |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Tailwind CSS | 118 | 14 | 6 | 15 | 18 | 33 |
| JavaScript Algorithms | 139 | 6 | 6 | 30 | 6 | 36 |
| Boltons | 138 | 6 | 6 | 9 | 16 | 25 |
| Rails | 80 | 20 | 4 | 0 | 12 | 12 |
| slugify | 1 | 1 | 1 | 5 | 3 | 8 |
| **Total** | **476** | **47** | **23** | **59** | **55** | **114** |

For example, RSprout found Tailwind’s CSS separator and escape helpers, Boltons’ clamp function and Rails’ whitespace cleanup method. The Rails results measure repeatability only. Each server also passed a separate direct call after the MCP replay.

Two additional checks are excluded from the totals. A live run gave RSprout only the slugify URL and verified eight calls after resolving two npm dependencies. A small local Python project pulled the idna 3.10 wheel and passed three generated checks.
