# Turn part of a large project into an MCP tool

Imagine asking an assistant to shorten a paragraph the same way your Rails website does. The rule already lives in Rails. RSprout loads that code, calls it with sample text, then sends those same requests to a new MCP server and checks every answer.

**Use Git and Node 24+**. For Python or Ruby, install a compatible interpreter as `python3` or `ruby`. An upstream project may require a newer version than RSprout. Review the revision, imported modules and examples before running anything. Use a disposable environment without credentials. **Project mode runs native code with your permissions** at build time, verification, startup and on each call. It has no sandbox.

## Two ways to choose tools

| Language | Discover from upstream tests | Choose exports and supply cases |
| --- | --- | --- |
| JavaScript | Direct Jest, Vitest and selected Node assertions | ES modules and CommonJS |
| TypeScript | The same patterns with erasable types | Local TS imports, including common `.js` paths mapped to `.ts` |
| Python | Supported doctests and simple pytest assertions | Package imports, including relative imports |
| Ruby | Use a recipe | Class methods or instance methods with a JSON receiver |

### 1. Use examples already in the repository

Tailwind needs to split a string at separators while keeping quoted or nested parts together. Here we select its `segment` function. RSprout reads the expected answers from the checked-out tests.

~~~sh
node bin/rsprout.mjs project https://github.com/tailwindlabs/tailwindcss \
  --ref b24457a9f4101f20a3c3ab8df39debe87564fe8a \
  --language ts --only segment --out generated/tailwind --trust-project
~~~

For your own checkout, run `node bin/rsprout.mjs scan ./your-repo --native --wide --review` first. Inspect the committed source separately, including imports. Use the same directory with `project` and a full commit ID from `git rev-parse HEAD` inside that repository. Local edits outside the commit are excluded. `--subdir` narrows discovery while preserving the rest of the checkout for imports.

### 2. Pick an export and write down correct answers

~~~sh
node bin/rsprout.mjs project https://github.com/rails/rails \
  --recipe recipes/rails.json --out generated/rails --trust-project
node generated/rails/verify.mjs
~~~

Read [the Rails recipe](../recipes/rails.json). For `String#squish`, the first argument is the string itself. For `Class.method`, all arguments go to the method. Every `cases` entry pairs an array of arguments with the expected answer. Parameter names become the fields an assistant can fill in. Python's optional `base` sets the package search directory. All entry files are relative to the repository root.

These are **RSprout-authored checks**, labeled `[recipe]` in the generated data. Keep them independent of the implementation. For example, the [date-fns recipe](../recipes/date-fns.json) includes century years because 1900 and 2000 behave differently.

## Use the server

Open `report.html` in the output folder. Review the tools, source and checked examples. Start `node /absolute/path/to/generated/rails/server.mjs` from an MCP client as described in the [quick start](../README.md#try-it-in-five-minutes). Keep the entire generated folder together. Use `--baseline` on the next build to replay old examples as well.

## What happens to a large repository?

- RSprout checks out one exact Git commit, removes Git metadata and packages its tracked files in `project/`. It skips submodule contents and LFS downloads. Check licenses and private data before sharing a bundle.
- Startup compares the file tree with the build fingerprint. This detects accidental changes. It cannot establish that code is trustworthy.
- No package installation or app boot step runs automatically. The selected code must load in the worker. Python disables site packages and Ruby disables automatic gem loading. Browser APIs, framework setup, path aliases and external services may need a separate integration.
- The tree budget is 120,000 files, 1 GiB total, 128 MiB per file after checkout. Git may transfer more before these checks. Automatic discovery uses the wide scan budget of 24,000 sources, 192 MiB total and 256 KiB per source. A recipe goes straight to named files.
- Each server supports up to 64 tools and 512 combined checks, with at most 48 current cases per tool. Workers have an eight-second native timeout. Use several small servers for unrelated jobs.

## Reproduce the benchmark

[View whole-project runs](https://github.com/akhilajp2004/RSprout/actions/workflows/projects.yml) or inspect [all nine targets](../benchmark/run.mjs) and [seven recipes](../recipes). In a disposable environment, run the following from the root.

~~~sh
npm test
node benchmark/limits.mjs
node benchmark/run.mjs --trust-project
~~~

The first two commands work offline. The last downloads pinned checkouts one at a time, builds a server for each, verifies calls over MCP, prints a table and removes the temporary folders. A failure leaves the command with a nonzero exit status. File counts include resources. The check counts cover selected functions only. They do not measure application test coverage.
