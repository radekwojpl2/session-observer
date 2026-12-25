#!/usr/bin/env node
// Static checks run in CI: every JSON file parses, every JS file compiles,
// every hook command points at a script that exists, and versions are sane.
// Zero dependencies. Exit 1 on any failure.
'use strict';
const vm = require('vm');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const SKIP = new Set(['.git', 'node_modules', '.idea']);
const errors = [];
const fail = msg => errors.push(msg);

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const p = path.join(dir, e.name);
    e.isDirectory() ? walk(p, out) : out.push(p);
  }
  return out;
}
const rel = p => path.relative(ROOT, p).split(path.sep).join('/');
const files = walk(ROOT);

// 1. JSON parses
for (const f of files.filter(f => f.endsWith('.json'))) {
  try { JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { fail(`${rel(f)}: invalid JSON (${e.message})`); }
}

// 2. JS compiles
for (const f of files.filter(f => f.endsWith('.js'))) {
  const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
  if (r.status !== 0) fail(`${rel(f)}: syntax error\n${r.stderr}`);
}

// 3. Inline <script> in the dashboard compiles, and the files it loads are the ones in server/dashboard
const html = fs.readFileSync(path.join(ROOT, 'server', 'dashboard.html'), 'utf8');
[...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)].forEach((m, i) => {
  try { vm.compileFunction(m[1]); } catch (e) { fail(`server/dashboard.html: inline script #${i + 1} does not parse (${e.message})`); }
});

