// The global packages that a shell command installs or uninstalls, for each package manager. Only a part of the command that
// starts with the manager counts (not `grep "npm i -g"`, not `sudo npm …`), and only a plain package name: no folder, URL,
// variable or file. So a name found here is safe to show in an uninstall command.
'use strict';
/** @import { ManagerOptions, PackageAction, PackageCall } from './left-behind-types' */
const { partsOf } = require('../changes/shell-paths');

/** @type {(text: string) => Set<string>} */
const words = text => new Set(text.split(' '));
const plain = /^[A-Za-z0-9][\w.+-]*$/;
/** @type {(word: string) => string} */
const npmName = word => word.replace(/(?<=.)@.*$/, '');
/** @type {(word: string) => string} */
const pythonName = word => word.replace(/[[=<>!~;@ ].*$/, '').toLowerCase().replace(/[-_.]+/g, '-'); // as pip compares them

// how each manager is called. command: the words before the packages, with their other spellings; global: the options that
// make it global, when it is not always; values: options with a value after them; elsewhere: options that install to a
// place of their own; nameOf: the package of a word; valid: what a name looks like
/** @type {Record<string, ManagerOptions>} */
const MANAGERS = {
  npm: { install: [words('install i in ins inst insta isntall add')], uninstall: [words('uninstall un unlink remove rm r')], global: words('-g --global --location=global'), values: words('--registry --tag --loglevel --cache --userconfig --location'), elsewhere: words('--prefix -C'), nameOf: npmName, valid: /^(?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i },
  bun: { install: [words('add a install i')], uninstall: [words('remove rm')], global: words('-g --global'), values: words('--registry --cache-dir --backend'), elsewhere: words('--cwd'), nameOf: npmName, valid: /^(?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i },
  pip: { install: [words('install')], uninstall: [words('uninstall')], values: words('-r --requirement -c --constraint -i --index-url --extra-index-url -f --find-links -e --editable --python-version --platform --only-binary --no-binary'), elsewhere: words('-t --target --prefix --root --python'), nameOf: pythonName, valid: plain },
  pipx: { install: [words('install')], uninstall: [words('uninstall')], values: words('--python --pip-args --index-url -i --preinstall'), elsewhere: words('--global --suffix'), nameOf: pythonName, valid: plain },
  uv: { install: [words('tool'), words('install')], uninstall: [words('tool'), words('uninstall')], values: words('--from --with --with-editable --with-requirements --python -p --index --default-index --index-url -i --extra-index-url --find-links -f'), elsewhere: words('--editable -e'), nameOf: pythonName, valid: plain },
  cargo: { install: [words('install')], uninstall: [words('uninstall')], values: words('--version --vers --features -F --target --target-dir --profile -j --jobs --index --registry --bin --example -Z'), elsewhere: words('--git --path --root'), nameOf: word => word.replace(/@.*$/, ''), valid: plain },
  dotnet: { install: [words('tool'), words('install')], uninstall: [words('tool'), words('uninstall')], global: words('-g --global'), values: words('--version --add-source --source --framework --configfile -v --verbosity -a --arch'), elsewhere: words('--tool-path'), nameOf: word => word.replace(/(?:@|::).*$/, '').toLowerCase(), valid: plain },
  winget: { install: [words('install add')], uninstall: [words('uninstall remove rm')], values: words('-s --source -v --version --scope -a --architecture --installer-type --locale -o --log --custom --override -m --manifest --name --moniker --header'), names: words('--id -q --query'), elsewhere: words('-l --location'), nameOf: word => word, valid: plain },
  scoop: { install: [words('install')], uninstall: [words('uninstall')], values: words('-a --arch'), elsewhere: words('-g --global'), nameOf: word => word.replace(/^[\w-]+\//, '').replace(/@.*$/, ''), valid: plain }, // (-g is for administrators)
  brew: { install: [words('install reinstall')], uninstall: [words('uninstall remove rm')], values: words('--appdir'), elsewhere: new Set(), nameOf: word => word.replace(/^[\w-]+\/[\w-]+\//, ''), valid: /^[a-z0-9][\w.+@-]*$/i },
};
/** @type {PackageAction[]} */
const ACTIONS = ['install', 'uninstall'];
/** @type {Record<string, string>} */
const PROGRAMS = { pip3: 'pip' }; // other names of a manager
const PYTHON = /^(?:python(?:\d(?:\.\d+)?)?|py)$/;
const ACTIVATE = /(?:^|[\\/])activate(?:\.\w+)?$/i; // .venv/bin/activate, .venv\Scripts\Activate.ps1
const RUNS_ACTIVATE = words('source . call conda mamba micromamba');
const BEFORE_A_COMMAND = words('if then else do ! time command nohup exec');
const REDIRECT = /^(?:\d*|&)(?:>>?|<)(?<target>.*)$/;

// the words of one part, without what comes before its command and without redirects
/** @type {(part: string) => string[]} */
function wordsOf(part) {
  /** @type {string[]} */
  const found = [];
  const raw = part.replace(/^[\s({]+/, '').match(/(?:"[^"]*"|'[^']*'|[^\s"'])+/g) || [];
  let isStart = true;
  for (let index = 0; index < raw.length; index++) {
    const redirect = REDIRECT.exec(raw[index]);
    if (redirect) { if (!redirect[1]) index++; continue; }
    if (isStart && (/^[A-Za-z_]\w*=/.test(raw[index]) || BEFORE_A_COMMAND.has(raw[index]))) continue;
    isStart = false;
    found.push(raw[index].replace(/["']/g, '').replace(/[)}]+$/, ''));
  }
  return found;
}

// [{ action: 'install' | 'uninstall', manager, name, command: the part }]. pip after a virtual environment was activated is
// not global.
/** @type {(command: unknown) => PackageCall[]} */
function packageCallsIn(command) {
  /** @type {PackageCall[]} */
  const calls = [];
  let isInEnvironment = false;
  for (const part of partsOf(String(command), { asRun: true })) {
    let [program, ...rest] = wordsOf(part);
    if (!program) continue;
    if (ACTIVATE.test(program) || (RUNS_ACTIVATE.has(program) && rest.some(word => ACTIVATE.test(word)))) isInEnvironment = true;
    if (program === 'deactivate' || (RUNS_ACTIVATE.has(program) && rest[0] === 'deactivate')) isInEnvironment = false;
    program = program.toLowerCase().replace(/\.(?:exe|cmd)$/, '');
    if (PYTHON.test(program) && rest[0] === '-m' && rest[1] === 'pip') { program = 'pip'; rest = rest.slice(2); }
    const manager = Object.hasOwn(PROGRAMS, program) ? PROGRAMS[program] : program;
    if (!Object.hasOwn(MANAGERS, manager) || (manager === 'pip' && isInEnvironment)) continue;
    const { global: globalOptions, values, names, elsewhere, nameOf, valid, ...actions } = MANAGERS[manager];
    /** @type {string[]} */
    const plainWords = [];
    /** @type {string[]} */
    const named = [];
    let isGlobal = !globalOptions, isElsewhere = false;
    for (let index = 0; index < rest.length; index++) {
      const word = rest[index], option = word.split('=', 1)[0];
      if (!word.startsWith('-')) { plainWords.push(word); continue; }
      if (elsewhere.has(option)) isElsewhere = true;
      if (globalOptions?.has(word) || (word === '--location' && rest[index + 1] === 'global')) isGlobal = true;
      if (names?.has(option)) named.push(word.includes('=') ? word.slice(option.length + 1) : rest[++index] ?? '');
      else if (values.has(word)) index++;
    }
    const action = ACTIONS.find(each => actions[each].every((spellings, index) => spellings.has(plainWords[index])));
    if (!action || !isGlobal || isElsewhere) continue;
    for (const word of [...named, ...plainWords.slice(actions[action].length)]) {
      const name = valid.test(word) || !/^[./~\\$%]|:\/\//.test(word) ? nameOf(word) : '';
      if (valid.test(name)) calls.push({ action, manager, name, command: part.trim().replace(/\s*\d*>$/, '') }); // (`2>&1` ends the part at its &)
    }
  }
  return calls;
}

module.exports = { packageCallsIn, MANAGER_IDS: Object.keys(MANAGERS) };
