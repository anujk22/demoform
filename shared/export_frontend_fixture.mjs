import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const sharedDirectory = path.dirname(fileURLToPath(import.meta.url));
const repositoryDirectory = path.dirname(sharedDirectory);
const requireFromFrontend = createRequire(path.join(repositoryDirectory, 'frontend', 'package.json'));
const { buildSync } = requireFromFrontend('esbuild');

const result = buildSync({
  absWorkingDir: repositoryDirectory,
  entryPoints: ['frontend/src/fixture.ts'],
  bundle: true,
  format: 'cjs',
  platform: 'node',
  write: false,
});

const fixtureModule = { exports: {} };
const evaluate = new Function('module', 'exports', result.outputFiles[0].text);
evaluate(fixtureModule, fixtureModule.exports);
process.stdout.write(JSON.stringify(fixtureModule.exports.developmentManifest));
