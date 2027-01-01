import { createHash } from 'node:crypto';

const escape = x => String(x).replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[c]);
const json = x => escape(JSON.stringify(x, null, 2));

function repository(origin, revision) {
  if (typeof origin !== 'string' || typeof revision !== 'string' || !/^[a-f0-9]{40}$/i.test(revision)) return;
  const match = /^https:\/\/github\.com\/([a-z0-9][a-z0-9-]{0,38})\/([\w.-]{1,104})\/?$/i.exec(origin);
  const name = match?.[2].replace(/\.git$/, '');
  if (!name || name === '.' || name === '..') return;
  return 'https://github.com/' + match[1] + '/' + name;
}

function sourceLink(repo, revision, { file, line }) {
  const label = escape(file) + ' · L' + escape(line);
  if (file === '[generated]') return 'Generated regression case ' + escape(line);
  if (file === '[index]') return 'Read-only index';
  if (file === '[recipe]') return 'Recipe case ' + escape(line);
  if (!repo || typeof file !== 'string' || !Number.isSafeInteger(line) || line <= 0 ||
      !file.isWellFormed() || /[\\\u0000-\u001f\u007f]/.test(file)) return label;
  const parts = file.split('/');
  if (parts.some(p => !p || p === '.' || p === '..')) return label;
  const path = parts.map(encodeURIComponent).join('/');
  return `<a href="${escape(`${repo}/blob/${revision}/${path}#L${line}`)}" target="_blank" rel="noopener noreferrer">${label} ↗</a>`;
}

function example(tool, item, index, link) {
  const args = Array.isArray(item.args)
    ? Object.fromEntries(item.args.map((value, i) => [tool.params[i], value]))
    : item.args;
  return `<section class="example">
    <header><h4>Example ${index + 1}</h4><span class="source">${link(item)}</span></header>
    <div class="pair">
      <div class="code">
        <div class="row"><b>Input</b><button type="button" data-copy aria-label="Copy JSON input for ${escape(tool.name)}, example ${index + 1}">Copy JSON</button></div>
        <pre tabindex="0"><code>${json(args)}</code></pre>
      </div>
      <div class="code"><div class="row"><b>Expected output</b></div>
        <pre tabindex="0"><code>${json(item.expected)}</code></pre>
      </div>
    </div>
  </section>`;
}

function toolCard(tool, i, link) {
  const count = tool.examples.length;
  const lang = tool.language === 'catalog' ? 'Repository index' : tool.language === 'js' ? 'JavaScript' : tool.language === 'python' ? 'Python' : tool.language === 'ts' ? 'TypeScript' : 'Ruby';
  return `<article id="tool-${i}" tabindex="-1">
    <header><h3>${escape(tool.name)}</h3><span class="lang">${escape(lang)}</span></header>
    <div class="source">${link(tool)}</div>${tool.description ? "<p>"+escape(tool.description)+"</p>" : ""}
    <p class="params">${tool.params.map(p => `<code>${escape(p)}</code>`).join(' ') || 'No parameters'}</p>
    <details ${i === 0 ? 'open' : ''}>
      <summary>${count} ${count === 1 ? 'example' : 'examples'}</summary>
      ${tool.examples.map((item, j) => example(tool, item, j, link)).join('')}
    </details>
  </article>`;
}

// Only this fixed code runs in the browser. Report data stays in escaped markup.
function controls() {
  const filter = document.querySelector('#filter');
  const cards = [...document.querySelectorAll('article')];
  const links = [...document.querySelectorAll('nav a')];
  const notice = document.querySelector('#notice');
  const labels = cards.map(card => [...card.querySelectorAll('h3, .lang, .params, .source')]
    .map(node => node.textContent).join(' ').toLowerCase());
  function update() {
    const query = filter.value.trim().toLowerCase();
    let matches = 0;
    labels.forEach((label, i) => {
      const found = label.includes(query);
      cards[i].hidden = links[i].hidden = !found;
      if (found) matches++;
    });
    document.querySelector('#matches').textContent = matches + ' of ' + cards.length;
    document.querySelector('#empty').hidden = matches !== 0;
  }
  filter.addEventListener('input', update);
  links.forEach((link, i) => link.addEventListener('click', () => {
    cards[i].querySelector('details').open = true;
    cards[i].focus({ preventScroll: true });
  }));
  document.querySelector('#expand').addEventListener('click', event => {
    const open = event.currentTarget.textContent === 'Expand all';
    for (const card of cards) card.querySelector('details').open = open;
    event.currentTarget.textContent = open ? 'Collapse all' : 'Expand all';
  });
  let timer;
  document.addEventListener('click', async event => {
    const button = event.target.closest('[data-copy]');
    if (!button) return;
    const code = button.closest('.code').querySelector('code');
    let copied = false;
    try {
      await navigator.clipboard.writeText(code.textContent);
      copied = true;
    } catch {
      // File URLs may not get clipboard permissions. Leave a selection for manual copy.
      const range = document.createRange();
      range.selectNodeContents(code);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      try { copied = document.execCommand('copy'); } catch { /* selection remains */ }
    }
    notice.textContent = copied ? 'JSON input copied' : 'Input selected. Press Ctrl+C or ⌘C to copy.';
    clearTimeout(timer);
    timer = setTimeout(() => { notice.textContent = ''; }, 3000);
  });
  update();
}

