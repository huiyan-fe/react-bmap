import { defineConfig, devices } from '@playwright/test';

const port = process.env.E2E_PORT || '18092';
if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
  throw new Error('E2E_PORT must be a valid TCP port.');
}
const baseURL = `http://localhost:${port}`;
const ak = process.env.E2E_BMAP_AK;
if (!ak?.trim() && !process.argv.includes('--list')) {
  throw new Error('Set E2E_BMAP_AK to a JSAPI AK authorized for localhost before running test:e2e.');
}

export default defineConfig({
  testDir: './test/e2e',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  workers: 1,
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL,
    channel: process.env.E2E_CHROMIUM_CHANNEL || undefined,
    screenshot: 'only-on-failure',
    launchOptions: {
      args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
    },
  },
  webServer: {
    command: `npm run test:manual -- --host localhost --port ${port} --strictPort`,
    url: `${baseURL}/smoke.html`,
    env: { VITE_E2E_BMAP_AK: ak ?? '' },
    reuseExistingServer: false,
  },
});
