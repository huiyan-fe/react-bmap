/**
 * 可视化图层运行期选项更新：选项变化走 raw.setOptions(diff)，不重建图层。
 */
import { describe, it, expect, vi } from 'vitest';
import { PointLayer } from '../VisualLayers';
import { renderInMapContext } from '../../../__tests__/renderWithMap';
import { makeFakeDriver } from '../../../__tests__/fakeDriver';

function setup(opts: { withSetOptions?: boolean } = {}) {
  const driver = makeFakeDriver({ loaded: true });
  const raws: Array<Record<string, any>> = [];
  driver.createPointLayer = vi.fn(() => {
    const raw: Record<string, any> = { setData: vi.fn(), clearData: vi.fn() };
    if (opts.withSetOptions !== false) raw.setOptions = vi.fn();
    raws.push(raw);
    return { __brand: 'LayerHandle', kind: 'custom', raw };
  });
  return { driver, raws };
}

describe('可视化图层运行期选项', () => {
  it('fillColor 变化 → raw.setOptions，不重建', () => {
    const { driver, raws } = setup();
    const { rerender } = renderInMapContext(<PointLayer fillColor="#1890ff" />, { driver });

    rerender(<PointLayer fillColor="#ff4d4f" />);
    expect(raws.length).toBe(1);
    expect(raws[0].setOptions).toHaveBeenCalledWith({ fillColor: '#ff4d4f' });
    expect(driver.removeLayer).not.toHaveBeenCalled();
  });

  it('多个选项变化 → 合并成一个 diff', () => {
    const { driver, raws } = setup();
    const { rerender } = renderInMapContext(<PointLayer size={10} shape="circle" />, { driver });

    rerender(<PointLayer size={20} shape="square" />);
    expect(raws.length).toBe(1);
    expect(raws[0].setOptions).toHaveBeenCalledWith({ size: 20, shape: 'square' });
  });

  it('内容相同的新数组/对象引用 → 不调 setOptions', () => {
    const { driver, raws } = setup();
    const { rerender } = renderInMapContext(<PointLayer offset={[1, 2]} />, { driver });

    rerender(<PointLayer offset={[1, 2]} />);
    expect(raws[0].setOptions).not.toHaveBeenCalled();
  });

  it('实例没有 setOptions → 回退重建', () => {
    const { driver, raws } = setup({ withSetOptions: false });
    const { rerender } = renderInMapContext(<PointLayer fillColor="#1890ff" />, { driver });

    rerender(<PointLayer fillColor="#ff4d4f" />);
    expect(raws.length).toBe(2);
    expect(driver.removeLayer).toHaveBeenCalledTimes(1);
  });

  it('已设置的选项被移除 → 重建回默认值', () => {
    const { driver, raws } = setup();
    const { rerender } = renderInMapContext(<PointLayer fillColor="#1890ff" />, { driver });

    rerender(<PointLayer />);
    expect(raws.length).toBe(2);
    expect(driver.removeLayer).toHaveBeenCalledTimes(1);
  });

  it('一直未传的可选选项不影响其它选项更新', () => {
    const { driver, raws } = setup();
    const { rerender } = renderInMapContext(<PointLayer fillColor="#1890ff" />, { driver });

    rerender(<PointLayer fillColor="#ff4d4f" />);
    expect(raws.length).toBe(1);
    expect(raws[0].setOptions).toHaveBeenCalledWith({ fillColor: '#ff4d4f' });
  });

  it('data 与 dataKey 不变时，setDataParams 的变化和移除仍会重新下发数据', () => {
    const { driver, raws } = setup();
    const data = { type: 'FeatureCollection', features: [] };
    const { rerender } = renderInMapContext(
      <PointLayer data={data} dataKey={1} setDataParams={{ key: 'first' }} />, { driver },
    );

    expect(raws[0].setData).toHaveBeenCalledTimes(1);
    rerender(<PointLayer data={data} dataKey={1} setDataParams={{ key: 'first' }} />);
    expect(raws[0].setData).toHaveBeenCalledTimes(1);
    rerender(<PointLayer data={data} dataKey={1} setDataParams={{ key: 'second' }} />);
    expect(raws[0].setData).toHaveBeenCalledTimes(2);
    expect(raws[0].setData).toHaveBeenLastCalledWith(data, { key: 'second' });
    rerender(<PointLayer data={data} dataKey={1} />);
    expect(raws[0].setData).toHaveBeenCalledTimes(3);
    expect(raws[0].setData).toHaveBeenLastCalledWith(data, undefined);
    expect(raws).toHaveLength(1);
    expect(driver.removeLayer).not.toHaveBeenCalled();
  });

  it('data 从有值变为 undefined → clearData，不重建', () => {
    const { driver, raws } = setup();
    const data = { type: 'FeatureCollection', features: [] };
    const { rerender } = renderInMapContext(<PointLayer data={data} />, { driver });

    rerender(<PointLayer />);
    expect(raws.length).toBe(1);
    expect(raws[0].clearData).toHaveBeenCalledTimes(1);
    expect(driver.removeLayer).not.toHaveBeenCalled();
  });
});
