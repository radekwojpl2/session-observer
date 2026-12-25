#!/usr/bin/env node
// Makes the GitHub wiki from docs/: one wiki page for each file in PAGES, a Home page, a sidebar and a footer.
// docs/ is the source; .github/workflows/wiki.yml pushes the result to the wiki on each push to main, and replaces
// what is there, so an edit made in the wiki is lost.
//   Wiki pages have flat names, so each file gets one (PAGES). A link to another page in PAGES becomes a link to its
// wiki page; a link to any other file of the repository becomes its URL on GitHub, on main. An image is copied into
// the wiki (images/), so a page shows the images of the docs it was made from, not those on main.
// Usage: node scripts/wiki.js <output folder> [--repo owner/name]
// test/check.js calls brokenLinks(): a relative link in these pages must name a file that exists.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { record } = require('../server/lib/building-blocks/json-guards');

// a link's new target
/** @typedef {(target: string, isImage: boolean, file: string) => string} LinkTarget */

const ROOT = path.join(__dirname, '..');

// repository file → wiki page name, in sidebar order: [file, page, sidebar group, title]
/** @type {[file: string, page: string, group: string, title: string][]} */
const PAGES = [
  ['docs/onboarding.md', 'Onboarding', 'Start', 'Onboarding'],
  ['docs/features.md', 'Features', 'Use', 'Features'],
  ['docs/use-cases.md', 'Use-cases', 'Use', 'Use cases'],
  ['docs/guide.md', 'Guide', 'Use', 'Guide'],
  ['docs/changes.md', 'Changes', 'Use', 'How Changes works'],
  ['docs/export.md', 'Export', 'Use', 'Export'],
  ['docs/architecture/README.md', 'Architecture', 'Architecture', 'Architecture (arc42)'],
  ['docs/architecture/dashboard.md', 'Dashboard-architecture', 'Architecture', 'Dashboard'],
  ['docs/architecture/platforms.md', 'Windows-macOS-and-Linux', 'Architecture', 'Windows, macOS, Linux'],
  ['docs/events.md', 'Events', 'Architecture', 'Event contract'],
  ['docs/architecture/ci-cd.md', 'CI-CD', 'Architecture', 'CI/CD'],
  ['docs/adding-an-agent.md', 'Adding-an-agent', 'Extend', 'Add an agent'],
  ['docs/glossary.md', 'Glossary', 'Reference', 'Glossary'],
];
const PAGE_BY_FILE = new Map(PAGES.map(([file, page]) => [file, page]));

function defaultRepo() {
  if (process.env.GITHUB_REPOSITORY) return process.env.GITHUB_REPOSITORY;
  const { url } = record(record(JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))).repository);
  const match = /github\.com[/:]([^/]+\/[^/.]+)/.exec(String(url));
  if (!match) throw new Error('name the repository: --repo owner/name');
  return match[1];
}

/** @type {(target: string) => boolean} */
const isExternal = target => /^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/i.test(target);

// the text of a page outside its code blocks, with a function for each link: fn(target, isImage, file) → new target
/** @type {(text: string, file: string, fn: LinkTarget) => string} */
function mapLinks(text, file, fn) {
  const parts = text.split(/(^(?:~~~|```)[^\r\n]*\r?\n[\s\S]*?^(?:~~~|```)[ \t]*$)/m);
  return parts.map((part, index) => (index % 2 ? part : part.replace(/(!?)\[([^\]\r\n]*)\]\(([^)\s]+)\)/g,
    (whole, bang, label, target) => (isExternal(target) ? whole : `${bang}[${label}](${fn(target, !!bang, file)})`)))).join('');
}

// a relative link → { repoPath, anchor } (repoPath: from the repository root, with /)
/** @type {(target: string, file: string) => { repoPath: string, anchor: string }} */
function resolve(target, file) {
  const [pathPart, anchor = ''] = target.split('#');
  const repoPath = path.posix.normalize(path.posix.join(path.posix.dirname(file), decodeURI(pathPart)));
  return { repoPath, anchor };
}

