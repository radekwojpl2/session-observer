// Listings of skills and subagent types as agents write them into a prompt: "- name: description" lines. Claude Code
// sends them as attachments (claude/system-prompt.js), Codex in its rollout's prelude (codex/rollout-prelude.js).
'use strict';

// "- name: description" lines (skill and agent listings) → name → description; a line not starting "- " continues the
// one before. Split at the first ": ", since plugin skill names hold a colon ("plugin:skill").
function readListingLines(lines, descriptionByName) {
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

module.exports = { readListingLines };
