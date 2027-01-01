# RSprout MCP servers

Build the two servers using the commands in [the technical guide](guide.md#try-the-offline-samples), then run the commands below from the generated folder. Use Node.js 24 and add Python 3.9+ on PATH for the Boltons server. No npm install or API key is needed. The servers execute extracted code. Run only trusted copies.

| Folder | Sample | Tools | Checked examples |
| --- | --- | ---: | ---: |
| `algorithms` | [JavaScript Algorithms](https://github.com/trekhleb/javascript-algorithms/tree/85293e3e2b88f4d2ce330d956b139cf628aa1e82) | 10 | 119 |
| `boltons` | [Boltons](https://github.com/mahmoud/boltons/tree/d31d821d56c8f7756af9c30a864077f2e5855321) | 1 | 1 |

Open the `report.html` file in either folder for the exact examples and links to upstream source. 

~~~sh
node algorithms/verify.mjs
node algorithms/server.mjs --call levenshteinDistance '{"a":"saturday","b":"sunday"}'
node algorithms/server.mjs --config
~~~

The result includes `"value": 3`. The last command generates a local MCP client configuration. Use the full printed server entry for clients with an `mcpServers` setting, or configure the command and argument paths separately in your client.

~~~sh
node boltons/verify.mjs
node boltons/server.mjs --call under2camel '{"under_string":"my_first_tool"}'
node boltons/server.mjs --config
~~~

The Python tool returns `"value": "MyFirstTool"`. These tools are extracted from selected source files. They cover the examples shown in their reports. They do not expose either entire library. Each server directory has its own runtime and upstream license.
