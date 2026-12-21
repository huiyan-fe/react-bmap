import { expect, test, type Page } from '@playwright/test';
import { PAGES } from '../src/config';

// 手动测试工程的全量巡检：每个用例页 × 每个 SDK 版本，在真实 SDK 上
//   1. 打开页面，等 SDK 就绪和首帧稳定；
//   2. 依次点一遍右侧面板里的按钮、复选框，并把下拉框切到下一项（等价于手动测试时逐个点控件）；
// 全程断言没有未捕获异常、没有 console.error、没有被库吞掉的 SDK 调用失败（debugWarn），
// 且渲染树没有崩溃。新增页面只要登记进 test/src/config.ts 的 PAGES 就会自动纳入。

// 各页互相独立（每个用例新开页面），允许在 E2E_WORKERS > 1 时并行
test.describe.configure({ mode: 'parallel' });

const VERSIONS = ['3.0', '4.0'] as const;
// SDK 就绪后再等一段时间，让 effect、异步回调、首帧渲染里的错误暴露出来
const SETTLE_MS = Number(process.env.E2E_SETTLE_MS || 2500);
// 每次操作控件后的等待，给 SDK 的异步重绘/回调留时间
const STEP_MS = Number(process.env.E2E_STEP_MS || 300);
// 单页最多操作的控件数，避免个别控件很多的页面拖长整轮巡检
const MAX_STEPS = 60;

// 与库无关、外部环境导致的噪音。只放确认过与被测代码无关的条目。
const IGNORED = [
  /Failed to load resource/,
  // WMS 页用的第三方公开服务不回 CORS 头
  /blocked by CORS policy/,
];

// 已知问题：只放行匹配的那一条错误，页面上的其他错误照常报。放行时会在报告里加注释。
// key 为 `${version}:${pageId}`。修好后删掉条目。
const KNOWN_ISSUES: Record<string, { pattern: RegExp; reason: string }> = {
  '4.0:map-mask': {
    pattern: /reading 'drawer'/,
    reason: '<Map mask> 首帧加遮罩时 SDK 偶发 getDrawer/_addDom 读 undefined（时序相关，约半数运行出现）',
  },
  '4.0:deckgl-layer': {
    pattern: /DeckglLayer: initialization of ScatterplotLayer.*assertion failed/,
    reason: 'deck.gl ScatterplotLayer 初始化 assertion failed，待确认是否只在 swiftshader 下出现',
  },
};

function watchProblems(page: Page) {
  const problems: string[] = [];
  let step = '首屏';
  page.on('pageerror', (err) => {
    const frames = (err.stack ?? '').split('\n').slice(1, 4).map((line) => line.trim()).join(' | ');
    problems.push(`[${step}] pageerror: ${err.message}${frames ? ` @ ${frames}` : ''}`);
  });
  page.on('console', (msg) => {
    const text = msg.text();
    if (IGNORED.some((re) => re.test(text))) return;
    if (msg.type() === 'error') problems.push(`[${step}] console.error: ${text}`);
    // debugWarn：库在 catch 里吞掉的 SDK 调用失败，真机上最常见的「静默不生效」来源
    else if (msg.type() === 'warning' && text.startsWith('[react-bmap]') && text.includes('调用失败')) {
      problems.push(`[${step}] debugWarn: ${text}`);
    }
  });
  return { problems, setStep: (name: string) => { step = name; } };
}

/** 依次操作面板里的控件；每步都重新定位，容忍控件随状态变化出现/消失。 */
async function exerciseControls(page: Page, setStep: (name: string) => void) {
  const controls = page.locator('.test-controls').locator('button, input[type=checkbox], select');
  const total = Math.min(await controls.count(), MAX_STEPS);
  for (let i = 0; i < total; i++) {
    const control = controls.nth(i);
    if (!(await control.isVisible().catch(() => false)) || !(await control.isEnabled().catch(() => false))) continue;
    const tag = await control.evaluate((node) => node.tagName.toLowerCase()).catch(() => '');
    const label = (await control.evaluate((node) => {
      const el = node as HTMLElement;
      return (el.closest('label')?.textContent || el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 40);
    }).catch(() => '')) || `${tag}#${i}`;
    setStep(`${tag} ${label}`);
    try {
      if (tag === 'select') {
        const values = await control.locator('option').evaluateAll((options) => options.map((o) => (o as HTMLOptionElement).value));
        const current = await control.inputValue();
        const next = values[(values.indexOf(current) + 1) % values.length];
        if (next !== undefined && next !== current) await control.selectOption(next, { timeout: 2_000 });
      } else {
        await control.click({ timeout: 2_000 });
      }
    } catch {
      // 控件在操作前被重新渲染/移除，跳过即可；真正的问题由错误监听捕获
    }
    await page.waitForTimeout(STEP_MS);
  }
  setStep('操作后稳定期');
}

// E2E_PAGES：逗号分隔的页面 id，只跑这些页（scripts/e2e-affected.mjs 按改动生成）；空字符串表示一页都不跑
const ONLY = process.env.E2E_PAGES === undefined
  ? null
  : new Set(process.env.E2E_PAGES.split(',').map((id) => id.trim()).filter(Boolean));
const unknownIds = [...(ONLY ?? [])].filter((id) => !PAGES.some((p) => p.id === id));
if (unknownIds.length) throw new Error(`E2E_PAGES 里有未登记的页面 id：${unknownIds.join(', ')}`);
const TARGETS = PAGES.filter((item) => item.ready && (!ONLY || ONLY.has(item.id)));

for (const version of VERSIONS) {
  test.describe(`v${version} 用例页巡检`, () => {
    for (const p of TARGETS) {
      test(`${p.category}/${p.name}`, async ({ page }) => {
        const known = KNOWN_ISSUES[`${version}:${p.id}`];
        test.setTimeout(120_000);

        const { problems, setStep } = watchProblems(page);
        await page.goto(`/${p.id}?version=${version}`, { waitUntil: 'domcontentloaded' });

        const main = page.locator('.app-main');
        const loadFailed = page.getByText(/地图 API 加载失败/);
        await expect(main.or(loadFailed), '等待 SDK 加载结果').toBeVisible({ timeout: 40_000 });
        // 加载失败时把控制台里的原因（SDK 脚本超时 / driver chunk 拉取失败等）一起报出来
        expect(await loadFailed.count(), `SDK 加载失败：\n${problems.join('\n')}`).toBe(0);
        await expect(main.locator(':scope > *').first(), '用例页有内容').toBeVisible();

        await page.waitForTimeout(SETTLE_MS);
        // React 渲染树崩溃会卸掉整棵树，.app-main 跟着消失
        await expect(main, '首屏稳定期内没有崩溃').toBeVisible();

        await exerciseControls(page, setStep);
        await page.waitForTimeout(SETTLE_MS);
        await expect(main, '操作控件后没有崩溃').toBeVisible();
        const unexpected = problems.filter((item) => !known?.pattern.test(item));
        if (known && unexpected.length < problems.length) {
          test.info().annotations.push({ type: 'known-issue', description: known.reason });
        }
        expect(unexpected, `页面 /${p.id}?version=${version} 出现错误`).toEqual([]);
      });
    }
  });
}
