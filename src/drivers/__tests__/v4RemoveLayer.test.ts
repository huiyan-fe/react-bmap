import { describe, it, expect, vi } from 'vitest';
import { createV4Driver } from '../v4Driver';

const driver = createV4Driver({} as any, { unsupportedBehavior: 'ignore' });

function handles(rawLayer: Record<string, unknown>, onRemove?: () => void) {
  const mapRaw = { removeLayer: vi.fn(() => { onRemove?.(); }) };
  const map = { __brand: 'map', raw: mapRaw } as any;
  const layer = { __brand: 'LayerHandle', kind: 'custom', raw: rawLayer } as any;
  return { mapRaw, map, layer };
}

describe('v4Driver.removeLayer 清理异步排队', () => {
  it('CustomHtmlLayer / DOMLayer：移除时清空 _queryList，避免销毁后 replay', () => {
    const { mapRaw, map, layer } = handles({
      isCustomHtmlLayer: true,
      _queryList: [{ method: 'setData', arguments: [] }],
    });
    driver.removeLayer(map, layer);
    expect((layer.raw as any)._queryList).toHaveLength(0);
    expect(mapRaw.removeLayer).toHaveBeenCalledWith(layer.raw);
  });

  it('普通图层：不动 _queryList（可能仍有待执行的初始化调用）', () => {
    const { map, layer } = handles({
      isGeoJSONLayer: true,
      _queryList: [{ method: 'setData', arguments: [] }],
    });
    driver.removeLayer(map, layer);
    expect((layer.raw as any)._queryList).toHaveLength(1);
  });

  it('CustomHtmlLayer：销毁后给 nextTick 定时器留安全落点（dummy div + no-op draw）', () => {
    const originalDraw = vi.fn();
    const overlay: any = { div: { style: {} }, draw: originalDraw, nextTick: true };
    const { map, layer } = handles({
      isCustomHtmlLayer: true,
      _queryList: [],
      getCustomOverlays: () => [overlay],
    }, () => {
      // 模拟 SDK _distory：把覆盖物 div 置空
      overlay.div = null;
    });

    driver.removeLayer(map, layer);
    expect(overlay.div).toBeTruthy();
    // 定时器回调会调 draw；替换后不应再跑到已销毁的实例逻辑
    overlay.draw();
    expect(originalDraw).not.toHaveBeenCalled();
  });

  it('SDK 销毁顺序导致 _removeVisualLayer is not a function：不抛出', () => {
    const map = {
      __brand: 'map',
      raw: { removeLayer: vi.fn(() => { throw new TypeError('this._removeVisualLayer is not a function'); }) },
    } as any;
    const layer = { __brand: 'LayerHandle', kind: 'custom', raw: {} } as any;
    expect(() => driver.removeLayer(map, layer)).not.toThrow();
  });

  it('其它 removeLayer 异常：reportCallFailure 不应把异常继续抛给调用方', () => {
    const map = {
      __brand: 'map',
      raw: { removeLayer: vi.fn(() => { throw new Error('boom'); }) },
    } as any;
    const layer = { __brand: 'LayerHandle', kind: 'custom', raw: {} } as any;
    expect(() => driver.removeLayer(map, layer)).not.toThrow();
  });

  it('CustomHtmlLayer 没有 getCustomOverlays（SDK 变更）时移除不抛', () => {
    const { map, layer } = handles({ isCustomHtmlLayer: true, _queryList: [] });
    expect(() => driver.removeLayer(map, layer)).not.toThrow();
  });
});