// data: URIs (the inline tab icon) are not files
const refs = [...html.matchAll(/<(?:script[^>]* src|link[^>]* href)="([^"]+)"/g)].map(m => m[1]).filter(r => !r.startsWith('data:'));
for (const r of refs) if (!fs.existsSync(path.join(ROOT, 'server', r))) fail(`server/dashboard.html: ${r} does not exist`);
// scripts and styles only: images (the notification icon) are loaded by code, not by the page
for (const f of walk(path.join(ROOT, 'server', 'dashboard')).map(p => rel(p).slice('server/'.length)).filter(f => /[.](js|css)$/.test(f))) {
  if (!refs.includes(f)) fail(`server/${f}: not loaded by server/dashboard.html`);
}
// no two scripts declare the same top-level name: they share one global scope, so the second file would not load
{
  const declaredIn = new Map();
  for (const ref of refs.filter(r => r.endsWith('.js'))) {
    const source = fs.readFileSync(path.join(ROOT, 'server', ref), 'utf8');
    for (const [, name] of source.matchAll(/^(?:const|let|var|(?:async\s+)?function\*?|class)\s+([A-Za-z_$][\w$]*)/gm)) {
      if (declaredIn.has(name)) fail(`server/${ref}: "${name}" is already declared in server/${declaredIn.get(name)} (the scripts share one scope)`);
      else declaredIn.set(name, ref);
    }
  }
}
// the list of the page's elements the type check takes is handwritten: each is really there, with its tag
{
  const read = name => fs.readFileSync(path.join(ROOT, 'server', 'dashboard', name), 'utf8');
  const elementTypes = new Map([...read('building-blocks/page-elements.d.ts').matchAll(/^ {2}(\w+): HTML(\w*)Element;/gm)].map(([, id, type]) => [id, type]));
  const elementTags = new Map([...html.matchAll(/<!--[\s\S]*?-->|<([a-z0-9]+)\b[^>]*?\sid="([^"]+)"/g)].flatMap(([, tag, id]) => (id ? [[id, tag]] : [])));
  for (const [id, type] of elementTypes) {
    const tag = type === 'Anchor' ? 'a' : type.toLowerCase();
    if (!elementTags.has(id)) fail(`server/dashboard/building-blocks/page-elements.d.ts: server/dashboard.html has no element "${id}"`);
    else if (type && elementTags.get(id) !== tag) fail(`server/dashboard/building-blocks/page-elements.d.ts: "${id}" is a <${elementTags.get(id)}> in server/dashboard.html, not a <${tag}>`);
  }
  for (const id of elementTags.keys()) if (!elementTypes.has(id)) fail(`server/dashboard/building-blocks/page-elements.d.ts: "${id}" of server/dashboard.html is missing`);
}
// each script is strict on its own (they are separate files, so one 'use strict' no longer covers them all)
for (const r of refs.filter(r => r.endsWith('.js'))) {
  const f = path.join(ROOT, 'server', r);
  if (fs.existsSync(f) && !/^'use strict';/.test(fs.readFileSync(f, 'utf8'))) fail(`server/${r}: must start with 'use strict';`);
}

// 4. Hook commands reference existing scripts and never block the agent: Claude Code's hooks (hooks.json) and
//    Codex's (inline in .codex-plugin/plugin.json, as Codex's own plugins write them; their commands also name their
//    agent so the dashboard can tell the sessions apart)
const readHooks = name => JSON.parse(fs.readFileSync(path.join(ROOT, 'hooks', name), 'utf8')).hooks || {};
function checkHooks(name, hooks, rootReference, commandEnd) {
  for (const [event, groups] of Object.entries(hooks)) {
    for (const g of groups) for (const h of g.hooks || []) {
      if (h.type !== 'command') continue;
      const scripts = h.command.split(rootReference + '/').slice(1).map(rest => rest.split(/["'\s]/)[0]);
      if (!scripts.length) fail(`${name} ${event}: the command must start from ${rootReference}`);
      for (const script of scripts) if (!fs.existsSync(path.join(ROOT, script))) fail(`${name} ${event}: missing ${script}`);
      if (h.async !== true) fail(`${name} ${event}: hook must be async so it never blocks the agent`);
      if (!h.command.endsWith(event + commandEnd)) fail(`${name} ${event}: the command must end with "${event}${commandEnd}"`);
    }
  }
}
const hooks = readHooks('hooks.json');
checkHooks('hooks.json', hooks, '${CLAUDE_PLUGIN_ROOT}', '');
const codexPlugin = JSON.parse(fs.readFileSync(path.join(ROOT, '.codex-plugin', 'plugin.json'), 'utf8'));
const codexHooks = codexPlugin.hooks?.hooks || {};
if (!Object.keys(codexHooks).length) fail('.codex-plugin/plugin.json: no hooks under "hooks": { "hooks": { … } }');
checkHooks('.codex-plugin/plugin.json', codexHooks, '${PLUGIN_ROOT}', ' --agent codex');

// 5. Version is semver, and is the one the last release set (release-please writes both files in its release PR)
const plugin = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-plugin', 'plugin.json'), 'utf8'));
if (!/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(plugin.version || '')) fail(`plugin.json: version "${plugin.version}" is not semver`);
const released = JSON.parse(fs.readFileSync(path.join(ROOT, '.release-please-manifest.json'), 'utf8'))['.'];
if (plugin.version !== released) {
  fail(`plugin.json: version "${plugin.version}" differs from the released version "${released}" in .release-please-manifest.json.` +
    ' The version is set by the release PR; do not edit it by hand');
}
if (codexPlugin.version !== plugin.version) fail(`.codex-plugin/plugin.json: version "${codexPlugin.version}" differs from "${plugin.version}"`);
if (codexPlugin.name !== plugin.name) fail('.codex-plugin/plugin.json: name differs from .claude-plugin/plugin.json');

// 5b. The npm package (the `session-observer` command, run with npx) has the plugin's version and name, no
//     dependencies, and ships its command: npm publishes only the files in "files". No devDependencies either: Claude
//     Code installs them with the plugin, for every user. The type checker has its own package.json, in tools/typecheck/.
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
if (pkg.version !== plugin.version) fail(`package.json: version "${pkg.version}" differs from "${plugin.version}"`);
if (pkg.name !== plugin.name) fail('package.json: name differs from .claude-plugin/plugin.json');
for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
  if (pkg[field] && Object.keys(pkg[field]).length) fail(`package.json: has ${field}; the project uses Node built-ins only`);
}
if (pkg.scripts && Object.keys(pkg.scripts).length) fail('package.json: has scripts; there is no build step, and npx would run an install script');
for (const [name, bin] of Object.entries(pkg.bin || {})) {
  if (!fs.existsSync(path.join(ROOT, bin))) fail(`package.json: bin "${name}" points at ${bin}, which does not exist`);
  else if (!fs.readFileSync(path.join(ROOT, bin), 'utf8').startsWith('#!/usr/bin/env node')) fail(`${bin}: must start with "#!/usr/bin/env node" to run as a command`);
  if (!(pkg.files || []).includes(bin)) fail(`package.json: "files" must list ${bin}, or npm leaves bin "${name}" out of the package`);
}

// 5b'. npm shows docs/npm-readme.md (release.yml puts it in place of README.md). The package holds no docs/, so its
//      links and images are full URLs; and it shows both commands and every agent.
{
  const npmReadme = path.join(ROOT, 'docs', 'npm-readme.md');
  if (!fs.existsSync(npmReadme)) fail('docs/npm-readme.md: missing; release.yml publishes it as the npm README');
  else {
    const text = fs.readFileSync(npmReadme, 'utf8');
    for (const [, target] of text.matchAll(/\]\((?<target>[^)\s]+)\)/g)) {
      if (!/^(?:https:\/\/|#)/.test(target)) fail(`docs/npm-readme.md: link "${target}" must be a full https URL; the npm package has no other files`);
    }
    for (const command of ['npx session-observer@latest install', 'npx session-observer@latest update']) {
      if (!text.includes(command)) fail(`docs/npm-readme.md: must show "${command}"`);
    }
    const { AGENT_IDS } = require(path.join(ROOT, 'server', 'lib', 'agents', 'registry.js'));
    for (const id of AGENT_IDS) if (!text.includes(`\`${id}\``)) fail(`docs/npm-readme.md: must name the agent \`${id}\``);
  }
}

// 5c. The command installs and updates every agent: it names the registered agents (it ships alone, so it keeps its
//     own list), and each agent but Claude Code, which installs as a plugin, has an installer (its setup.js).
{
  const registry = require(path.join(ROOT, 'server', 'lib', 'agents', 'registry.js'));
  const listed = /const AGENT_IDS = (\[[^\]]*\])/.exec(fs.readFileSync(path.join(ROOT, 'scripts', 'cli.js'), 'utf8'));
  if (!listed || JSON.stringify(JSON.parse(listed[1].replace(/'/g, '"'))) !== JSON.stringify(registry.AGENT_IDS)) {
    fail(`scripts/cli.js: AGENT_IDS must be ${JSON.stringify(registry.AGENT_IDS)}, as in agents/registry.js`);
  }
  for (const id of registry.AGENT_IDS.filter(agent => agent !== 'claude')) {
    const installer = registry.agentInstaller(id);
    if (!installer || !['isSetUp', 'installed', 'install'].every(name => typeof installer[name] === 'function') || typeof installer.next !== 'string') {
      fail(`server/lib/agents/${id}/setup.js: needs an "installer" ({ isSetUp, installed, install, next }) for "session-observer install ${id}"`);
    }
  }
}

// 6. Every dashboard language has exactly the English keys, each the same kind of value (text, function or group),
//    and every function returns text. LANGUAGE_NAMES (the language menu) and the tables name the same languages.
{
  const dir = path.join(ROOT, 'server', 'dashboard', 'building-blocks', 'language');
  const tables = fs.readdirSync(path.join(dir, 'translations')).filter(f => /^[a-z]{2}\.js$/.test(f)).map(f => 'translations/' + f);
  let got = null;
  try { got = vm.compileFunction(['i18n.js', ...tables].map(f => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n') + '\nreturn { TRANSLATIONS, LANGUAGE_NAMES };')(); }
  catch (e) { fail(`server/dashboard/building-blocks/language: the language tables do not load (${e.message})`); }
  if (got) {
    const { TRANSLATIONS, LANGUAGE_NAMES } = got;
    const kind = v => typeof v === 'function' ? 'function' : v && typeof v === 'object' ? 'group' : typeof v;
    const compare = (en, x, code, at = '') => {
      for (const [k, v] of Object.entries(en)) {
        const key = at + k;
        if (!(k in x)) { fail(`translations/${code}.js: missing "${key}"`); continue; }
        if (kind(v) !== kind(x[k])) { fail(`translations/${code}.js: "${key}" is a ${kind(x[k])}, English has a ${kind(v)}`); continue; }
        if (kind(v) === 'group') compare(v, x[k], code, key + '.');
        if (kind(v) === 'function') for (const n of [0, 1, 2, 5, 22]) {
          let r; try { r = x[k](n, n, n); } catch (e) { r = e; }
          if (typeof r !== 'string' || !r) { fail(`translations/${code}.js: "${key}"(${n}) does not return text`); break; }
        }
      }
      for (const k of Object.keys(x)) if (!(k in en)) fail(`translations/${code}.js: "${at + k}" is not in English`);
    };
    for (const code of Object.keys(TRANSLATIONS)) {
      if (!LANGUAGE_NAMES[code]) fail(`translations/${code}.js: language "${code}" is not in LANGUAGE_NAMES (building-blocks/language/i18n.js)`);
      compare(TRANSLATIONS.en, TRANSLATIONS[code], code);
    }
    for (const code of Object.keys(LANGUAGE_NAMES)) if (!TRANSLATIONS[code]) fail(`building-blocks/language/i18n.js: LANGUAGE_NAMES has "${code}" but there is no translations/${code}.js`);
  }
}

// 6b. docs/events.md is the one scripts/events-doc.js writes from the event contract
if (!require('../scripts/events-doc').isUpToDate()) fail('docs/events.md is out of date: run node scripts/events-doc.js');

// 6b'. The wiki pages (scripts/wiki.js, published by .github/workflows/wiki.yml) link only to files that exist
for (const broken of require('../scripts/wiki').brokenLinks()) fail(`${broken} (the wiki needs it)`);

// 6c. Every agent folder (server/lib/agents/<agent>/) is complete and registered, and every registered agent
//     has its folder: a manifest naming it, a tool map, and recorded sessions the conformance test (test/agents/agents.test.js)
//     runs
{
  const agentsDir = path.join(ROOT, 'server', 'lib', 'agents');
  const registered = require(path.join(agentsDir, 'registry.js')).AGENT_IDS;
  const folders = fs.readdirSync(agentsDir, { withFileTypes: true }).filter(entry => entry.isDirectory() && entry.name !== 'kit').map(entry => entry.name);
  for (const id of registered) if (!folders.includes(id)) fail(`agents/registry.js lists "${id}", but there is no agents/${id}/`);
  for (const id of folders) {
    const at = `server/lib/agents/${id}`;
    if (!registered.includes(id)) fail(`${at}: not in AGENT_IDS (agents/registry.js)`);
    for (const file of ['manifest.js', 'tools.js', 'fixtures/fixtures.json']) {
      if (!fs.existsSync(path.join(agentsDir, id, file))) fail(`${at}: missing ${file}`);
    }
    try {
      if (require(path.join(agentsDir, id, 'manifest.js')).id !== id) fail(`${at}/manifest.js: id must be "${id}"`);
    } catch (e) { fail(`${at}/manifest.js: does not load (${e.message})`); }
  }
}

// 6d. Each of the server's layers depends only on the ones below it. building-blocks/ use nothing else of server/lib. An agent's folder uses its
//     own files, building-blocks/, agents/kit/ and the agent it builds on (omp on pi), never a feature: what it may use
//     of the features is listed in agents/kit/. A feature reaches the agents only through agents/registry.js.
{
  const lib = path.join(ROOT, 'server', 'lib');
  const rel = file => path.relative(lib, file).split(path.sep).join('/');
  const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'fixtures' ? [] : walk(full);
    return entry.name.endsWith('.js') ? [full] : [];
  });
  const allowed = (from, to) => {
    if (from.startsWith('building-blocks/')) return to.startsWith('building-blocks/');
    if (from.startsWith('agents/kit/')) return true;
    if (from === 'agents/registry.js') return to.startsWith('agents/') || to.startsWith('building-blocks/');
    if (from.startsWith('agents/')) return to.startsWith('agents/') || to.startsWith('building-blocks/');
    if (from.startsWith('features/')) return !to.startsWith('agents/') || to === 'agents/registry.js';
    return true;
  };
  for (const file of walk(lib)) {
    const from = rel(file);
    for (const match of fs.readFileSync(file, 'utf8').matchAll(/require\((?<quote>['"])(?<path>\.{1,2}\/[^'"]+)\k<quote>\)/g)) {
      let target = path.resolve(path.dirname(file), match.groups.path);
      if (!target.endsWith('.js')) target += '.js';
      const to = rel(target);
      if (!allowed(from, to)) fail(`server/lib/${from}: requires ${to}, across the layers (agents use agents/kit/; features use agents/registry.js)`);
    }
  }
}

// 6e. No workflow uses the Actions cache. The dev build's smoke test (dev-build.yml) runs the code of pull requests in
//     main's context, and code there can write cache entries for main (CodeQL: cache poisoning). They harm nobody
//     while no workflow restores a cache: a cache in release.yml, say, would run that code with its token. Some actions
//     cache unless a step turns it off: Qodana always, setup-node when package.json names a package manager.
{
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const turnOff = { 'jetbrains/qodana-action': 'use-caches: false' };   // action (lower case) → the line that turns it off
  if (pkg.packageManager || (pkg.devEngines && pkg.devEngines.packageManager)) turnOff['actions/setup-node'] = 'package-manager-cache: false';
  const why = "The dev build's pull request code can write that cache (test/check.js, 6e).";
  for (const file of files.filter(p => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(rel(p)))) {
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    lines.forEach((line, i) => {
      const at = `${rel(file)}:${i + 1}`;
      const action = (/^\s*(?:-\s*)?uses:\s*['"]?([^@'"\s]+)/.exec(line) || [])[1];
      if ((action && /^actions\/cache(\/|$)/i.test(action)) || /^\s*cache(-dependency-path)?:\s*\S/.test(line)) fail(`${at}: uses the Actions cache. ${why}`);
      const off = action && turnOff[action.toLowerCase()];
      if (!off) return;
      // the step: from its "- " line to the next line indented as much or less
      let start = i;
      while (start > 0 && !/^\s*-\s/.test(lines[start])) start--;
      const indent = lines[start].search(/\S/);
      let end = start + 1;
      while (end < lines.length && (!lines[end].trim() || lines[end].search(/\S/) > indent)) end++;
      const [key, value] = off.split(/:\s*/);
      const set = new RegExp(`^\\s*${key}:\\s*['"]?${value}['"]?\\s*(#.*)?$`);
      if (!lines.slice(start, end).some(l => set.test(l))) fail(`${at}: ${action} uses the Actions cache unless the step sets "${off}". ${why}`);
    });
  }
}

// the text in the braces that open at `open`, braces inside them included
function inBraces(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return text.slice(open + 1, i);
  }
  return '';
}

// 6f. Nothing turns the type check (scripts/typecheck.js) off: no @ts-ignore and no @ts-nocheck, a reason on the line of
//     each @ts-expect-error, and no `any` (or `*`, the same in JSDoc) in the JSDoc types of a .js file. And no .d.ts
//     beside a .js file of the same name: TypeScript would read the .d.ts and not check the .js.
{
  for (const file of files.filter(p => /^(?:server|scripts)\/.*\.js$/.test(rel(p)))) {
    const source = fs.readFileSync(file, 'utf8');
    const failAt = (index, what) => fail(`${rel(file)}:${source.slice(0, index).split('\n').length}: ${what}`);
    for (const match of source.matchAll(/(?:\/\/|\/\*|^[ \t]*\*)[ \t*]*@ts-(?<kind>ignore|nocheck|expect-error)(?<reason>[^\r\n]*)/gm)) {
      const { kind, reason } = match.groups;
      if (kind !== 'expect-error') failAt(match.index, `@ts-${kind} turns the type check off; fix the type, or use @ts-expect-error with a reason`);
      else if (!/\w/.test(reason)) failAt(match.index, '@ts-expect-error needs a reason on the same line');
    }
    for (const comment of source.matchAll(/\/\*\*[\s\S]*?\*\//g)) {
      for (const tag of comment[0].matchAll(/@(?!import\b)\w+\s*\{/g)) {
        const type = inBraces(comment[0], tag.index + tag[0].length - 1).replace(/'[^']*'|"[^"]*"/g, "''");
        if (/\bany\b/.test(type) || type.trim() === '*') failAt(comment.index + tag.index, 'a type is "any"; use "unknown" and narrow it (building-blocks/json-guards.js)');
      }
    }
  }
  const names = new Set(files.map(rel));
  for (const name of names) {
    if (name.endsWith('.d.ts') && names.has(name.replace(/\.d\.ts$/, '.js'))) fail(`${name}: has the name of a .js file beside it, which TypeScript then does not check`);
  }
}

// 6g. The type casts, /** @type {X} */ (value), only get fewer. A cast checks nothing: the type check believes it. Each
//     area has exactly as many as its limit, so a change that removes some lowers the limit in the same commit.
//     /** @type {const} */ is not one: it only keeps a value's exact type.
{
  const CASTS_MAX = { 'server/lib': 82, 'server/dashboard': 259, scripts: 10 };
  for (const [area, max] of Object.entries(CASTS_MAX)) {
    let casts = 0;
    for (const file of files.filter(p => rel(p).startsWith(area + '/') && p.endsWith('.js'))) {
      for (const [comment] of fs.readFileSync(file, 'utf8').matchAll(/\/\*\*(?:(?!\*\/)[\s\S])*\*\/(?=\s*\()/g)) {
        const tag = /@type\s*\{/.exec(comment);
        if (tag && inBraces(comment, tag.index + tag[0].length - 1).trim() !== 'const') casts++;
      }
    }
    if (casts > max) fail(`${area}: ${casts} type casts, over its limit of ${max}. Use a guard or a better type in place of the new one (AGENTS.md)`);
    else if (casts < max) fail(`${area}: ${casts} type casts, fewer than its limit of ${max}. Lower the limit to ${casts} (CASTS_MAX in test/check.js)`);
  }
}

// 6h. Each @param of a comment has its own line: Qodana reads only the first one of a line.
for (const file of files.filter(p => /^(server|scripts)\//.test(rel(p)) && p.endsWith('.js'))) {
  fs.readFileSync(file, 'utf8').split('\n').forEach((line, index) => {
    if (/^\s*(?:\/\*)?\*.*@param\s.*\s@(?:param|returns)\s/.test(line)) fail(`${rel(file)}:${index + 1}: give each @param and @returns its own line`);
  });
}

// 7. In CI on a pull request: the title is a Conventional Commit. A squash merge puts it on main, where
//    release-please reads it to pick the next version and write the changelog.
const title = process.env.PR_TITLE;
if (title && !/^(feat|fix|perf|refactor|revert|docs|test|ci|chore|build|style)(?:\([^)]+\))?!?: \S/.test(title)) {
  fail(`PR title "${title}" is not a Conventional Commit, e.g. "feat: …", "fix: …", "refactor: …", "docs: …" (add "!" for a breaking change)`);
}

// 8. In CI on a pull request that changes what users get (feat, fix, perf, revert, or any breaking "!" change): the
//    description links an issue (CONTRIBUTING.md). Docs, tests, CI, chores and refactors need none. Bots and
//    release-please's release PRs don't use the template, so they are skipped. (Proofs are asked for in the
//    template, not checked here.)
const author = process.env.PR_AUTHOR || '';
const headRef = process.env.PR_HEAD_REF || '';
const titleType = /^(\w+)(\([^)]+\))?(!)?:/.exec(title || '');
const needsIssue = !titleType || ['feat', 'fix', 'perf', 'revert'].includes(titleType[1]) || titleType[3] === '!';
if (process.env.GITHUB_EVENT_NAME === 'pull_request' && needsIssue && !author.endsWith('[bot]') && !headRef.startsWith('release-please--')) {
  // Drop template comments; repeat until stable so a nested "<!<!---->--" can't leave one behind.
  let body = process.env.PR_BODY || '';
  for (let prev; prev !== body;) { prev = body; body = body.replace(/<!--[\s\S]*?(-->|$)/g, ''); }
  if (!/\b(close[sd]?|fix(e[sd])?|resolve[sd]?)\s+(([\w.-]+\/[\w.-]+)?#\d+|https:\/\/github\.com\/\S+\/issues\/\d+)/i.test(body)) {
    fail(`PR description links no issue: a "${titleType ? titleType[1] + (titleType[3] || '') : 'feat or fix'}" pull request needs "Closes #123" (CONTRIBUTING.md, "Opening the pull request")`);
  }
}

if (errors.length) {
  console.error(`✘ ${errors.length} problem(s):\n` + errors.map(e => '  - ' + e).join('\n'));
  process.exit(1);
}
console.log(`✔ checks passed (${files.length} files, ${Object.keys(hooks).length} + ${Object.keys(codexHooks).length} hook events, v${plugin.version})`);
