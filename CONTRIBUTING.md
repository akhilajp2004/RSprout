# Contributing to RSprout

The easiest first contribution is a tiny example of a function that RSprout should recognize. Keep it self-contained, with a test that shows the exact input and expected answer.

1. Check [open issues](https://github.com/akhilajp2004/RSprout/issues) for related work.
2. Fork the project. Install Node.js 24, Git and Python 3.9 or newer as `python3`.
3. Run `npm test` from the repository root. There are no dependencies to download.
4. Add a small regression test under `test/`. Confirm that it fails for the reason you expect, then make the change and rerun the tests.
5. In your pull request, include the problem, an example, the behavior before and after, and the checks you ran. Use synthetic data and code you can share.

## Where to start

| Task | Files |
| --- | --- |
| Read repositories | [input.mjs](src/input.mjs) |
| Recognize JavaScript tests and functions | [assertions.mjs](src/assertions.mjs) and [discover.mjs](src/discover.mjs) |
| Recognize Python examples | [python_scan.py](src/python_scan.py) |
| Generate a server | [build.mjs](src/build.mjs) |
| Check real tool calls | [verify.mjs](src/verify.mjs) |
| Improve the review page | [report.mjs](src/report.mjs) |

## Design rules

- Scanning must never run code from a project, install packages or import its modules.
- If a test cannot be tied to a function reliably, skip it and explain the limitation.
- Check the generated server over MCP. A successful build alone cannot establish that the assistant gets the expected result.
- Keep the original upstream files in `examples/javascript-algorithms` and `examples/python-upstream` byte-identical. For new cases use a new folder or an inline test fixture.
- Keep personal information, credentials, private source and machine-specific paths out of issues, examples and reports.

