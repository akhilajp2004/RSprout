# Pick an example

Run commands from the repository root after checking the selected code. Every build needs a new output directory. The `--trust` option permits local execution.

## 1. Packing boxes • JavaScript

Read [the calculator](first-tool/packing.mjs) and [four expected answers](first-tool/packing.test.mjs). The first command scans the files without running them. The build tests the generated server. The final command uses a new input.

~~~sh
node bin/rsprout.mjs scan examples/first-tool --review
node bin/rsprout.mjs build examples/first-tool --out generated/packing --trust
node generated/packing/server.mjs --call boxesNeeded '{"items":73,"capacity":12}'
~~~

Expected value **7**. Change the item count to 72 and you should get **6**.

## 2. Comparing words • JavaScript Algorithms

[Levenshtein distance](javascript-algorithms/src/algorithms/string/levenshtein-distance/levenshteinDistance.js) counts the fewest insertions, deletions and substitutions needed to turn one word into another. This build selects only that function.

~~~sh
node bin/rsprout.mjs scan examples/javascript-algorithms --only levenshteinDistance --review
node bin/rsprout.mjs build examples/javascript-algorithms --only levenshteinDistance --min-tests 5 --out generated/words --trust
node generated/words/server.mjs --call levenshteinDistance '{"a":"kitten","b":"sitting"}'
~~~

Expected value **3**. Replace k with s, replace e with i, then add g.

## 3. Converting names • Python

[Boltons](python-upstream/boltons/strutils.py#L79) includes a short function that turns an underscored name into a class-style name. Its documentation includes an example with a known result. You need Python 3.9+ available as `python3`.

~~~sh
node bin/rsprout.mjs scan examples/python-upstream --only under2camel --review
node bin/rsprout.mjs build examples/python-upstream --only under2camel --out generated/names --trust
node generated/names/server.mjs --call under2camel '{"under_string":"order_history"}'
~~~

Expected value **OrderHistory**.

## 4. Catch a mistake before it reaches an assistant

First build the packing example above. Make a disposable copy of the sample in a new folder.

~~~sh
cp -R examples/first-tool generated/changed-packing
~~~

In that copy change `Math.ceil` to `Math.floor`. Also change the last two expected answers to `1` and `2`. Now the rewritten tests accept the wrong rounding rule. Run an upgrade check against the version that counted partly filled boxes.

~~~sh
node bin/rsprout.mjs build generated/changed-packing --out generated/packing-v2 --baseline generated/packing --trust
~~~

**Expected outcome** — the build stops with a regression in `boxesNeeded`. The old tests still expect 13 items in boxes of 12 to require two boxes. The original server stays intact.

[Back to the README](../README.md) · [Technical guide](../docs/guide.md) · [Upstream sources and licenses](../THIRD_PARTY.md)

