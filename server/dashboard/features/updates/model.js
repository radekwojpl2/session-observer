'use strict';
// Session Observer dashboard — Updates, their data: the server's channel, whether it runs a dev build, and on the dev
// channel a newer version to update to (GET /api/update). The server asks GitHub at most once an hour; this only reads
// its answer. And what is new after an update: the feature release whose notes this browser has not opened.
const UPDATE_CHECK_MS = 30 * 60 * 1000;

/** @type {{ status: UpdateStatus | null }} */
const updateView = { status: null }; // { version, channel, dev, newer, command }

async function requestUpdateStatus() {
  try {
    const response = await fetch('/api/update');
    if (!response.ok) return; // a server from before the dev channel has no /api/update
    updateView.status = /** @type {UpdateStatus} */ (await response.json());
  } catch {
    return;
  }
  renderUpdateNotice();
}

// a release's [major, minor], or null for a dev build (0.36.0-dev.4) and for text that is no version
/** @param {string | null} version */
function featureNumbers(version) {
  const match = /^(?<major>\d+)\.(?<minor>\d+)\.\d+$/.exec(version || '');
  return match?.groups ? [Number(match.groups.major), Number(match.groups.minor)] : null;
}

// The feature release (x.y.0) to mark as new when the server runs this version, or null. Its notes have the highlights,
// so 0.36.1 gives 0.36.0 to a browser that last saw 0.35.0; a version with only fixes gives nothing. With no version
// seen yet there is nothing to compare with: this one is kept.
/** @param {string} version */
function newFeatureRelease(version) {
  const numbers = featureNumbers(version);
  if (!numbers) return null;
  const seen = featureNumbers(storage.get(SETTING_KEYS.versionSeen));
  if (!seen) {
    markVersionSeen(version);
    return null;
  }
  const isNewer = numbers[0] > seen[0] || (numbers[0] === seen[0] && numbers[1] > seen[1]);
  return isNewer ? `${numbers[0]}.${numbers[1]}.0` : null;
}

/** @param {string} version */
const markVersionSeen = version => storage.set(SETTING_KEYS.versionSeen, version);