const styles = `
*{box-sizing:border-box}
:root{--ink:#142838;--muted:#536575;--border:#dbe2e5;--accent:#006354;--tint:#e6f5f0;--mono:ui-monospace,SFMono-Regular,Consolas,monospace}
body{margin:0;background:#f6f8f9;color:var(--ink);font:15px/1.55 system-ui,-apple-system,sans-serif;overflow-wrap:anywhere}
.wrap{width:min(1180px,92%);margin:auto}
[hidden]{display:none!important}
h1,h2,h3,h4,p{margin:0}
h1{font-size:clamp(24px,3.8vw,44px);letter-spacing:-.04em;line-height:1.2;margin:30px 0 10px}
h2{font-size:20px;letter-spacing:-.02em}
h3{font:600 18px/1.4 var(--mono)}
h4{font-size:14px}
a{color:var(--accent);text-underline-offset:3px}
button,input{font:inherit;color:inherit}
button,summary{cursor:pointer}
button{border:1px solid var(--border);border-radius:7px;padding:6px 10px;background:white;font-size:13px;font-weight:600}
button:hover,nav a:hover,summary:hover{background:var(--tint);color:var(--accent)}
:focus-visible{outline:3px solid #cc6708;outline-offset:3px}
header,.row,.brand,nav a{display:flex;align-items:center;justify-content:space-between;gap:12px}
.hero{background:#11293a;color:#fff;padding:28px 0 24px}
header{flex-wrap:wrap}
.brand{font-weight:700;letter-spacing:-.02em;font-size:18px}
.hero p,.hero a{color:#c0d3dc;font:13px/1.5 var(--mono)}
.badge,.lang{background:var(--tint);color:var(--accent);font-size:12px;font-weight:650;border-radius:6px;padding:4px 9px}
.badge{color:#a6f2dc;background:#204744}
.stats{display:grid;grid-template-columns:repeat(4,1fr);gap:18px;padding-top:18px;margin-top:24px;border-top:1px solid #385062}
.stat{font-size:13px;color:#c0d3dc}
.stat strong{display:block;font-size:26px;line-height:1.25;font-variant-numeric:tabular-nums;color:white}
main{display:grid;grid-template-columns:minmax(205px,24%) minmax(0,1fr);gap:32px;padding:32px 0 54px}
aside{align-self:start;position:sticky;top:18px}
aside label{font-weight:700}
#matches,.source,footer{font-size:13px;color:var(--muted)}
input{width:100%;min-height:44px;padding:8px 12px;border:1px solid #aab9c2;border-radius:9px;margin:12px 0}
nav{max-height:calc(100vh - 142px);overflow:auto;padding:3px}
nav a{padding:9px 8px;color:var(--ink);font:13px/1.4 var(--mono);text-decoration:none;border-radius:7px}
nav small{color:var(--muted)}
article,#skipped{scroll-margin-top:22px;background:white;border:1px solid var(--border);border-radius:14px;margin-top:16px;padding:20px 22px;box-shadow:0 2px 4px #11293a05}
article:target{border-color:#2e9282}
.source{margin-top:4px}
.source a{text-decoration-color:#99c5bb}
code,pre{font-family:var(--mono)}
.params{margin:12px 0;font-size:13px}
.params code{display:inline-block;background:#f0f3f5;border-radius:5px;padding:3px 7px;margin:0 2px 4px 0}
summary{font-weight:600;color:var(--accent);font-size:14px;padding:9px 0;border-top:1px solid var(--border)}
.example{margin-top:12px}
.example+.example{border-top:1px solid var(--border);margin-top:22px;padding-top:19px}
.pair{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:10px}
.code{min-width:0;background:#f4f6f8;color:#1e354a;border-radius:9px;padding:8px 14px 13px}
.code+.code{background:#eff8f5;color:#164e44}
.code .row{min-height:32px;font-size:12px;letter-spacing:.03em}
.code button{padding:4px 8px;font-size:12px}
pre{margin:8px 0 0;max-height:18rem;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;font-size:13px;line-height:1.65;tab-size:2}
#empty{margin:24px 0}
#skipped summary{border:none}
.issue{padding:12px 0;border-top:1px solid var(--border)}
footer{border-top:1px solid var(--border);margin-top:26px;padding-top:16px}
#notice:not(:empty){position:fixed;bottom:20px;inset-inline:0;margin:auto;background:var(--ink);color:white;max-width:90%;width:fit-content;padding:10px 16px;border-radius:9px}
@media(max-width:780px){main{display:block;padding-top:20px}aside{position:static;margin-bottom:24px}nav{max-height:155px}.pair{grid-template-columns:1fr}.stats{grid-template-columns:1fr 1fr}article,#skipped{padding:16px}h3{font-size:16px}}
@media print{aside,button,#notice{display:none}main{display:block}.hero,.hero p,.hero a,.stat,.stat strong{background:white;color:black}.example{break-inside:avoid}pre{max-height:none;overflow:visible}}
`;

