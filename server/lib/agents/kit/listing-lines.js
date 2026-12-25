// Listings of skills and subagent types as agents write them into a prompt: "- name: description" lines. Claude Code
// sends them as attachments (claude/system-prompt.js), Codex in its rollout's prelude (codex/rollout-prelude.js).
'use strict';
/** @import { Listed } from './agent-types' */

// "- name: description" lines (skill and agent listings) → name → description; a line not starting "- " continues the
// one before. Split at the first ": ", since plugin skill names hold a colon ("plugin:skill").
/** @type {(lines: string[], descriptionByName: Map<string, string>) => void} */
function readListingLines(lines, descriptionByName) {
  /** @type {string | null} */
  let lastName = null;
  for (const line of lines) {
    const entry = /^- (?<name>.+?): (?<description>[\s\S]*)$/.exec(line)?.groups;
    if (entry) {
      lastName = entry.name;
      descriptionByName.set(lastName, entry.description);
    } else if (/^- /.test(line)) {
      lastName = line.slice(2).trim();
      descriptionByName.set(lastName, '');
    } else if (lastName != null && line.trim()) {
      descriptionByName.set(lastName, descriptionByName.get(lastName) + '\n' + line);
    }
  }
}

// the skills a system prompt lists as <available_skills><skill><name>…</name><description>…</description>
// <location>…</location></skill>…</available_skills> (OpenCode, pi): [{ name, description, location }]
/** @type {(system: unknown) => (Listed & { location: string | null })[]} */
function availableSkillsOf(system) {
  const listing = /<available_skills>(?<skills>[\s\S]*?)<\/available_skills>/.exec(String(system || ''));
  if (!listing) return [];
  /** @type {(block: string, name: string) => string} */
  const field = (block, name) => (new RegExp(`<${name}>(?<value>[\\s\\S]*?)</${name}>`).exec(block)?.[1] || '').trim();
  return [...listing[1].matchAll(/<skill>(?<skill>[\s\S]*?)<\/skill>/g)]
    .map(([, skill]) => ({ name: field(skill, 'name'), description: field(skill, 'description'), location: field(skill, 'location') || null }))
    .filter(skill => skill.name);
}

// the skills a system prompt lists as "- name: description" lines inside <skills>…</skills> (omp): [{ name, description }]
/** @type {(system: unknown) => Listed[]} */
function skillLinesOf(system) {
  const listing = /<skills>\r?\n(?<lines>[\s\S]*?)<\/skills>/.exec(String(system || ''));
  if (!listing) return [];
  /** @type {Map<string, string>} */
  const byName = new Map();
  readListingLines(listing[1].split(/\r?\n/), byName);
  return [...byName].map(([name, description]) => ({ name, description: description.trim() }));
}

module.exports = { readListingLines, availableSkillsOf, skillLinesOf };
