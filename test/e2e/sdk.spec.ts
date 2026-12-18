import { expect, test, type Page } from '@playwright/test';

async function openMap(page: Page, mode: string) {
  await page.goto(`/smoke.html?mode=${mode}`, { waitUntil: 'domcontentloaded' });
  const ready = page.getByTestId('ready');
  const error = page.getByTestId('sdk-error');
  await expect.poll(async () => {
    if (await error.isVisible()) return error.textContent();
    return ready.textContent();
  }, { timeout: 40_000, message: `Expected a ready ${mode} map (check localhost AK whitelist and SDK connectivity)` }).toBe('1');
}

async function readView(page: Page) {
  await page.getByRole('button', { name: '读取视角' }).click();
  return (await page.getByTestId('view').textContent()) ?? '';
}

for (const mode of ['v3', 'v4', 'compat']) {
  test(`${mode}: 真实 SDK 地图就绪、可读取视角并卸载`, async ({ page }) => {
    await openMap(page, mode);
    expect(await readView(page)).toMatch(/^\d+\.\d+,\d+\.\d+,12\.0$/);
    await page.getByRole('button', { name: '卸载地图' }).click();
    await expect(page.getByTestId('map')).toHaveCount(0);
  });
}

test('Provider 启动配置冲突不替换地图或重置视角', async ({ page }) => {
  await openMap(page, 'compat');
  const map = page.getByTestId('map');
  const original = await map.elementHandle();
  await page.getByRole('button', { name: '设置缩放 13' }).click();
  let before = '';
  await expect.poll(async () => {
    before = await readView(page);
    return before;
  }).toMatch(/,13\.0$/);

  await page.getByRole('button', { name: '请求不同启动配置' }).click();
  await expect(page.getByTestId('conflicts')).toHaveText('1');
  await expect(page.getByTestId('loading')).toHaveCount(0);
  await expect(page.getByTestId('ready')).toHaveText('1');
  expect(await map.evaluate((node, previous) => node === previous, original)).toBe(true);
  expect(await readView(page)).toBe(before);
});

async function countPointPixels(page: Page): Promise<number> {
  const box = await page.getByTestId('map').boundingBox();
  if (!box) return 0;
  const size = 96;
  const screenshot = await page.screenshot({
    clip: { x: box.x + (box.width - size) / 2, y: box.y + (box.height - size) / 2, width: size, height: size },
    scale: 'css',
  });
  return page.evaluate(async (base64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    let pixels = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] > 220 && data[i + 1] < 55 && data[i + 2] > 220) pixels++;
    }
    return pixels;
  }, screenshot.toString('base64'));
}

test('PointLayer 参数变更与移除只更新原实例，点仍有实际渲染', async ({ page }) => {
  await openMap(page, 'layer');
  const state = page.getByTestId('layer-call');
  const toggle = page.getByRole('button', { name: '切换 setDataParams' });
  const pointVisible = () => expect.poll(() => countPointPixels(page), {
    timeout: 15_000, message: 'Expected magenta PointLayer pixels near the map center',
  }).toBeGreaterThan(24);

  await expect(state).toHaveText('observing');
  await pointVisible();
  await toggle.click();
  await expect(state).toHaveText('with-params');
  await expect(page.getByTestId('same-layer')).toHaveText('true');
  await pointVisible();
  await toggle.click();
  await expect(state).toHaveText('without-params');
  await expect(page.getByTestId('same-layer')).toHaveText('true');
  await pointVisible();
  await page.getByRole('button', { name: '移除点图层' }).click();
  await expect.poll(() => countPointPixels(page), {
    timeout: 15_000, message: 'Expected magenta pixels to disappear after removing PointLayer',
  }).toBeLessThanOrEqual(24);
});
