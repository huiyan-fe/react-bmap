/**
 * DistrictLayer 的「SDK 私有字段契约」测试。
 *
 * DistrictLayer 没有公开 setStyle：运行时改样式依赖 SDK 内部结构：
 *   raw._config                                  → 填充/描边配置
 *   raw._layer.overlayData[i].setOptions(...)    → 已绘制多边形
 *
 * 这组测试锁定的是「我们假设的私有结构 + 缺失时的降级行为」：
 * - 结构存在 → 原地更新，不重建
 * - 结构缺失（SDK 改名/改结构）→ apply 返回 false，回退重建，不崩溃
 *
 * 注意：fake 只能防止我们自己改坏；百度真的改 SDK 内部字段时，需要真机契约回归
 * （见 README/发布清单中的 JSAPI 升级检查）。
 */
import { describe, it, expect, vi } from 'vitest';
import { DistrictLayer } from '../index';
import { renderInMapContext } from '../../../__tests__/renderWithMap';
import { makeFakeDriver } from '../../../__tests__/fakeDriver';

function setup(rawFactory: () => Record<string, any>) {
  const driver = makeFakeDriver({ loaded: true });
  const raws: Array<Record<string, any>> = [];
  driver.createDistrictLayer = vi.fn(() => {
    const raw = rawFactory();
    raws.push(raw);
    return { __brand: 'LayerHandle', kind: 'district', raw };
  });
  return { driver, raws };
}

describe('DistrictLayer 私有字段契约', () => {
  it('存在 _config / _layer.overlayData 时：样式原地更新，不重建', () => {
    const overlay = { setOptions: vi.fn() };
    const { driver, raws } = setup(() => ({
      _config: { fillColor: '#111' },
      _layer: { overlayData: [overlay] },
    }));

    const { rerender } = renderInMapContext(<DistrictLayer fillColor="#111" />, { driver });
    expect(driver.createDistrictLayer).toHaveBeenCalledTimes(1);

    rerender(<DistrictLayer fillColor="#222" />);
    expect(driver.createDistrictLayer).toHaveBeenCalledTimes(1);
    expect(raws[0]._config.fillColor).toBe('#222');
    expect(overlay.setOptions).toHaveBeenCalledWith(expect.objectContaining({ fillColor: '#222' }));
    expect(driver.removeLayer).not.toHaveBeenCalled();
  });

  it('fillColor 为数组时：按 overlay 下标取色', () => {
    const overlays = [{ setOptions: vi.fn() }, { setOptions: vi.fn() }];
    const { driver } = setup(() => ({
      _config: { fillColor: ['#a', '#b'] },
      _layer: { overlayData: overlays },
    }));

    const { rerender } = renderInMapContext(<DistrictLayer fillColor={['#a', '#b'] as any} />, { driver });
    rerender(<DistrictLayer fillColor={['#c', '#d'] as any} />);
    expect(overlays[0].setOptions).toHaveBeenCalledWith(expect.objectContaining({ fillColor: '#c' }));
    expect(overlays[1].setOptions).toHaveBeenCalledWith(expect.objectContaining({ fillColor: '#d' }));
  });

  it('私有结构缺失（SDK 变更）时：回退重建，而不是崩溃/静默失效', () => {
    vi.useFakeTimers();
    try {
      const { driver } = setup(() => ({}));

      const { rerender } = renderInMapContext(<DistrictLayer fillColor="#111" />, { driver });
      vi.runAllTimers(); // deferMount：等首帧挂载
      expect(driver.createDistrictLayer).toHaveBeenCalledTimes(1);

      rerender(<DistrictLayer fillColor="#222" />);
      vi.runAllTimers();
      expect(driver.createDistrictLayer).toHaveBeenCalledTimes(2);
      expect(driver.removeLayer).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
