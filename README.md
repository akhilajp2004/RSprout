<p align="center">
  <img src="docs/brand/banner.png" width="100%" alt="RSprout — a green seedling growing from a computer chip">
</p>

<h1 align="center">Give your AI assistant a tool you already trust.</h1>

<p align="center">RSprout turns small JavaScript and Python functions into tools an assistant can call.<br>It checks the answers against the project's own examples before handing you a working server.</p>

<p align="center">
  <a href="#try-it-in-five-minutes"><strong>Quick start</strong></a> &nbsp; · &nbsp;
  <a href="examples/README.md"><strong>Examples</strong></a> &nbsp; · &nbsp;
  <a href="docs/guide.md"><strong>Technical guide</strong></a> &nbsp; · &nbsp;
  <a href="docs/validation.md"><strong>Test results</strong></a> &nbsp; · &nbsp;
  <a href="CONTRIBUTING.md"><strong>Contribute</strong></a>
</p>

## What does that mean?

Imagine you run a small online shop. You already have a calculator that knows how many boxes are needed to pack an order. You want to use it from a chat.

> **You** &nbsp; I have 73 mugs. Each box holds 12. How many boxes do I need?
>
> **Assistant** &nbsp; You need **7 boxes**. Six hold 72 mugs, and the last mug needs its own box.

With RSprout, your assistant can call **your calculator** to get that number. You can check exactly which code ran and which examples it passed. The [calculator](examples/first-tool/packing.mjs) and [its four checks](examples/first-tool/packing.test.mjs) are included here.

