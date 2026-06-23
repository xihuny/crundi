/**
 * electron-builder afterPack hook — node-pty fixes for macOS/Linux.
 *
 * Two problems break PTY spawning in the packaged app:
 *
 *  1. spawn-helper executable bit. node-pty execs a `spawn-helper` binary via
 *     posix_spawnp. npm's prebuild extraction can drop the +x bit, so spawns
 *     fail with "posix_spawnp failed". Restore 0755.
 *
 *  2. helperPath double-".unpacked". node-pty computes the helper path then runs
 *     `helperPath.replace('app.asar', 'app.asar.unpacked')` to redirect from the
 *     asar into the unpacked dir. Crundi runs the server directly from
 *     app.asar.unpacked, so the path is ALREADY unpacked and the naive replace
 *     corrupts it to `app.asar.unpacked.unpacked` (nonexistent) → spawn fails.
 *     Patch the replace to be idempotent (skip when already ".unpacked").
 */
const { join } = require('path');
const { chmodSync, readFileSync, writeFileSync } = require('fs');
const { execSync } = require('child_process');

exports.default = async function afterPack(context) {
  const platform = context.electronPlatformName; // 'darwin' | 'win32' | 'linux'
  if (platform === 'win32') return; // Windows uses conpty, no spawn-helper

  const appOutDir = context.appOutDir;
  const productName = context.packager.appInfo.productFilename;
  const unpacked = platform === 'darwin'
    ? join(appOutDir, `${productName}.app`, 'Contents', 'Resources', 'app.asar.unpacked')
    : join(appOutDir, 'resources', 'app.asar.unpacked');
  const nodePty = join(unpacked, 'node_modules', 'node-pty');

  // 1. chmod +x every spawn-helper
  try {
    const found = execSync(`find "${nodePty}" -name spawn-helper`, { encoding: 'utf8' }).trim();
    for (const f of found.split('\n').filter(Boolean)) {
      chmodSync(f, 0o755);
      console.log('[afterPack] chmod +x', f);
    }
  } catch (err) {
    console.warn('[afterPack] could not chmod spawn-helper:', err.message);
  }

  // 2. patch the double-".unpacked" helperPath bug
  const unixTerm = join(nodePty, 'lib', 'unixTerminal.js');
  try {
    const orig = readFileSync(unixTerm, 'utf8');
    const buggy = `helperPath = helperPath.replace('app.asar', 'app.asar.unpacked');`;
    const fixed = `helperPath = helperPath.replace(/app\\.asar(?!\\.unpacked)/, 'app.asar.unpacked');`;
    if (orig.includes(buggy)) {
      writeFileSync(unixTerm, orig.replace(buggy, fixed));
      console.log('[afterPack] patched node-pty helperPath replace in', unixTerm);
    } else if (orig.includes(fixed)) {
      console.log('[afterPack] node-pty helperPath already patched');
    } else {
      console.warn('[afterPack] node-pty helperPath line not found — node-pty may have changed');
    }
  } catch (err) {
    console.warn('[afterPack] could not patch unixTerminal.js:', err.message);
  }
};
