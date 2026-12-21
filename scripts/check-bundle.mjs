#!/usr/bin/env node
// 发布产物的按需打包自检（需先 npm run build）：
// 模拟只用 <BMapProvider> + <Map> 的用户项目，用 vite（rollup）打包 dist，断言
//   1. 首屏代码不含其他组件（tree-shaking 生效，依赖 preserveModules + sideEffects:false）；
//   2. v3Driver / v4Driver 都是动态 chunk，不在首屏代码里（BMapProvider 按版本加载）；
// 并打印体积，作为优化效果的参考数字。

import { build } from 'vite';
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const entry = join(root, 'dist/index.js');
if (!existsSync(entry)) throw new Error('dist/index.js 不存在，请先 npm run build');

const EXTERNAL = ['react', 'react-dom', 'react/jsx-runtime', '@baidumap/jsapi-loader'];
const temp = mkdtempSync(join(tmpdir(), 'react-bmap-bundle-'));

async function bundle(name, code) {
  const file = join(temp, `${name}.js`);
  writeFileSync(file, code);
  const result = await build({
    configFile: false,
    logLevel: 'silent',
    root: temp,
    build: {
      write: false,
      minify: 'esbuild',
      modulePreload: false,
      rollupOptions: { input: file, external: EXTERNAL, preserveEntrySignatures: 'strict' },
    },
  });
  const chunks = (Array.isArray(result) ? result[0] : result).output.filter((o) => o.type === 'chunk');
  const byName = new Map(chunks.map((c) => [c.fileName, c]));
  const main = chunks.find((c) => c.isEntry);
  // 首屏：入口 chunk 及其静态 import 的闭包
  const initial = new Set();
  const queue = [main];
  while (queue.length) {
    const chunk = queue.shift();
    if (initial.has(chunk)) continue;
    initial.add(chunk);
    for (const dep of chunk.imports) if (byName.has(dep)) queue.push(byName.get(dep));
  }
  const modulesOf = (set) => [...set].flatMap((c) => Object.keys(c.modules));
  const size = (set) => {
    const code = [...set].map((c) => c.code).join('');
    return { raw: Buffer.byteLength(code), gzip: gzipSync(code).length };
  };
  const lazy = chunks.filter((c) => !initial.has(c));
  return { initial, lazy, modulesOf, size, all: new Set(chunks) };
}

const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
const fmt = ({ raw, gzip }) => `${kb(raw).padStart(9)}  gzip ${kb(gzip).padStart(8)}`;
const failures = [];

try {
  const mapOnly = await bundle('map-only', `import { BMapProvider, Map } from ${JSON.stringify(entry)};\nconsole.log(BMapProvider, Map);\n`);
  const full = await bundle('full', `import * as all from ${JSON.stringify(entry)};\nconsole.log(all);\n`);

  const initialModules = mapOnly.modulesOf(mapOnly.initial).map((m) => m.slice(root.length));
  const lazyModules = mapOnly.modulesOf(new Set(mapOnly.lazy)).map((m) => m.slice(root.length));

  // 其他组件目录下的模块、以及所有覆盖物/控件/图层共用的组件工厂，都不该出现在只用 Map 的首屏里。
  // maskPath 是 <Map mask> 用到的纯函数，属于 Map 的正常依赖。
  const leaked = initialModules.filter((m) =>
    (/dist\/components\/(Overlay|Control|Layer|Menu|Panorama)\//.test(m) && !m.endsWith('/Overlay/maskPath.js'))
    || m.endsWith('dist/utils/createComponent.js'));
  if (leaked.length) failures.push(`只用 Map 时首屏仍带上了其他组件：\n    ${leaked.join('\n    ')}`);
  // 产物若又变回单文件，上面按模块路径的检查会失效；再按组件 displayName 查一遍代码内容
  const initialCode = [...mapOnly.initial].map((c) => c.code).join('');
  const names = [...initialCode.matchAll(/displayName:\s*"(\w+)"/g)].map((m) => m[1]).filter((n) => n !== 'Map');
  if (names.length) failures.push(`只用 Map 时首屏仍带上了这些组件：${[...new Set(names)].slice(0, 10).join(', ')}…`);
  for (const driver of ['v3Driver', 'v4Driver']) {
    if (initialModules.some((m) => m.includes(`dist/drivers/${driver}.js`))) failures.push(`${driver} 被静态打进了首屏代码`);
    if (!lazyModules.some((m) => m.includes(`dist/drivers/${driver}.js`))) failures.push(`没有找到 ${driver} 的动态 chunk`);
  }

  const lazySize = (name) => mapOnly.size(new Set(mapOnly.lazy.filter((c) => Object.keys(c.modules).some((m) => m.includes(name)))));
  console.log('[bundle] 用户项目只引入 BMapProvider + Map：');
  console.log(`  首屏代码            ${fmt(mapOnly.size(mapOnly.initial))}`);
  console.log(`  v4Driver（按需）    ${fmt(lazySize('dist/drivers/v4Driver.js'))}`);
  console.log(`  v3Driver（仅 3.0）  ${fmt(lazySize('dist/drivers/v3Driver.js'))}`);
  console.log(`[bundle] 引入全部导出：  ${fmt(full.size(full.all))}`);
} finally {
  rmSync(temp, { recursive: true, force: true });
}

if (failures.length) {
  console.error(`\n[bundle] ✗\n  - ${failures.join('\n  - ')}`);
  process.exit(1);
}
console.log('\n[bundle] ✓ 通过');