**MCP** stands for [Model Context Protocol](https://modelcontextprotocol.io/). Think of it as a common plug that lets an AI app use outside tools. A **server** here is a small program on your computer that answers requests from the app. RSprout builds that program for you.

## How it works

| Stage | What RSprout does | What you get |
| --- | --- | --- |
| **1 · Find** | Looks for self-contained functions and examples with known answers in a GitHub project or local folder. | A list you can review without running project code. |
| **2 · Build** | Works out the inputs for each selected function, then packages the code after your approval. | A local server with named tools. |
| **3 · Check** | Starts the server and sends it the same questions used in the original tests. | A report showing the examples, expected answers and skipped items. |
| **4 · Connect** | Prints the settings for your AI app. | A tool your assistant can call with new inputs. |

One wrong answer excludes the entire function. If you specifically requested that function, the build stops and tells you why.

## Try it in five minutes

You need **[Node.js](https://nodejs.org/) 22.13 or newer**. Node 24 is a good choice. The first example works offline after download, without an AI account, API key or `npm install`.

### 1. Get the project

[Download the ZIP](https://github.com/akhilajp2004/RSprout/archive/refs/heads/main.zip), extract it and open a terminal in the extracted folder. If you use Git, you can instead run these commands.

~~~sh
git clone https://github.com/akhilajp2004/RSprout.git
cd RSprout
~~~

### 2. Inspect the calculator

~~~sh
node bin/rsprout.mjs scan examples/first-tool --review
~~~

Look for `boxesNeeded`, its two inputs (`items` and `capacity`) and the four expected answers. For example, 13 mugs should need two boxes of 12.

> [!IMPORTANT]
> `scan` reads code. `build --trust` runs the selected code. Review it first and only build projects you trust. The execution limits cannot safely isolate malicious code.

### 3. Build the tool and ask a new question

~~~sh
node bin/rsprout.mjs build examples/first-tool --out generated/packing --trust
node generated/packing/server.mjs --call boxesNeeded '{"items":73,"capacity":12}'
~~~

Look for **`"value": 7`**. The response also identifies the source file, the line where the function starts and the number of examples it passed. Try changing 73 to 72. The answer should drop to 6.

### 4. See the evidence

~~~sh
node generated/packing/verify.mjs
~~~

Expected result for a fresh build

~~~json
{"checks":4,"baselineChecks":0}
~~~

Open **`generated/packing/report.html`** in your browser. You can inspect the inputs and expected answers, copy a test case or trace it back to the source. To build again, choose a new output folder. RSprout leaves the existing version in place.

### 5. Connect your assistant

~~~sh
node generated/packing/server.mjs --config
~~~

1. Open your AI app's local MCP server settings.
2. If the app accepts `mcpServers` JSON, merge the printed entry with your existing settings. Otherwise copy the printed `command` and `args` into the corresponding fields.
3. Restart the app and ask it to **use `boxesNeeded` for 73 mugs in boxes of 12**. Look for the tool call in the conversation.

Keep the server folder in place. If you move it, run `--config` again to get the new paths. Your AI app controls what it sends to its model provider.

## Try a real GitHub project

These examples use selected files from two open-source projects. The files are included so you can reproduce the results offline.

| Project | Ask the tool | Answer | Verified tools | MCP checks |
| --- | --- | --- | ---: | ---: |
| [JavaScript Algorithms](https://github.com/trekhleb/javascript-algorithms) | How many edits turn `kitten` into `sitting`? | `3` | 10 | 119 |
| [Boltons](https://github.com/mahmoud/boltons) | Convert `order_history` to a class name. | `OrderHistory` | 1 | 1 |

**[Run these examples →](examples/README.md)** &nbsp; · &nbsp; [Check a public GitHub URL](docs/guide.md#use-a-github-url) &nbsp; · &nbsp; [See the validation notes](docs/validation.md)

The 120 checks cover extracted examples from those files. The four packing checks are separate. See [source revisions and licenses](THIRD_PARTY.md) for details.

## What happens when the code changes?

Suppose a future update rounds down and says that 13 mugs will fit in one box of 12. If someone also changes the test to expect one box, the new code passes its own test.

RSprout can keep the **previous working version** as a reference. During the next build it repeats the older questions too. The old answer was two boxes, so RSprout flags the change before you switch servers.

~~~sh
node bin/rsprout.mjs build examples/first-tool --out generated/packing-v2 --baseline generated/packing --trust
~~~

[Reproduce the faulty update yourself](examples/README.md#4-catch-a-mistake-before-it-reaches-an-assistant)

## Will it work with my project?

**A good fit** is a function with plain inputs and outputs, such as a calculator, a text formatter or a list sorter. It needs examples that RSprout can read directly from JavaScript tests, Python doctests or simple pytest assertions.

**Outside the current scope** are full web apps, TypeScript, database connections, logins, shell commands and functions that rely on complex setup. Some tests use variables or mocks the scanner cannot trace. If a project produces no tools, try a smaller folder or add a direct example with a known answer.

<details>
<summary><strong>What do I need to install?</strong></summary>

- Node.js 22.13+ runs the converter and the generated servers.
- Python examples also need Python 3.9+ available as `python3`.
- Git and network access are needed to read public GitHub URLs. For private code, point the scanner at a local checkout.
- No hosted RSprout service is required. Keep generated reports private if your tests contain sensitive data.

</details>

<details>
<summary><strong>What does a passing check prove?</strong></summary>

It shows that the generated server gave the recorded answer to that particular question. It cannot guarantee every possible input. The inferred input types may be too broad or too narrow. Run your project's own test suite as usual.

</details>

<details>
<summary><strong>How do I test or extend RSprout?</strong></summary>

With Node.js, Python and Git installed, run `npm test` in the repository root. See the [contribution guide](CONTRIBUTING.md) for a map of the code and the [technical guide](docs/guide.md) for supported syntax, checks and limits.

</details>

---

<p align="center">
  <img src="docs/brand/logo.png" width="72" alt="RSprout logo"><br>
  <strong>RSprout</strong> · <a href="https://github.com/akhilajp2004">akhilajp2004</a> · <a href="LICENSE">MIT license</a><br>
  <a href="https://github.com/akhilajp2004/RSprout/issues">Report an issue</a> &nbsp; · &nbsp;
  <a href="CONTRIBUTING.md">Help improve RSprout</a> &nbsp; · &nbsp;
  <a href="THIRD_PARTY.md">Credits</a>
</p>
