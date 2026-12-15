#!/usr/bin/env node
// Writes the Thanks section of README.md: the avatar and name of each person with a commit on main, from GitHub's
// list of contributors. Bots and the repository's owner are left out. The section is the text between the two
// CONTRIBUTORS markers; the rest of the README stays as it is. .github/workflows/contributors.yml runs it on each push
// to main and opens a pull request when the list changed.
// Usage: node scripts/contributors.js [--repo owner/name]   (GH_TOKEN or GITHUB_TOKEN, if set, raises the API's limit)
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const README = path.join(__dirname, '..', 'README.md');
const START = '<!-- CONTRIBUTORS:START - made by scripts/contributors.js, do not edit -->';
const END = '<!-- CONTRIBUTORS:END -->';
const PER_ROW = 7;
const AVATAR_PX = 80;

const escapeHtml = text => String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const isBot = user => user.type !== 'User' || /\[bot\]$/i.test(user.login);

// the people to thank, in GitHub's order (most commits first): { login, name, url, avatar }
function peopleOf(contributors, owner) {
  return contributors
    .filter(user => !isBot(user) && user.login.toLowerCase() !== String(owner).toLowerCase())
    .map(user => ({ login: user.login, name: user.name || user.login, url: user.html_url, avatar: user.avatar_url }));
}

function avatarUrl(avatar) {
  const url = new URL(avatar);
  url.searchParams.set('s', String(AVATAR_PX * 2)); // sharp on high-density screens
  return url.href;
}

// the section's HTML, between the markers: a table of avatars with the names under them
function sectionHtml(people) {
  if (!people.length) return `${START}\n${END}`;
  const cell = person => `    <td align="center"><a href="${escapeHtml(person.url)}"><img src="${escapeHtml(avatarUrl(person.avatar))}" width="${AVATAR_PX}" alt=""><br><sub><b>${escapeHtml(person.name)}</b></sub></a></td>`;
  const rows = [];
  for (let i = 0; i < people.length; i += PER_ROW) rows.push(`  <tr>\n${people.slice(i, i + PER_ROW).map(cell).join('\n')}\n  </tr>`);
  return `${START}\n<table>\n${rows.join('\n')}\n</table>\n${END}`;
}

// the README with its section replaced; the README's own line ends (CRLF) are kept
function withSection(readme, html) {
  const start = readme.indexOf(START), end = readme.indexOf(END);
  if (start < 0 || end < start) throw new Error(`README.md has no ${START} … ${END} section`);
  const eol = readme.includes('\r\n') ? '\r\n' : '\n';
  return readme.slice(0, start) + html.replace(/\n/g, eol) + readme.slice(end + END.length);
}

async function getJson(url) {
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'session-observer-contributors' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(url, { headers });
  if (!response.ok) throw new Error(`GET ${url}: HTTP ${response.status}`);
  return response.json();
}

async function fetchContributors(repo) {
  const list = [];
  for (let page = 1; ; page++) {
    const batch = await getJson(`https://api.github.com/repos/${repo}/contributors?per_page=100&page=${page}`);
    list.push(...batch);
    if (batch.length < 100) break;
  }
  // the list has logins only: each person's profile gives the name they show
  for (const user of list) if (!isBot(user)) user.name = (await getJson(user.url)).name;
  return list;
}

function repoOf(args) {
  const flag = args.indexOf('--repo');
  if (flag >= 0 && args[flag + 1]) return args[flag + 1];
  if (process.env.GITHUB_REPOSITORY) return process.env.GITHUB_REPOSITORY;
  const url = require('../package.json').repository?.url || '';
  const match = /github\.com[/:]([^/]+\/[^/.]+)/.exec(url);
  if (!match) throw new Error('name the repository: --repo owner/name');
  return match[1];
}

async function main() {
  const repo = repoOf(process.argv.slice(2));
  const people = peopleOf(await fetchContributors(repo), repo.split('/')[0]);
  const before = fs.readFileSync(README, 'utf8');
  const after = withSection(before, sectionHtml(people));
  if (after === before) return console.log(`README.md is up to date (${people.length} ${people.length === 1 ? 'contributor' : 'contributors'}).`);
  fs.writeFileSync(README, after);
  console.log(`README.md now thanks ${people.length} ${people.length === 1 ? 'contributor' : 'contributors'}: ${people.map(person => person.login).join(', ')}`);
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exit(1); });

module.exports = { START, END, peopleOf, sectionHtml, withSection };
