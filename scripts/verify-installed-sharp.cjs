'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { existsSync } = require('node:fs');
const path = require('node:path');

const [exe, bundle] = process.argv.slice(2);
assert.equal(process.platform, 'win32');
assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
assert.equal(process.env.GITHUB_EVENT_NAME, 'pull_request');
assert.ok(path.isAbsolute(exe) && path.isAbsolute(bundle));
assert.ok(existsSync(path.join(bundle, 'index.js')), 'Installed backend entry point is missing');
const probe = String.raw`
const { createRequire } = require('node:module');
const path = require('node:path');
const assert = require('node:assert/strict');
const fromBundle = createRequire(path.join(process.argv[1], 'index.js'));
let phase = 'resolve-native';
(async () => {
  const addon = '@img/sharp-win32-x64/sharp.node';
  assert.match(fromBundle.resolve(addon), /[/\\]server-bundle[/\\]node_modules[/\\]/i);
  phase = 'load-native';
  fromBundle(addon);
  phase = 'resolve-sharp';
  assert.match(fromBundle.resolve('sharp'), /[/\\]server-bundle[/\\]node_modules[/\\]/i);
  phase = 'load-sharp';
  const sharp = fromBundle('sharp');
  phase = 'convert-webp';
  const webp = await sharp({create:{width:4,height:4,channels:3,background:'#334455'}}).webp().toBuffer();
  const info = await sharp(webp).metadata();
  assert.equal(info.format, 'webp');
  assert.equal(info.width, 4);
  console.log('Installed Sharp native addon loaded and produced WebP.');
})().catch(error => {
  const codes = new Set(['MODULE_NOT_FOUND','ERR_DLOPEN_FAILED','ERR_ASSERTION']);
  const code = codes.has(error.code) ? error.code : 'unknown';
  const reason = ['The specified module could not be found','The specified procedure could not be found','%1 is not a valid Win32 application']
    .find(reason => error.message?.includes(reason));
  console.error('Image runtime check:', phase, code, reason ?? '');
  process.exitCode = 1;
});
`;
const result = spawnSync(exe, ['-e', probe, bundle], {
  cwd: bundle,
  encoding: 'utf8',
  timeout: 25000,
  windowsHide: true,
  env: { ...process.env, NODE_PATH: '', NODE_OPTIONS: '', ELECTRON_RUN_AS_NODE: '1' },
});
const diagnostic = (result.stderr ?? '').split(/\r?\n/).find(line => /^Image runtime check: (?:resolve-native|load-native|resolve-sharp|load-sharp|convert-webp) (?:[A-Z_]+|unknown)(?: [A-Za-z0-9% .]+)?\s*$/.test(line));
assert.ok(result.status === 0 && result.stdout?.includes('Installed Sharp native addon loaded and produced WebP.'),
  diagnostic ?? ('Packaged Electron did not complete image conversion; exit status: ' + result.status));
console.log('Installed Sharp native addon loaded and produced WebP.');