// an image's name in the wiki: docs/home.jpg → images/home.jpg, docs/a/b.png → images/a-b.png
/** @type {(repoPath: string) => string} */
const imageName = repoPath => 'images/' + repoPath.replace(/^docs\//, '').replace(/\//g, '-');

// the link as the wiki needs it; `images`: wiki name → repository path, of each image linked
/** @type {(repo: string, images: Map<string, string>) => LinkTarget} */
function wikiTarget(repo, images) {
  return (target, isImage, file) => {
    const { repoPath, anchor } = resolve(target, file);
    const hash = anchor ? `#${anchor}` : '';
    const page = PAGE_BY_FILE.get(repoPath);
    if (page) return page + hash;
    if (isImage) {
      images.set(imageName(repoPath), repoPath);
      return `https://raw.githubusercontent.com/wiki/${repo}/${imageName(repoPath)}`;
    }
    const full = path.join(ROOT, repoPath);
    const kind = fs.existsSync(full) && fs.statSync(full).isDirectory() ? 'tree' : 'blob';
    return `https://github.com/${repo}/${kind}/main/${encodeURI(repoPath)}${hash}`;
  };
}

// GitHub renders Mermaid in ``` fences; a ~~~ fence becomes one unless its code holds ```
/** @type {(text: string) => string} */
const backtickFences = text => text.replace(/^~~~([^\r\n]*)(\r?\n[\s\S]*?\r?\n)~~~[ \t]*$/gm,
  (whole, info, code) => (code.includes('```') ? whole : '```' + info + code + '```'));

/** @type {(repo: string, file: string) => string} */
const sourceNote = (repo, file) => `\r\n\r\n---\r\n\r\n_This page is made from [${file}](https://github.com/${repo}/blob/main/${file}). Edit that file, not the wiki._\r\n`;

function sidebar() {
  const lines = ['**[Home](Home)**', ''];
  /** @type {string | null} */
  let group = null;
  for (const [, page, pageGroup, title] of PAGES) {
    if (pageGroup !== group) {
      if (group) lines.push('');
      lines.push(`**${pageGroup}**`, '');
      group = pageGroup;
    }
    lines.push(`- [${title}](${page})`);
  }
  return lines.join('\r\n') + '\r\n';
}

/** @type {(repo: string) => string} */
function home(repo) {
  const rows = PAGES.map(([file, page, group, title]) => `| ${group} | [${title}](${page}) | \`${file}\` |`);
  return [
    '# Session Observer wiki',
    '',
    `The documentation of [Session Observer](https://github.com/${repo}). New here: start with [Onboarding](Onboarding).`,
    '',
    '| Group | Page | Source |',
    '| --- | --- | --- |',
    ...rows,
    '',
    `The pages are made from \`docs/\` on each push to \`main\`. To change a page, edit its source file and open a pull request.`,
    '',
  ].join('\r\n');
}

// the wiki's files: name → text, and the images to copy: wiki name → repository path
function wikiFiles(repo = defaultRepo()) {
  /** @type {Map<string, string>} */
  const files = new Map();
  /** @type {Map<string, string>} */
  const images = new Map();
  for (const [file, page] of PAGES) {
    const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
    files.set(`${page}.md`, backtickFences(mapLinks(text, file, wikiTarget(repo, images))).trimEnd() + sourceNote(repo, file));
  }
  files.set('Home.md', home(repo));
  files.set('_Sidebar.md', sidebar());
  files.set('_Footer.md', `[Repository](https://github.com/${repo}) · [Issues](https://github.com/${repo}/issues) · Made from \`docs/\`: edit there.\r\n`);
  return { files, images };
}

// relative links in the pages that name no file of the repository: ['docs/x.md: target', …]
function brokenLinks() {
  /** @type {string[]} */
  const broken = [];
  for (const [file] of PAGES) {
    const full = path.join(ROOT, file);
    if (!fs.existsSync(full)) { broken.push(`${file}: the file is missing (scripts/wiki.js PAGES)`); continue; }
    mapLinks(fs.readFileSync(full, 'utf8'), file, (target) => {
      const { repoPath } = resolve(target, file);
      if (!fs.existsSync(path.join(ROOT, repoPath))) broken.push(`${file}: link "${target}" names no file`);
      return target;
    });
  }
  return broken;
}

/** @type {(args: string[]) => void} */
function main(args) {
  const out = args.find(arg => !arg.startsWith('--') && args[args.indexOf(arg) - 1] !== '--repo');
  const repoAt = args.indexOf('--repo');
  if (!out) {
    console.error('Usage: node scripts/wiki.js <output folder> [--repo owner/name]');
    process.exit(2);
  }
  const broken = brokenLinks();
  if (broken.length) {
    console.error(broken.join('\n'));
    process.exit(1);
  }
  fs.mkdirSync(out, { recursive: true });
  const { files, images } = wikiFiles(repoAt >= 0 ? args[repoAt + 1] : defaultRepo());
  for (const [name, text] of files) fs.writeFileSync(path.join(out, name), text);
  fs.mkdirSync(path.join(out, 'images'), { recursive: true });
  for (const [name, repoPath] of images) fs.copyFileSync(path.join(ROOT, repoPath), path.join(out, name));
  console.log(`${files.size} wiki pages and ${images.size} images → ${out}`);
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { PAGES, wikiFiles, brokenLinks, mapLinks, backtickFences };
