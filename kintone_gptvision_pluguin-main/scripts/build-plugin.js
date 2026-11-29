'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
const { kintonePluginId: expectedId } = require('../package.json');
const keyPath = path.join(root, 'private.ppk');
const sourcePath = path.join(root, 'src');
const outputPath = path.join(root, 'dist/plugin.zip');

async function build() {
  const privateKey = fs.readFileSync(keyPath, 'utf8');
  const publicKey = crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'der' });
  const id = crypto.createHash('sha256').update(publicKey).digest('hex').slice(0, 32)
    .replace(/[0-9a-f]/g, (digit) => String.fromCharCode(97 + parseInt(digit, 16)));
  if (!expectedId || id !== expectedId) throw new Error('Signing key mismatch');
  // Use the same checked key for packing, including every rebuild in watch mode.
  const pack = require('@kintone/plugin-packer/from-manifest');
  const result = await pack(path.join(sourcePath, 'manifest.json'), privateKey);
  if (result.id !== expectedId) throw new Error('Packaged plugin ID mismatch');
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, result.plugin);
  console.log('Succeeded: dist/plugin.zip (ID: ' + result.id + ')');
}
function reportError() {
  console.error('Build stopped: check src, the existing private.ppk and kintonePluginId. No ZIP was replaced.');
  process.exitCode = 1;
}
async function main() {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== '--watch')) throw new Error('Only --watch is supported');
  await build();
  if (!args.includes('--watch')) return;
  const chokidar = require('chokidar');
  let running = false;
  let pending = false;
  const rebuild = async () => {
    pending = true;
    if (running) return;
    running = true;
    while (pending) {
      pending = false;
      try { await build(); process.exitCode = 0; } catch (error) { reportError(); }
    }
    running = false;
  };
  chokidar.watch([sourcePath, keyPath], {
    ignoreInitial: true,
    awaitWriteFinish: { stabilityThreshold: 1000, pollInterval: 250 }
  }).on('all', rebuild).on('error', reportError);
}
main().catch(reportError);