export function renderReport(report) {
  const { tools, skipped, origin, revision, digest, checks, baselineChecks } = report;
  const repo = repository(origin, revision);
  const title = repo ? repo.slice('https://github.com/'.length) : origin === 'local' ? 'Local project' : origin;
  const link = item => sourceLink(repo, revision, item);
  const script = `(${controls.toString().replace(/\r\n?/g, '\n')})();`;
  const hash = createHash('sha256').update(script).digest('base64');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${hash}'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<title>${escape(title)} · RSprout review</title>
<style>${styles}</style>
</head>
<body>
<div class="hero"><div class="wrap">
<header><div class="brand">
<svg width="34" height="32" viewBox="0 0 34 32" fill="none" stroke="#92e9cd" stroke-width="2.5" stroke-linecap="round" aria-hidden="true">
<path stroke-linejoin="round" d="M17 24v-6C17 8 23 4 32 4c0 9-5 14-15 14ZM17 21C7 21 3 16 2 8c9 0 15 4 15 13Z"/>
<circle cx="17" cy="27" r="3"/></svg>
RSprout</div><span class="badge">✓ Checks passed</span></header>
<h1>${escape(title)}</h1>
<p>MCP tool review &nbsp; / &nbsp; ${repo
    ? `<a href="${repo}/commit/${revision}" target="_blank" rel="noopener noreferrer">${revision.slice(0, 12)} ↗</a>`
    : escape(revision)}</p>
<div class="stats">${[[tools.length, 'Tools'], [checks, 'Checks'], [baselineChecks, 'Baseline checks'], [skipped.length, 'Skipped']]
    .map(([value, label]) => `<div class="stat"><strong>${escape(value)}</strong>${label}</div>`).join('')}</div>
</div></div>
<main class="wrap">
<aside>
<div class="row"><label for="filter">Find a tool</label><span id="matches" role="status"></span></div>
<input id="filter" type="search" placeholder="Name, language or file" autocomplete="off">
<nav aria-label="Tool index">${tools.map((tool, i) =>
    `<a href="#tool-${i}"><span>${escape(tool.name)}</span><small>${tool.examples.length}</small></a>`).join('')}</nav>
</aside>
<div>
<header><h2>Tools and examples</h2><button type="button" id="expand">Expand all</button></header>
<p id="empty" ${tools.length ? 'hidden' : ''}>No matching tools.</p>
${tools.map((tool, i) => toolCard(tool, i, link)).join('\n')}
${skipped.length ? `<details id="skipped"><summary>Skipped (${skipped.length})</summary>${skipped.map(item =>
    `<div class="issue"><code>${escape(item.file)}</code><p>${escape(item.reason)}</p></div>`).join('')}</details>` : ''}
<footer><strong>Digest</strong> &nbsp; <code>${escape(digest)}</code></footer>
</div>
</main>
<div id="notice" role="status"></div>
<script>${script}</script>
</body>
</html>`;
}

