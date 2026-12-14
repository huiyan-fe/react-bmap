/**
 * 可视化图层要素编辑（Point / Polyline / Polygon）的不变式测试。
 *
 * 三条容易回归的点：
 * 1. editingId 切换时，旧要素必须清掉高亮并 disableEditing，新要素才 enable；
 * 2. 图层重建（构造项变化）后要按最新 editingId 恢复编辑态（SDK 编辑句柄随图层销毁）；
 * 3. editstart / editend 事件要能透出到 onEditStart / onEditEnd。
 */
import { describe, it, expect, vi } from 'vitest';
import { createRef } from 'react';
import { PointLayer, TextLayer } from '../VisualLayers';
import { createVisualLayer } from '../visualLayer';
import type { VisualLayerRef } from '../visualLayer';
import { renderInMapContext } from '../../../__tests__/renderWithMap';
import { makeFakeDriver } from '../../../__tests__/fakeDriver';

const DATA = {
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', id: 'p1', properties: {}, geometry: { type: 'Point', coordinates: [116.4, 39.9] } },
    { type: 'Feature', id: 'p2', properties: {}, geometry: { type: 'Point', coordinates: [116.5, 39.9] } },
  ],
};

function setup() {
  const driver = makeFakeDriver({ loaded: true });
  const raws: Array<Record<string, any>> = [];
  driver.createPointLayer = vi.fn(() => {
    const raw = {
      setFeatureStyle: vi.fn(),
      enableEditing: vi.fn(),
      disableEditing: vi.fn(),
      getData: vi.fn(() => ({ tag: 'data' })),
      setOptions: vi.fn(),
    };
    raws.push(raw);
    return { __brand: 'LayerHandle', kind: 'custom', raw };
  });
  return { driver, raws };
}

