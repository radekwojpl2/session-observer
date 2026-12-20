// The files a shell command can name: the words of its parts, but for the parts that only run git (`git add a.js`, a
// commit message that names a file) or go to a folder. It says nothing about what the command does with a file.
'use strict';

const HEREDOC = /<<-?[ \t]*(?<quote>['"]?)(?<word>[A-Za-z_]\w*)\k<quote>/y;
const SEPARATORS = new Set([';', '&', '|', '\n']);
const ONLY_GIT = /^[\s({]*(?:[A-Za-z_]\w*=\S*\s+)*(?:git(?:\.exe)?|cd|pushd|popd|Set-Location)(?:\s|$)/;

// the parts of a command between ; & | and new lines, outside quotes; a heredoc's text belongs to the part it starts in
function partsOf(command) {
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
      if (heredoc) { bodyWord = heredoc.groups.word; index = HEREDOC.lastIndex - 1; continue; }
    }
    if (quote) {
      if (char === '\\' && quote === '"') index++;
      else if (char === quote) quote = null;
    } else if (char === '"' || char === "'") quote = char;
    else if (SEPARATORS.has(char)) { parts.push(command.slice(start, index)); start = index + 1; }
  }
  parts.push(command.slice(start));
  return parts;
}

const LINE_NUMBER = /:\d+(?:[:-]\d+)*$/; // a.js:12
const NOT_IN_A_PATH = /[\s"'`;|&()<>=,[\]{}*$]+/;

// the words that can be a file's path, each once
function pathWordsOf(command) {
  const words = new Set();
  for (const part of partsOf(String(command))) {
    if (ONLY_GIT.test(part)) continue;
    for (const [, inDouble, inSingle] of part.matchAll(/"([^"\n]+)"|'([^'\n]+)'/g)) words.add(inDouble ?? inSingle); // a path with spaces
    for (const word of part.split(NOT_IN_A_PATH)) if (word) words.add(word.replace(LINE_NUMBER, '').replace(/[.:!?]+$/, ''));
  }
  return words;
}

const GOES_TO = /(?:^|[\s({])(?:cd|pushd|Set-Location|-C)[ \t]+(?:"(?<double>[^"\n]+)"|'(?<single>[^'\n]+)'|(?<plain>[^\s;&|()"'`]+))/g;

// the folders a command goes to: `cd <folder>`, `git -C <folder>`
function foldersGoneTo(command) {
  return partsOf(String(command)).filter(part => ONLY_GIT.test(part)).flatMap(part => [...part.matchAll(GOES_TO)].map(({ groups }) => groups.double ?? groups.single ?? groups.plain));
}

module.exports = { pathWordsOf, foldersGoneTo };
