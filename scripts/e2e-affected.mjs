#!/usr/bin/env node
// 按改动只跑相关的 E2E：根据 git diff 算出受影响的用例页，再把页面 id 通过 E2E_PAGES 交给 pages.spec。
// 冒烟（sdk.spec）很快，有任何相关改动都会带上。日常提速用；发版前仍跑全量 test:e2e。
//
// 用法：node scripts/e2e-affected.mjs [--base <ref>] [--files a,b] [--dry-run] [其余参数原样传给 playwright]
//   --base   与哪个提交比较（默认 HEAD，即工作区里未提交的改动，含未跟踪文件）
//   --dry-run 只打印选中的页面，不跑测试
//   --files  用逗号分隔的文件列表代替 git diff（看「改这些文件会跑哪些页」）
//
// 选页规则：
//   1. test/src/pages 下的文件 → 自身对应的页面，以及（传递地）引用它的页面
//   2. src/components、src/hooks 下的文件 → 页面源码里出现了它导出的名字的页面；
//      文件本身没有导出名（内部辅助文件）时，改用直接引用它的文件的导出名
//   3. 其余会影响所有页面的文件（drivers/utils/provider、测试工程骨架、E2E 配置、依赖）→ 全量
//   4. 文档、示例、单测等与 E2E 无关的文件 → 忽略

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pagesRoot = join(repoRoot, 'test/src/pages');
const EXTS = ['.tsx', '.ts'];

// ── 参数 ──
const argv = process.argv.slice(2);
let base = 'HEAD';
let dryRun = false;
let files = null;
const passThrough = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--base') base = argv[++i];
  else if (argv[i] === '--dry-run') dryRun = true;
  else if (argv[i] === '--files') files = argv[++i].split(',').filter(Boolean);
  else passThrough.push(argv[i]);
}
if (!base || base.startsWith('-')) throw new Error('--base 需要一个 git ref');

// ── 改动文件 ──
const git = (...args) => execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8' }).split('\n').filter(Boolean);
const changed = files ?? [...new Set([
  ...git('diff', '--name-only', base, '--'),
  ...git('ls-files', '--others', '--exclude-standard'),
])];

const IGNORED = [
  /^docs\//, /^examples\//, /^dist\//, /\.md$/, /^LICENSE$/,
  /^src\/.*__tests__\//, /^src\/.*\.test\.tsx?$/, /^vitest\.config\.ts$/,
  /^vite\.config\.ts$/, /^vite\.examples\.config\.ts$/,
  /^scripts\/(?!e2e-affected\.mjs$)/, /^test-results\//, /^\.gitignore$/,
];
const FULL = [
  /^package\.json$/, /^yarn\.lock$/, /^package-lock\.json$/, /^tsconfig\.json$/, /^\.env/,
  /^playwright\.config\.mjs$/, /^scripts\/e2e-affected\.mjs$/, /^test\/e2e\//,
  /^test\/(?!src\/pages\/)/, // 测试工程骨架：App、Provider、config、样式、vite 配置等
  /^src\/(?!components\/|hooks\/)/, // drivers / utils / provider / context / loader / types / index.ts
];

// ── 源码解析 ──
function read(file) { return readFileSync(file, 'utf8'); }

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) { if (entry.name !== '__tests__') walk(full, out); }
    else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) out.push(full);
  }
  return out;
}

function resolveImport(fromFile, spec) {
  if (!spec.startsWith('.')) return null;
  const target = resolve(dirname(fromFile), spec);
  for (const candidate of [target, ...EXTS.map((e) => target + e), ...EXTS.map((e) => join(target, 'index' + e))]) {
    if (existsSync(candidate) && /\.tsx?$/.test(candidate)) return candidate;
  }
  return null;
}

/** 真正使用的本地依赖（只看 import；`export … from` 这种纯转发不算使用）。 */
function localImports(file) {
  const out = [];
  for (const m of read(file).matchAll(/import\s[^'"]*?from\s+['"]([^'"]+)['"]/g)) {
    const target = resolveImport(file, m[1]);
    if (target) out.push(target);
  }
  return out;
}

function exportedNames(file) {
  const src = read(file);
  const names = new Set();
  for (const m of src.matchAll(/export\s+(?:const|function|class|let)\s+(\w+)/g)) names.add(m[1]);
  for (const m of src.matchAll(/export\s+\{([^}]+)\}/g)) {
    for (const part of m[1].split(',')) {
      const name = part.trim().replace(/^type\s+/, '').split(/\s+as\s+/).pop()?.trim();
      if (name && !part.trim().startsWith('type ')) names.add(name);
    }
  }
  return names;
}

/** 反向依赖：file → 直接引用它的文件 */
function reverseGraph(files) {
  const rev = new Map();
  for (const f of files) for (const dep of localImports(f)) {
    if (!rev.has(dep)) rev.set(dep, new Set());
    rev.get(dep).add(f);
  }
  return rev;
}