describe('可视化图层编辑', () => {
  it('editingId 变化时切换编辑要素，并清掉旧要素高亮', () => {
    const { driver, raws } = setup();
    const style = { fillColor: '#ff7a00' };
    const { rerender } = renderInMapContext(
      <PointLayer data={DATA} editingId="p1" editingStyle={style} editingOptions={{ handleStyle: { size: 12 } }} />,
      { driver },
    );

    const raw = raws[0];
    expect(raw.setFeatureStyle).toHaveBeenCalledWith('p1', style);
    expect(raw.enableEditing).toHaveBeenCalledWith('p1', { handleStyle: { size: 12 } });

    rerender(<PointLayer data={DATA} editingId="p2" editingStyle={style} />);
    expect(raw.setFeatureStyle).toHaveBeenCalledWith('p1', null);
    expect(raw.disableEditing).toHaveBeenCalledTimes(1);
    expect(raw.enableEditing).toHaveBeenLastCalledWith('p2', undefined);

    // editingId 置空 → 退出编辑
    rerender(<PointLayer data={DATA} editingId={null} editingStyle={style} />);
    expect(raw.disableEditing).toHaveBeenCalledTimes(2);
  });

  it('图层重建后按最新 editingId 恢复编辑态', () => {
    const { driver, raws } = setup();
    // updateKeys: [] → 所有 option 变化都重建（模拟不支持 setOptions 的旧行为）
    const LegacyPointLayer = createVisualLayer<{ data?: object; editingId?: string | number; fillColor?: string }>({
      displayName: 'LegacyPointLayer',
      factory: (d, opts) => d.createPointLayer(opts),
      optionKeys: ['fillColor'],
      updateKeys: [],
      editing: true,
    });
    const { rerender } = renderInMapContext(<LegacyPointLayer data={DATA} editingId="p1" />, { driver });
    expect(raws[0].enableEditing).toHaveBeenCalledWith('p1', undefined);

    // 改构造项 → 重建图层
    rerender(<LegacyPointLayer data={DATA} editingId="p1" fillColor="#123456" />);
    expect(raws.length).toBe(2);
    expect(raws[1].enableEditing).toHaveBeenCalledWith('p1', undefined);
  });

  it('editstart / editend 透出到 onEditStart / onEditEnd', () => {
    const { driver } = setup();
    const onEditStart = vi.fn();
    const onEditEnd = vi.fn();
    renderInMapContext(
      <PointLayer data={DATA} editingId="p1" onEditStart={onEditStart} onEditEnd={onEditEnd} />,
      { driver },
    );

    const e = { type: 'editend', value: { id: 'p1' } };
    driver.__emit('editstart', e);
    driver.__emit('editend', e);
    expect(onEditStart).toHaveBeenCalledWith(e);
    expect(onEditEnd).toHaveBeenCalledWith(e);
  });

  it('ref 句柄可命令式开关编辑、取当前编辑 id 与数据', () => {
    const { driver, raws } = setup();
    const ref = createRef<VisualLayerRef>();
    renderInMapContext(<PointLayer ref={ref} data={DATA} />, { driver });

    const raw = raws[0];
    ref.current?.enableEditing('p1', { handleStyle: { size: 10 } });
    expect(raw.enableEditing).toHaveBeenCalledWith('p1', { handleStyle: { size: 10 } });
    expect(ref.current?.getEditingId()).toBe('p1');

    ref.current?.setFeatureStyle('p1', { size: 20 });
    expect(raw.setFeatureStyle).toHaveBeenCalledWith('p1', { size: 20 });

    ref.current?.disableEditing();
    expect(raw.disableEditing).toHaveBeenCalledTimes(1);
    expect(ref.current?.getEditingId()).toBeNull();
    expect(ref.current?.getData()).toEqual({ tag: 'data' });
  });

  it('卸载时退出编辑并移除图层', () => {
    const { driver, raws } = setup();
    const { unmount } = renderInMapContext(<PointLayer data={DATA} editingId="p1" />, { driver });

    unmount();
    expect(raws[0].disableEditing).toHaveBeenCalledTimes(1);
    expect(driver.removeLayer).toHaveBeenCalled();
  });

  it('vertex 系列事件透出到对应 props', () => {
    const { driver } = setup();
    const handlers = {
      onVertexDragStart: vi.fn(),
      onVertexDragging: vi.fn(),
      onVertexDragEnd: vi.fn(),
      onVertexDel: vi.fn(),
    };
    renderInMapContext(<PointLayer data={DATA} {...handlers} />, { driver });

    const e = { type: 'vertexdel', value: { id: 'p1' } };
    driver.__emit('vertexdragstart', e);
    driver.__emit('vertexdragging', e);
    driver.__emit('vertexdragend', e);
    driver.__emit('vertexdel', e);
    expect(handlers.onVertexDragStart).toHaveBeenCalledWith(e);
    expect(handlers.onVertexDragging).toHaveBeenCalledWith(e);
    expect(handlers.onVertexDragEnd).toHaveBeenCalledWith(e);
    expect(handlers.onVertexDel).toHaveBeenCalledWith(e);
  });

  it('editingId 支持 { id } 形态（拾取事件 e.value 可直接传入）', () => {
    const { driver, raws } = setup();
    renderInMapContext(<PointLayer data={DATA} editingId={{ id: 'p1' }} />, { driver });
    expect(raws[0].enableEditing).toHaveBeenCalledWith('p1', undefined);
  });

  it('TextLayer 先 setData 再 addLayer（避免文字图集重建）', () => {
    const driver = makeFakeDriver({ loaded: true });
    const order: string[] = [];
    driver.createTextLayer = vi.fn(() => {
      const raw = { setData: vi.fn(() => { order.push('setData'); }) };
      return { __brand: 'LayerHandle', kind: 'custom', raw };
    });
    driver.addLayer = vi.fn(() => { order.push('addLayer'); });
    renderInMapContext(<TextLayer data={DATA} />, { driver });
    expect(order).toEqual(['setData', 'addLayer']);
  });
});
