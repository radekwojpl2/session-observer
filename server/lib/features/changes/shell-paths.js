// The files a shell command can name: the words of its parts, but for the parts that go to a folder or only run git
// (`git add a.js`, a commit message that names a file), other than `git mv` and `git rm`, which change files. It says nothing about what the command does with a file.
'use strict';

const HEREDOC = /<<-?[ \t]*(?<quote>['"]?)(?<word>[A-Za-z_]\w*)\k<quote>/y;
const SEPARATORS = new Set([';', '&', '|', '\n']);
const ONLY_GIT = /^[\s({]*(?:[A-Za-z_]\w*=\S*\s+)*(?:git(?:\.exe)?|cd|pushd|popd|Set-Location)(?:\s|$)/;
const ASSIGNED = String.raw`^[\s({]*(?:[A-Za-z_]\w*=\S*\s+)*`;
const GIT_MOVES = new RegExp(ASSIGNED + String.raw`git(?:\.exe)?(?:\s+-[Cc]\s+\S+)*\s+(?:mv|rm)\s`);
const MOVES = new RegExp(ASSIGNED + String.raw`(?:sudo\s+)?(?:mv|rm|unlink|del|erase|ren|Move-Item|Remove-Item|Rename-Item)\s`, 'i');

// the parts of a command between ; & | and new lines, outside quotes; a heredoc's text belongs to the part it starts in.
// asRun: as the shell runs them, without the # comments, and with the lines joined that end in \ (PowerShell: `)
/** @type {(command: string, options?: { asRun?: boolean }) => string[]} */
function partsOf(command, { asRun = false } = {}) {
  const parts = [];
  let start = 0, quote = null, bodyWord = null;
  for (let index = 0; index < command.length; index++) {
    const char = command[index];
    if (char === '\n' && bodyWord) { // the heredoc's text: up to the line that is its word
      const end = new RegExp(`^[ \\t]*${bodyWord}[ \\t]*\\r?$`, 'm').exec(command.slice(index + 1));
      bodyWord = null;
      if (!end) break;
      index += end.index + end[0].length;
      continue;
    }
    if (char === '<' && quote !== "'") {
      HEREDOC.lastIndex = index;
      const heredoc = HEREDOC.exec(command);
      if (heredoc?.groups) { bodyWord = heredoc.groups.word; index = HEREDOC.lastIndex - 1; continue; }
    }
    if (quote) {
      if (char === '\\' && quote === '"') index++;
      else if (char === quote) quote = null;
    } else if (asRun && char === '#' && /^$|[\s;&|(]/.test(command.charAt(index - 1))) {
      const end = command.indexOf('\n', index);
      command = command.slice(0, index) + (end < 0 ? '' : command.slice(end));
      index--; // what comes after the comment is here now
    } else if (asRun && (char === '\\' || char === '`') && /^\r?\n/.test(command.slice(index + 1, index + 3))) {
      command = command.slice(0, index) + ' ' + command.slice(command.indexOf('\n', index) + 1);
    } else if (char === '"' || char === "'") quote = char;
    else if (SEPARATORS.has(char)) { parts.push(command.slice(start, index)); start = index + 1; }
  }
  parts.push(command.slice(start));
  return parts;
}

const LINE_NUMBER = /:\d+(?:[:-]\d+)*$/; // a.js:12
const NOT_IN_A_PATH = /[\s"'`;|&()<>=,[\]{}*$]+/;

// the words of these parts that can be a file's path, each once
/** @type {(parts: string[]) => Set<string>} */
function wordsOf(parts) {
  /** @type {Set<string>} */
  const words = new Set();
  for (const part of parts) {
    for (const [, inDouble, inSingle] of part.matchAll(/"([^"\n]+)"|'([^'\n]+)'/g)) words.add(inDouble ?? inSingle); // a path with spaces
    for (const word of part.split(NOT_IN_A_PATH)) if (word) words.add(word.replace(LINE_NUMBER, '').replace(/[.:!?]+$/, ''));
  }
  return words;
}
/** @type {(command: unknown) => Set<string>} */
const pathWordsOf = command => wordsOf(partsOf(String(command)).filter(part => !ONLY_GIT.test(part) || GIT_MOVES.test(part)));
// the ones of the parts that move or delete what they name
/** @type {(command: unknown) => Set<string>} */
const movedWordsOf = command => wordsOf(partsOf(String(command)).filter(part => MOVES.test(part) || GIT_MOVES.test(part)));

const GOES_TO = /(?:^|[\s({])(?:cd|pushd|Set-Location|-C)[ \t]+(?:"(?<double>[^"\n]+)"|'(?<single>[^'\n]+)'|(?<plain>[^\s;&|()"'`]+))/g;

// the folders a command goes to: `cd <folder>`, `git -C <folder>`
/** @type {(command: unknown) => string[]} */
function foldersGoneTo(command) {
  return partsOf(String(command)).filter(part => ONLY_GIT.test(part)).flatMap(part => [...part.matchAll(GOES_TO)].map(([, double, single, plain]) => double ?? single ?? plain));
}

module.exports = { partsOf, pathWordsOf, movedWordsOf, foldersGoneTo };