// ── 页面 id ↔ 页面文件（解析 App.tsx 的 PAGE_MAP 与各目录 index 的 re-export）──
function pageFiles() {
  const appFile = join(repoRoot, 'test/src/App.tsx');
  const app = read(appFile);
  const namespaces = new Map(); // OverlayPages → 目录 index 文件
  const direct = new Map();     // CapabilitiesPage → 文件
  for (const m of app.matchAll(/import \* as (\w+) from '([^']+)'/g)) namespaces.set(m[1], resolveImport(appFile, m[2]));
  for (const m of app.matchAll(/import \{([^}]+)\} from '(\.\/pages\/[^']+)'/g)) {
    for (const name of m[1].split(',').map((s) => s.trim()).filter(Boolean)) direct.set(name, resolveImport(appFile, m[2]));
  }
  const fromIndex = (indexFile, name) => {
    for (const m of read(indexFile).matchAll(/export \{([^}]+)\} from '([^']+)'/g)) {
      for (const part of m[1].split(',')) {
        if (part.split(/\s+as\s+/).pop().trim() === name) return resolveImport(indexFile, m[2]);
      }
    }
    return null;
  };
  const block = app.slice(app.indexOf('const PAGE_MAP'), app.indexOf('};', app.indexOf('const PAGE_MAP')));
  const byId = new Map();
  for (const m of block.matchAll(/^\s*'?([\w-]+)'?:\s*(?:(\w+)\.)?(\w+),/gm)) {
    const [, id, ns, name] = m;
    const file = ns ? fromIndex(namespaces.get(ns), name) : direct.get(name);
    if (!file) throw new Error(`无法定位页面 ${id} 的源文件（${ns ? `${ns}.` : ''}${name}），请检查 test/src/App.tsx`);
    byId.set(id, file);
  }
  return byId;
}

const PUBLIC_NAMES = exportedNames(join(repoRoot, 'src/index.ts'));

/**
 * 改动文件影响到的公开 API 名字：自身及所有（传递地）import 了它的源文件里，属于公开 API 的导出名。
 * 例如改 maskPath.ts 会带上 MapMask 和 Map；改 useMapEvent 会带上内部用到它的组件。
 */
function publicNamesAffectedBy(file, srcRev) {
  const names = new Set();
  const seen = new Set([file]);
  const queue = [file];
  while (queue.length) {
    const current = queue.shift();
    for (const n of exportedNames(current)) if (PUBLIC_NAMES.has(n)) names.add(n);
    for (const user of srcRev.get(current) ?? []) {
      if (seen.has(user)) continue;
      seen.add(user);
      queue.push(user);
    }
  }
  return names;
}

// ── 计算 ──
const relevant = changed.filter((f) => !IGNORED.some((re) => re.test(f)));
const fullReason = relevant.find((f) => FULL.some((re) => re.test(f)));

function selectPages() {
  const byId = pageFiles();
  const pageSources = [...byId].map(([id, file]) => [id, file, read(file)]);
  const pageTree = walk(pagesRoot);
  const pageRev = reverseGraph(pageTree);
  const srcRev = reverseGraph(walk(join(repoRoot, 'src')));
  const selected = new Map(); // id → 原因

  for (const rel of relevant) {
    const abs = join(repoRoot, rel);
    if (rel.startsWith('test/src/pages/')) {
      // 页面文件及其（传递）引用方
      const hit = new Set([abs]);
      const queue = [abs];
      while (queue.length) for (const user of pageRev.get(queue.shift()) ?? []) {
        if (!hit.has(user)) { hit.add(user); queue.push(user); }
      }
      for (const [id, file] of byId) if (hit.has(file)) selected.set(id, rel);
    } else if (/^src\/(components|hooks)\//.test(rel)) {
      if (!existsSync(abs)) return { full: `${rel}（已删除）` };
      const names = publicNamesAffectedBy(abs, srcRev);
      if (names.size === 0) return { full: `${rel}（找不到受影响的公开导出）` };
      const re = new RegExp(`\\b(?:${[...names].join('|')})\\b`);
      for (const [id, , src] of pageSources) if (re.test(src)) selected.set(id, rel);
    }
  }
  return { selected };
}

// ── 执行 ──
const playwrightArgs = ['playwright', 'test', ...passThrough];
let env = { ...process.env };

if (relevant.length === 0) {
  console.log(`[e2e-affected] 相对 ${base} 没有与 E2E 相关的改动，跳过。`);
  process.exit(0);
}

if (fullReason) {
  console.log(`[e2e-affected] ${fullReason} 影响所有页面，跑全量。`);
  delete env.E2E_PAGES;
} else {
  const result = selectPages();
  if (result.full) {
    console.log(`[e2e-affected] ${result.full}，跑全量。`);
    delete env.E2E_PAGES;
  } else {
    const ids = [...result.selected.keys()];
    console.log(`[e2e-affected] 相对 ${base} 的改动影响 ${ids.length} 个页面${ids.length ? '：' : '，只跑冒烟。'}`);
    for (const [id, reason] of result.selected) console.log(`  - ${id}  ← ${reason}`);
    env.E2E_PAGES = ids.join(',');
  }
}

if (dryRun) process.exit(0);
const run = spawnSync('npx', playwrightArgs, { cwd: repoRoot, env, stdio: 'inherit' });
process.exit(run.status ?? 1);
