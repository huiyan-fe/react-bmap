import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const fixture = join(root, 'scripts', 'package-consumer');
const npmCli = process.env.npm_execpath;
if (!npmCli?.endsWith('npm-cli.js')) {
  throw new Error('Run this check with npm run test:package after npm run build.');
}
const npm = (args, options) => execFileSync(process.execPath, [npmCli, ...args], options);
const temp = mkdtempSync(join(tmpdir(), 'react-bmap-package-'));

try {
  // A real tarball, with no lifecycle recursion and no access to repo dev dependencies.
  const [pack] = JSON.parse(npm(['pack', '--ignore-scripts', '--json', '--pack-destination', temp], {
    cwd: root,
    encoding: 'utf8',
  }));
  for (const major of [18, 19]) {
    console.log(`\n==> Packed consumer: React ${major}`);
    const cwd = join(temp, `react-${major}`);
    mkdirSync(cwd);
    cpSync(fixture, cwd, { recursive: true });
    writeFileSync(join(cwd, 'package.json'), JSON.stringify({ private: true, type: 'module' }));
    const registry = process.env.REACT_BMAP_TEST_REGISTRY || 'https://registry.npmjs.org';
    npm([
      'install', '--ignore-scripts', '--no-audit', '--no-fund', `--registry=${registry}`,
      join(temp, pack.filename), `react@${major}`, `react-dom@${major}`,
      `@types/react@${major}`, `@types/react-dom@${major}`,
    ], { cwd, stdio: 'inherit' });

    const run = (...args) => execFileSync(process.execPath, args, { cwd, stdio: 'inherit' });
    run('runtime.mjs');
    const tsc = join(root, 'node_modules', 'typescript', 'bin', 'tsc');
    const flags = [
      '--noEmit', '--strict', '--skipLibCheck', 'false', '--target', 'ES2020',
      '--jsx', 'react-jsx', '--types', 'react,react-dom',
    ];
    run(tsc, ...flags, '--module', 'NodeNext', 'consumer.tsx', 'consumer.cts');
    run(tsc, ...flags, '--module', 'ESNext', '--moduleResolution', 'Bundler', 'consumer.tsx');
  }
  console.log('\nPacked consumer checks passed.');
} finally {
  rmSync(temp, { recursive: true, force: true });
}
