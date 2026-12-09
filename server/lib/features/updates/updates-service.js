// Whether a newer version is out, for a dashboard on the dev channel (#198). Only the dev channel asks GitHub, at most
// once an hour; the stable channel asks nobody.
'use strict';
const { VERSION } = require('../../building-blocks/config');
const { isVersion, isPrerelease, compareVersions } = require('../../building-blocks/versions');
const { readChannel } = require('./updates-repository');

// GitHub's list of the releases, dev builds included; tests point it at a local server
const RELEASES_API = (process.env.SESSION_OBSERVER_RELEASES_API || 'https://api.github.com/repos/radekwojpl2/session-observer/releases').replace(/\/+$/, '');
const CHECK_MS = 60 * 60 * 1000;
const UPDATE_COMMAND = 'npx session-observer@latest update';

let checked = null; // { at, newest }: the last answer, a failure included (newest null)
let checking = null; // the request in flight, shared

// the newest version GitHub lists (a release or a dev build), or null when it cannot say
async function askNewest() {
  try {
    const response = await fetch(`${RELEASES_API}?per_page=50`, {
      headers: { 'User-Agent': 'session-observer-server', Accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) return null;
    const releases = await response.json();
    if (!Array.isArray(releases)) return null;
    const versions = releases.filter(release => release && !release.draft && typeof release.tag_name === 'string')
      .map(release => release.tag_name.replace(/^v/, '')).filter(isVersion);
    return versions.sort(compareVersions).pop() || null;
  } catch {
    return null;
  }
}

async function newestVersion() {
  if (checked && Date.now() - checked.at < CHECK_MS) return checked.newest;
  checking ??= askNewest().then(newest => {
    checked = { at: Date.now(), newest };
    checking = null;
    return newest;
  });
  return checking;
}

// { version, channel, dev, newer, command }: newer is the version to update to, or null
async function updateStatus() {
  const channel = readChannel();
  const status = { version: VERSION, channel, dev: isPrerelease(VERSION), newer: null, command: UPDATE_COMMAND };
  if (channel !== 'dev' || !isVersion(VERSION)) return status;
  const newest = await newestVersion();
  if (newest && compareVersions(newest, VERSION) > 0) status.newer = newest;
  return status;
}

module.exports = { updateStatus };
