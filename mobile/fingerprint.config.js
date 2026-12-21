// Keep test/lint script edits in package.json from changing the native fingerprint,
// so over-the-air updates keep reaching the App Store build. (A script change cut off build 13.)
/** @type {import('expo/fingerprint').Config} */
const { SourceSkips } = require('expo/fingerprint');

module.exports = {
  sourceSkips: SourceSkips.PackageJsonScriptsAll,
};
