// Packages service: the global packages that agents installed and that are still installed. The log says who installed
// what and when, and the package managers' files say what is there now and since when. It is read only when a card or
// Storage asks. It removes nothing.
'use strict';
/**
 * @import { Session } from '../sessions/session-types'
 * @import { InstalledPackages, Judgement, LeftPackage, LoggedPackageCall } from './left-behind-types'
 */
const { MANAGER_IDS } = require('./install-commands');
const { installed, uninstallCommand, keyOf } = require('./package-managers');
const repository = require('./packages-repository');

const HIGH_MS = 30 * 60000;
const MEDIUM_MS = 24 * 3600000;
const LATE_MS = 60000; // how late a call can be logged
const PACKAGE_ID = new RegExp(`^(?:${MANAGER_IDS.join('|')}):[\\w@./+-]{1,214}$`);

// The call that installed the package, and how sure that is: { call, confidence, reason? }, or null: it is not installed.
// calls: of this package, the oldest first; found: package-managers.js. confidence: "high" and "medium", it was installed
// soon after the command; "yours", long after, or before it; "unknown", with the reason
/** @type {(manager: string, calls: LoggedPackageCall[], found: InstalledPackages | null | undefined) => Judgement | null} */
function judge(manager, calls, found) {
  const installs = calls.filter(call => call.action === 'install'), last = installs.at(-1);
  if (!last) return null;
  const entry = found?.get(keyOf(last.name));
  if (!entry) {
    if (found && manager !== 'winget') return null;
    // nothing says that it is there: only that no agent uninstalled it
    return calls.at(-1)?.action === 'install' ? { call: last, confidence: 'unknown', reason: found ? 'ownInstaller' : 'noManager' } : null;
  }
  const { at } = entry;
  if (!at) return { call: last, entry, confidence: 'unknown', reason: 'noTime' };
  const call = installs.filter(each => each.from - LATE_MS <= at).at(-1);
  const after = call ? at - call.from : Infinity;
  return { call: call || last, entry, confidence: after < HIGH_MS ? 'high' : after < MEDIUM_MS ? 'medium' : 'yours' };
}

/** @type {Promise<LeftPackage[]> | null} */
let reading = null;
/** @type {() => Promise<LeftPackage[]>} */
async function readPackages() {
  /** @type {Map<string, LoggedPackageCall[]>} */
  const byPackage = new Map(); // id → its calls
  for (const call of await repository.allPackageCalls()) {
    const id = `${call.manager}:${keyOf(call.name)}`;
    const known = byPackage.get(id);
    if (known) known.push(call);
    else byPackage.set(id, [call]);
  }
  for (const [id, calls] of byPackage) if (!calls.some(call => call.action === 'install')) byPackage.delete(id);
  const managers = [...new Set([...byPackage.values()].map(calls => calls[0].manager))];
  /** @type {Map<string, InstalledPackages | null>} */
  const foundBy = new Map(await Promise.all(managers.map(/** @returns {Promise<[string, InstalledPackages | null]>} */ async manager => [manager, await installed[manager]().catch(() => null)])));
  /** @type {LeftPackage[]} */
  const packages = [];
  for (const [id, calls] of byPackage) {
    const { manager } = calls[0], judged = judge(manager, calls, foundBy.get(manager));
    if (!judged) continue;
    const { call, entry, confidence, reason } = judged, name = entry?.name || call.name;
    packages.push({
      id, manager, name, version: entry?.version || null, installedAt: entry?.at ? new Date(entry.at).toISOString() : null, confidence, ...(reason && { reason }),
      uninstall: uninstallCommand(manager, name), command: call.command, ranAt: new Date(call.from).toISOString(), session: call.session, agent: call.agent, title: call.title,
    });
  }
  return packages.sort((a, b) => (a.ranAt < b.ranAt ? 1 : -1));
}

// [{ id, manager, name, version, installedAt, confidence, reason?, uninstall, command, ranAt, session, agent, title, kept }],
// the newest first. Requests at the same time share one reading.
/** @type {() => Promise<(LeftPackage & { kept: boolean })[]>} */
async function leftPackages() {
  reading ||= readPackages().finally(() => { reading = null; });
  const packages = await reading, kept = repository.keptPackages();
  return packages.map(each => ({ ...each, kept: kept.has(each.id) }));
}

// a session's own. One that ran no install asks no package manager
/** @type {(session: Session) => Promise<(LeftPackage & { kept: boolean })[]>} */
const sessionPackages = async session => (await repository.hasPackageCalls(session.id) ? (await leftPackages()).filter(each => each.session === session.id) : []);

// false: not the id of a package
/** @type {(id: string, isKept: boolean) => boolean} */
function keepPackage(id, isKept) {
  if (!PACKAGE_ID.test(id)) return false;
  repository.setKept(id, isKept);
  return true;
}

module.exports = { leftPackages, sessionPackages, keepPackage, judge };
