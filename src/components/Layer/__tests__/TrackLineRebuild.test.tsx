/**
 * TrackLine 延后一拍挂载：StrictMode 下只有最终实例会 addLayer，
 * 避免异步创建的车辆 GroundOverlay 变成孤儿（表现为改属性后多一个车）。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { TrackLine } from '../TrackLine';
import { renderInMapContext } from '../../../__tests__/renderWithMap';
import { makeFakeDriver } from '../../../__tests__/fakeDriver';

const DATA = {
  type: 'FeatureCollection',
  features: [{
    type: 'Feature',
    geometry: { type: 'LineString', coordinates: [[116.4, 39.9], [116.5, 39.9]] },
    properties: { time: [0, 1] },
  }],
};

function setup() {
  const driver = makeFakeDriver({ loaded: true });
  const raws: Array<Record<string, any>> = [];
  const movePoint = { remove: vi.fn() };
  driver.createTrackLine = vi.fn(() => {
    const raw = { setData: vi.fn(), clearData: vi.fn(), stop: vi.fn(), getMovePoint: vi.fn(() => movePoint) };
    raws.push(raw);
    return { __brand: 'LayerHandle', kind: 'custom', raw };
  });
  return { driver, raws, movePoint };
}

describe('TrackLine 挂载与清理', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('延后一拍才 addLayer；卸载时停播并移除车辆', () => {
    const { driver, raws, movePoint } = setup();
    const { unmount } = renderInMapContext(<TrackLine data={DATA} />, { driver });

    expect(driver.addLayer).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(driver.addLayer).toHaveBeenCalledTimes(1);

    unmount();
    expect(raws[0].stop).toHaveBeenCalled();
    expect(movePoint.remove).toHaveBeenCalled();
    expect(driver.removeLayer).toHaveBeenCalledTimes(1);
  });

  it('StrictMode 双挂载：只 addLayer 一次', () => {
    const { driver, raws } = setup();
    renderInMapContext(
      <React.StrictMode><TrackLine data={DATA} /></React.StrictMode>,
      { driver },
    );

    vi.runAllTimers();
    expect(raws.length).toBeGreaterThanOrEqual(2);
    expect(driver.addLayer).toHaveBeenCalledTimes(1);
  });


  it('getMovePoint 返回 null（SDK 变更/未创建）时卸载不抛', () => {
    const driver = makeFakeDriver({ loaded: true });
    driver.createTrackLine = vi.fn(() => ({
      __brand: 'LayerHandle',
      kind: 'custom',
      raw: { setData: vi.fn(), stop: vi.fn(), getMovePoint: vi.fn(() => null) },
    }));
    const { unmount } = renderInMapContext(<TrackLine data={DATA} />, { driver });
    vi.runAllTimers();
    expect(() => unmount()).not.toThrow();
    expect(driver.removeLayer).toHaveBeenCalledTimes(1);
  });

  it('挂载前就卸载：不会 addLayer', () => {
    const { driver } = setup();
    const { unmount } = renderInMapContext(<TrackLine data={DATA} />, { driver });
    unmount();
    vi.runAllTimers();
    expect(driver.addLayer).not.toHaveBeenCalled();
    expect(driver.removeLayer).not.toHaveBeenCalled();
  });

  it('data 从有值变为 undefined → clearData，不重建', () => {
    const { driver, raws } = setup();
    const { rerender } = renderInMapContext(<TrackLine data={DATA} />, { driver });
    vi.runAllTimers();

    rerender(<TrackLine />);
    expect(raws.length).toBe(1);
    expect(raws[0].clearData).toHaveBeenCalledTimes(1);
    expect(driver.removeLayer).not.toHaveBeenCalled();
  });
});
