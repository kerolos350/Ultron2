'use strict';
/* Ultron — shared filesystem defaults.
 *
 * The desktop app and the standalone web server must agree on the folder a
 * chat/project works in when the user has not picked one. Use a dedicated
 * "Ultron" folder rather than all of $HOME so model-written files never mix
 * with the user's own documents:
 *   Linux / macOS : ~/Ultron
 *   Windows       : C:\Users\<YourUsername>\AppData\Ultron
 * The app's private data (~/.ultron, keys, settings) is separate and unchanged.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const APP_FOLDER = 'Ultron';

function defaultProjectFolder() {
  const base = process.platform === 'win32'
    ? path.join(os.homedir(), 'AppData', APP_FOLDER)
    : path.join(os.homedir(), APP_FOLDER);
  try {
    fs.mkdirSync(base, { recursive: true });
    return base;
  } catch {
    // A read-only or otherwise unusable home must not break chat boot; fall
    // back to the home directory so the sandbox still has a real root.
    return os.homedir();
  }
}

module.exports = { defaultProjectFolder, APP_FOLDER };
