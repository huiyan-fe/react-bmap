/**
 * PointIconLayer / PointShapeLayer：style 走运行时 setStyleOptions，不整层重建。
 * 只有实例缺少 setStyleOptions（SDK 变更）时才回退重建。
 */
import { describe, it, expect, vi } from 'vitest';
import { PointIconLayer } from '../PointIconLayer';
import { PointShapeLayer } from '../PointShapeLayer';
import { renderInMapContext } from '../../../__tests__/renderWithMap';
import { makeFakeDriver } from '../../../__tests__/fakeDriver';

function setup(kind: 'icon' | 'shape', withSetter = true) {
  const driver = makeFakeDriver({ loaded: true });
  const raws: Array<Record<string, any>> = [];
  const create = vi.fn(() => {
    const raw: Record<string, any> = {};
    if (withSetter) {
      raw.setStyleOptions = vi.fn();
      raw.doOnceDraw = vi.fn();
    }
    raw.setData = vi.fn();
    raw.clearData = vi.fn();
    raws.push(raw);
    return { __brand: 'LayerHandle', kind: 'custom', raw };
  });
  if (kind === 'icon') driver.createPointIconLayer = create;
  else driver.createPointShapeLayer = create;
  return { driver, raws };
}

describe.each([
  ['PointIconLayer', 'icon'],
  ['PointShapeLayer', 'shape'],
] as Array<[string, 'icon' | 'shape']>)('%s style 运行时更新', (_name, kind) => {
  const Comp = kind === 'icon' ? PointIconLayer : PointShapeLayer;

  it('style 变化 → setStyleOptions + doOnceDraw，不重建', () => {
    const { driver, raws } = setup(kind);
    const { rerender } = renderInMapContext(<Comp style={{ size: 10 } as any} />, { driver });
    expect(raws.length).toBe(1);
    // 挂载时样式随构造下发，首帧不重复调用
    expect(raws[0].setStyleOptions).not.toHaveBeenCalled();

    rerender(<Comp style={{ size: 20 } as any} />);
    expect(raws.length).toBe(1);
    expect(raws[0].setStyleOptions).toHaveBeenCalledWith({ size: 20 });
    expect(raws[0].doOnceDraw).toHaveBeenCalled();
    expect(driver.removeLayer).not.toHaveBeenCalled();
  });

  it('边框属性变化 → setStyleOptions，不重建', () => {
    const { driver, raws } = setup(kind);
    const { rerender } = renderInMapContext(<Comp style={{ size: 20, strokeColor: '#fff', strokeWeight: 0 } as any} />, { driver });
    expect(raws.length).toBe(1);

    rerender(<Comp style={{ size: 20, strokeColor: '#000', strokeWeight: 4 } as any} />);
    expect(raws.length).toBe(1);
    expect(raws[0].setStyleOptions).toHaveBeenCalledWith({ size: 20, strokeColor: '#000', strokeWeight: 4 });
    expect(driver.removeLayer).not.toHaveBeenCalled();
  });

  it('style 删除某个键 → 回退重建，避免 SDK 浅合并残留旧值', () => {
    const { driver, raws } = setup(kind);
    const { rerender } = renderInMapContext(<Comp style={{ size: 20, strokeColor: '#000', strokeWeight: 4 }} />, { driver });

    // SDK 的 setStyleOptions 是浅合并，删除 strokeWeight 后旧描边会继续生效
    rerender(<Comp style={{ size: 20, strokeColor: '#000' }} />);
    expect(raws.length).toBe(2);
    expect(driver.removeLayer).toHaveBeenCalledTimes(1);
    // 新实例的构造选项不应再带 strokeWeight
    expect(raws[1].setStyleOptions).not.toHaveBeenCalled();
  });

  it('实例没有 setStyleOptions → 回退重建', () => {
    const { driver, raws } = setup(kind, false);
    const { rerender } = renderInMapContext(<Comp style={{ size: 10 } as any} />, { driver });

    rerender(<Comp style={{ size: 20 } as any} />);
    expect(raws.length).toBe(2);
    expect(driver.removeLayer).toHaveBeenCalledTimes(1);
  });

  it('style 被移除 → 回退重建恢复默认样式', () => {
    const { driver, raws } = setup(kind);
    const { rerender } = renderInMapContext(<Comp style={{ size: 10 } as any} />, { driver });

    rerender(<Comp />);
    expect(raws.length).toBe(2);
    expect(driver.removeLayer).toHaveBeenCalledTimes(1);
  });

  it('data 从有值变为 undefined → clearData，不重建', () => {
    const { driver, raws } = setup(kind);
    const data = { type: 'FeatureCollection', features: [] };
    const { rerender } = renderInMapContext(<Comp data={data} />, { driver });

    rerender(<Comp />);
    expect(raws.length).toBe(1);
    expect(raws[0].clearData).toHaveBeenCalledTimes(1);
    expect(driver.removeLayer).not.toHaveBeenCalled();
  });
});
