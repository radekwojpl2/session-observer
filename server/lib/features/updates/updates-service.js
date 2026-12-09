// Whether a newer dev build is out, for a dashboard on the dev channel (#198). Only the dev channel asks GitHub, at most
// once an hour; the stable channel asks nobody.
'use strict';
const { VERSION } = require('../../building-blocks/config');
const { isVersion, isPrerelease, compareVersions } = require('../../building-blocks/versions');
const { readChannel } = require('./updates-repository');

// The files of the dev build that passed its smoke test: dev-build.yml moves the dev-release ref only then, so a build
// still in its test, or one that failed, is never named. Tests point it at a local server.
const DEV_RELEASE = (process.env.SESSION_OBSERVER_DEV_RELEASE || 'https://raw.githubusercontent.com/radekwojpl2/session-observer/dev-release').replace(/\/+$/, '');
const CHECK_MS = 60 * 60 * 1000;
const UPDATE_COMMAND = 'npx session-observer@latest update';

let checked = null; // { at, newest }: the last answer, a failure included (newest null)
let checking = null; // the request in flight, shared

// the version of the dev build, or null when GitHub cannot say
async function askDevBuild() {
  try {
    const response = await fetch(`${DEV_RELEASE}/package.json`, {
      headers: { 'User-Agent': 'session-observer-server' },
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) return null;
    const { version } = await response.json();
    return isVersion(version) ? version : null;
  } catch {
    return null;
  }
}

async function devBuildVersion() {
  if (checked && Date.now() - checked.at < CHECK_MS) return checked.newest;
  checking ??= askDevBuild().then(newest => {
    checked = { at: Date.now(), newest };
    checking = null;
    return newest;
  });
  return checking;
}

// { version, channel, dev, newer, command }: newer is the version to update to, or null. With no channel kept, a dev
// build is on the dev channel: the plugin session-observer-dev, installed by hand, keeps no channel.
async function updateStatus() {
  const channel = readChannel() || (isPrerelease(VERSION) ? 'dev' : 'stable');
  const status = { version: VERSION, channel, dev: isPrerelease(VERSION), newer: null, command: UPDATE_COMMAND };
  if (channel !== 'dev' || !isVersion(VERSION)) return status;
  const newest = await devBuildVersion();
  if (newest && compareVersions(newest, VERSION) > 0) status.newer = newest;
  return status;
}

module.exports = { updateStatus };
