// Version numbers: releases (0.31.0) and dev builds (0.31.0-dev.7), in semver order. scripts/cli.js has the same
// order in its own copy: it ships alone and requires nothing of this folder.
'use strict';

const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

/**
 * @param {unknown} version
 * @returns {version is string}
 */
const isVersion = version => typeof version === 'string' && VERSION_PATTERN.test(version);
// a dev build, or another prerelease
/** @type {(version: unknown) => boolean} */
const isPrerelease = version => isVersion(version) && version.includes('-');

// < 0 when a comes first. A dev build comes before its release (0.31.0-dev.7 < 0.31.0), and numbers in it compare as
// numbers (dev.12 > dev.3).
/** @type {(a: string, b: string) => number} */
function compareVersions(a, b) {
  /** @type {(version: string) => [core: number[], prerelease: string[]]} */
  const split = version => {
    const dash = version.indexOf('-');
    return [(dash < 0 ? version : version.slice(0, dash)).split('.').map(Number), dash < 0 ? [] : version.slice(dash + 1).split('.')];
  };
  const [[coreA, preA], [coreB, preB]] = [split(a), split(b)];
  for (let i = 0; i < 3; i++) if (coreA[i] !== coreB[i]) return coreA[i] - coreB[i];
  if (!preA.length || !preB.length) return preB.length - preA.length; // no prerelease is the higher
  for (let i = 0; i < Math.max(preA.length, preB.length); i++) {
    const [x, y] = [preA[i], preB[i]];
    if (x === y) continue;
    if (x === undefined || y === undefined) return x === undefined ? -1 : 1; // fewer parts is the lower
    const [numberX, numberY] = [/^\d+$/.test(x), /^\d+$/.test(y)];
    if (numberX && numberY) return Number(x) - Number(y);
    if (numberX !== numberY) return numberX ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

module.exports = { isVersion, isPrerelease, compareVersions };
