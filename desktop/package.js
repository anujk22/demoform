const path = require('node:path');
const { packager } = require('@electron/packager');

const desktopRoot = __dirname;
const repositoryRoot = path.resolve(desktopRoot, '..');

packager({
  dir: desktopRoot,
  name: 'Demoform',
  appBundleId: 'com.demoform.desktop',
  appVersion: '0.1.0',
  arch: 'arm64',
  platform: 'darwin',
  out: path.join(desktopRoot, 'out'),
  overwrite: true,
  asar: true,
  extraResource: [path.join(repositoryRoot, 'packaging', 'dist', 'demoform-sidecar')],
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
