import { defineConfig, devices } from '@playwright/test';
import { loadEnv } from 'vite';

const port = process.env.E2E_PORT || '18092';
if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
  throw new Error('E2E_PORT must be a valid TCP port.');
}
const baseURL = `http://localhost:${port}`;
// AK 优先取环境变量 E2E_BMAP_AK，否则用根目录 .env / .env.local 的 VITE_BMAP_AK（与 test:manual 同一来源）
const ak = process.env.E2E_BMAP_AK || loadEnv('development', process.cwd(), 'VITE_').VITE_BMAP_AK;
if (!ak?.trim() && !process.argv.includes('--list')) {
  throw new Error('Set VITE_BMAP_AK in .env (or E2E_BMAP_AK) to a JSAPI AK authorized for localhost before running test:e2e.');
}

const BROWSER_USE = {
  ...devices['Desktop Chrome'],
  // 无头模式下没有 GPU，BMapGL 需要 WebGL：用 SwiftShader 软渲染兜底
  launchOptions: {
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  },
};

export default defineConfig({
  testDir: './test/e2e',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  // 默认 4 个并行：全量约 11 分钟（串行约 27 分钟）。机器吃紧或排查时序问题时用 E2E_WORKERS=1
  workers: Number(process.env.E2E_WORKERS || 4),
  reporter: 'list',
  use: {
    baseURL,
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'chromium', use: BROWSER_USE },
    // 用本机已装的 Chrome，免去下载 Playwright 自带的 Chromium
    { name: 'chrome', use: { ...BROWSER_USE, channel: 'chrome' } },
  ],
  webServer: {
    command: `npm run test:manual -- --host localhost --port ${port} --strictPort`,
    url: `${baseURL}/smoke.html`,
    // VITE_BMAP_AK 覆盖 .env，让用例页巡检（pages.spec）与冒烟页用同一个 AK
    env: { VITE_E2E_BMAP_AK: ak ?? '', VITE_BMAP_AK: ak ?? '' },
    reuseExistingServer: false,
  },
});
