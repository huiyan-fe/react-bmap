import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from '@testing-library/react';
import { Map } from '../Map';
import { renderInBMapContext } from '../../../__tests__/renderWithMap';
import { makeFakeDriver } from '../../../__tests__/fakeDriver';

// rAF/timer 用假时钟：受控循环抑制靠 requestAnimationFrame 复位 internalUpdateRef，
// markReady 的 500ms fallback 也要能推进。
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
});

describe('Map 编排', () => {
  it('createMap 后不立即暴露 children，tilesloaded 触发 markReady 才挂载子树并回调 onReady', () => {
    const driver = makeFakeDriver({ loaded: true });
    const onReady = vi.fn();
    renderInBMapContext(
      <Map defaultCenter={{ lng: 116, lat: 39 }} defaultZoom={12} onReady={onReady}>
        <div data-testid="child">child</div>
      </Map>,
      { driver },
    );
    expect(driver.createMap).toHaveBeenCalledTimes(1);
    expect(driver.centerAndZoom).toHaveBeenCalledTimes(1);
    // markReady 前子树未挂载
    expect(document.querySelector('[data-testid="child"]')).toBeNull();
    expect(onReady).not.toHaveBeenCalled();
    // 触发 GL 首帧就绪
    act(() => { driver.__emit('tilesloaded'); });
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-testid="child"]')).not.toBeNull();
  });

  it('首个和后续 tilesloaded 都转发一次，替换、移除回调和卸载不留下监听', () => {
    const driver = makeFakeDriver({ loaded: true });
    const onReady = vi.fn();
    const first = vi.fn();
    const next = vi.fn();
    const { rerender, unmount } = renderInBMapContext(
      <Map onReady={onReady} onTilesLoaded={first} />, { driver },
    );
    const event = { type: 'tilesloaded', target: {} };
    act(() => { driver.__emit('tilesloaded', event); });
    expect(first).toHaveBeenCalledTimes(1);
    expect(first.mock.calls[0][0]).toBe(event);
    rerender(<Map onReady={onReady} onTilesLoaded={next} />);
    act(() => { driver.__emit('tilesloaded', event); });
    expect(next).toHaveBeenCalledTimes(1);
    expect(first).toHaveBeenCalledTimes(1);
    expect(onReady).toHaveBeenCalledTimes(1);
    rerender(<Map onReady={onReady} />);
    act(() => { driver.__emit('tilesloaded', event); });
    expect(next).toHaveBeenCalledTimes(1);
    unmount();
    expect(driver.__listeners.tilesloaded).toHaveLength(0);
  });

  it('centerAndZoom 同步触发 tilesloaded 时，初始配置完成后再通知用户', () => {
    const driver = makeFakeDriver({ loaded: true });
    const event = { type: 'tilesloaded', target: {} };
    driver.centerAndZoom = vi.fn(() => driver.__emit('tilesloaded', event));
    const onReady = vi.fn();
    const onTilesLoaded = vi.fn();
    renderInBMapContext(
      <Map defaultCenter={{ lng: 116, lat: 39 }} defaultTilt={20}
        onReady={onReady} onTilesLoaded={onTilesLoaded} />, { driver },
    );
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(onTilesLoaded).toHaveBeenCalledTimes(1);
    expect(onTilesLoaded).toHaveBeenCalledWith(event);
    expect(driver.setTilt.mock.invocationCallOrder[0]).toBeLessThan(onReady.mock.invocationCallOrder[0]);
    expect(onReady.mock.invocationCallOrder[0]).toBeLessThan(onTilesLoaded.mock.invocationCallOrder[0]);
  });

  it('500ms 兜底只通知 onReady，之后的真实瓦片事件仍正常转发', () => {
    const driver = makeFakeDriver({ loaded: true });
    const onReady = vi.fn();
    const onTilesLoaded = vi.fn();
    renderInBMapContext(
      <Map defaultCenter={{ lng: 116, lat: 39 }} onReady={onReady} onTilesLoaded={onTilesLoaded}>
        <div data-testid="child">child</div>
      </Map>,
      { driver },
    );
    expect(onReady).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(500); });
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(onTilesLoaded).not.toHaveBeenCalled();
    expect(document.querySelector('[data-testid="child"]')).not.toBeNull();
    act(() => { driver.__emit('tilesloaded', { type: 'tilesloaded' }); });
    expect(onTilesLoaded).toHaveBeenCalledTimes(1);
    expect(onReady).toHaveBeenCalledTimes(1);
  });

  it('受控 center：内部 setCenter 触发的 moveend 不回调 onCenterChange（循环抑制）', () => {
    // getCenter 返回与受控 center 不同的值，迫使 setCenter 执行
    const driver = makeFakeDriver({ loaded: true });
    driver.getCenter = vi.fn(() => ({ lng: 0, lat: 0 }));
    const onCenterChange = vi.fn();
    renderInBMapContext(
      <Map center={{ lng: 116, lat: 39 }} zoom={12} onCenterChange={onCenterChange}>
        <div>c</div>
      </Map>,
      { driver },
    );
    act(() => { driver.__emit('tilesloaded'); });
    // 受控 effect 应调用 setCenter，并把 internalUpdateRef 置 true
    expect(driver.setCenter).toHaveBeenCalled();
    // 此时 moveend 到达（模拟 SDK 因 setCenter 触发）：internalUpdateRef=true → 不回调
    act(() => { driver.__emit('moveend'); });
    expect(onCenterChange).not.toHaveBeenCalled();
    // rAF 复位 internalUpdateRef 后，用户手动拖动产生的 moveend 才回调
    act(() => { vi.advanceTimersByTime(16); });
    act(() => { driver.__emit('moveend'); });
    expect(onCenterChange).toHaveBeenCalledTimes(1);
  });

  it('交互开关：enableScrollWheelZoom=true 调 enable，切 false 调 disable', () => {
    const driver = makeFakeDriver({ loaded: true });
    const { rerender } = renderInBMapContext(
      <Map defaultCenter={{ lng: 116, lat: 39 }} enableScrollWheelZoom>
        <div>c</div>
      </Map>,
      { driver },
    );
    act(() => { driver.__emit('tilesloaded'); });
    expect(driver.enableScrollWheelZoom).toHaveBeenCalled();
    expect(driver.disableScrollWheelZoom).not.toHaveBeenCalled();
    rerender(
      <Map defaultCenter={{ lng: 116, lat: 39 }} enableScrollWheelZoom={false}>
        <div>c</div>
      </Map>,
    );
    expect(driver.disableScrollWheelZoom).toHaveBeenCalled();
  });

  it('交互开关：enableIconInfoWindow=true 调 enable，切 false 调 disable', () => {
    const driver = makeFakeDriver({ loaded: true });
    const { rerender } = renderInBMapContext(
      <Map defaultCenter={{ lng: 116, lat: 39 }} enableIconInfoWindow>
        <div>c</div>
      </Map>,
      { driver },
    );
    act(() => { driver.__emit('tilesloaded'); });
    expect(driver.enableIconInfoWindow).toHaveBeenCalled();
    expect(driver.disableIconInfoWindow).not.toHaveBeenCalled();
    rerender(
      <Map defaultCenter={{ lng: 116, lat: 39 }} enableIconInfoWindow={false}>
        <div>c</div>
      </Map>,
    );
    expect(driver.disableIconInfoWindow).toHaveBeenCalled();
  });

  it('enablePreferredLanguage：传字符串调 enable，传 false 调 disable', () => {
    const driver = makeFakeDriver({ loaded: true });
    const { rerender } = renderInBMapContext(
      <Map defaultCenter={{ lng: 116, lat: 39 }} enablePreferredLanguage="en">
        <div>c</div>
      </Map>,
      { driver },
    );
    act(() => { driver.__emit('tilesloaded'); });
    expect(driver.enablePreferredLanguage).toHaveBeenCalledWith(expect.anything(), 'en');
    expect(driver.disablePreferredLanguage).not.toHaveBeenCalled();
    rerender(
      <Map defaultCenter={{ lng: 116, lat: 39 }} enablePreferredLanguage={false}>
        <div>c</div>
      </Map>,
    );
    expect(driver.disablePreferredLanguage).toHaveBeenCalled();
  });

  it('customArea：首帧同步应用（tilesloaded 之前），先 setMapStyle 兜底再 setCustomArea', () => {
    const driver = makeFakeDriver({ loaded: true });
    const area = [
      { lng: 116.31, lat: 40.06 },
      { lng: 116.32, lat: 40.05 },
      { lng: 116.30, lat: 40.04 },
    ];
    const style = { styleJson: [{ featureType: 'building', elementType: 'geometry.topfill', stylers: { color: '#6dd5edcc' } }] };
    renderInBMapContext(
      <Map defaultCenter={{ lng: 116, lat: 39 }} customArea={{ area, style }}>
        <div>c</div>
      </Map>,
      { driver },
    );
    // ★ 不 emit tilesloaded：首帧（创建时）就应已同步下发，避免闪烁
    expect(driver.setMapStyle).toHaveBeenCalledWith(expect.anything(), { styleJson: [] });
    expect(driver.setCustomArea).toHaveBeenCalledWith(expect.anything(), { area, style });
  });

  it('customArea：构造期已应用，tilesloaded 后不重复下发（避免再次重建样式闪烁）', () => {
    const driver = makeFakeDriver({ loaded: true });
    const area = [
      { lng: 116.31, lat: 40.06 },
      { lng: 116.32, lat: 40.05 },
      { lng: 116.30, lat: 40.04 },
    ];
    const style = { styleJson: [{ featureType: 'building', elementType: 'geometry.topfill', stylers: { color: '#6dd5edcc' } }] };
    renderInBMapContext(
      <Map defaultCenter={{ lng: 116, lat: 39 }} customArea={{ area, style }}>
        <div>c</div>
      </Map>,
      { driver },
    );
    act(() => { driver.__emit('tilesloaded'); });
    expect(driver.setCustomArea).toHaveBeenCalledTimes(1);
    expect(driver.setMapStyle).toHaveBeenCalledTimes(1);
  });

  it('customArea：切到 false 时对上次区域重发空样式并恢复 mapStyle', () => {
    const driver = makeFakeDriver({ loaded: true });
    const area = [
      { lng: 116.31, lat: 40.06 },
      { lng: 116.32, lat: 40.05 },
      { lng: 116.30, lat: 40.04 },
    ];
    const style = { styleJson: [{ featureType: 'building', elementType: 'geometry.topfill', stylers: { color: '#6dd5edcc' } }] };
    const mapStyle = { styleJson: [{ featureType: 'road', elementType: 'geometry', stylers: { color: '#ff0000' } }] };
    const { rerender } = renderInBMapContext(
      <Map defaultCenter={{ lng: 116, lat: 39 }} mapStyle={mapStyle} customArea={{ area, style }}>
        <div>c</div>
      </Map>,
      { driver },
    );
    act(() => { driver.__emit('tilesloaded'); });
    (driver.setCustomArea as ReturnType<typeof vi.fn>).mockClear();
    (driver.setMapStyle as ReturnType<typeof vi.fn>).mockClear();
    rerender(
      <Map defaultCenter={{ lng: 116, lat: 39 }} mapStyle={mapStyle} customArea={false}>
        <div>c</div>
      </Map>,
    );
    // 无官方清除 API：区域置空，等效于移除区域个性化
    expect(driver.setCustomArea).toHaveBeenCalledWith(expect.anything(), { area: [], style: mapStyle });
    // 关键：customArea 开启时覆盖过 mapStyle，关闭后要恢复用户全局样式
    expect(driver.setMapStyle).toHaveBeenCalledWith(expect.anything(), mapStyle);
  });

  it('customArea：mapStyleV2 优先恢复；移除 prop 与 false 语义一致', () => {
    const driver = makeFakeDriver({ loaded: true });
    const area = [
      { lng: 116.31, lat: 40.06 },
      { lng: 116.32, lat: 40.05 },
      { lng: 116.30, lat: 40.04 },
    ];
    const style = { styleJson: [{ featureType: 'building', elementType: 'geometry.topfill', stylers: { color: '#6dd5edcc' } }] };
    const mapStyle = { styleJson: [{ featureType: 'road', elementType: 'geometry', stylers: { color: '#ff0000' } }] };
    const mapStyleV2 = { styleJson: [{ featureType: 'road', elementType: 'geometry', stylers: { color: '#00ff00' } }] };
    const { rerender } = renderInBMapContext(
      <Map defaultCenter={{ lng: 116, lat: 39 }} mapStyle={mapStyle} mapStyleV2={mapStyleV2} customArea={{ area, style }}>
        <div>c</div>
      </Map>,
      { driver },
    );
    act(() => { driver.__emit('tilesloaded'); });
    (driver.setCustomArea as ReturnType<typeof vi.fn>).mockClear();
    (driver.setMapStyle as ReturnType<typeof vi.fn>).mockClear();
    (driver.setMapStyleV2 as ReturnType<typeof vi.fn>).mockClear();

    // customArea 从对象直接移除（undefined）也应清除，而不是把区域样式留在图上
    rerender(
      <Map defaultCenter={{ lng: 116, lat: 39 }} mapStyle={mapStyle} mapStyleV2={mapStyleV2}>
        <div>c</div>
      </Map>,
    );
    expect(driver.setCustomArea).toHaveBeenCalledWith(expect.anything(), { area: [], style: mapStyleV2 });
    expect(driver.setMapStyleV2).toHaveBeenCalledWith(expect.anything(), mapStyleV2);
    expect(driver.setMapStyle).not.toHaveBeenCalled();
  });

  it('customArea：没有 mapStyle/mapStyleV2 时关闭回空样式', () => {
    const driver = makeFakeDriver({ loaded: true });
    const area = [
      { lng: 116.31, lat: 40.06 },
      { lng: 116.32, lat: 40.05 },
      { lng: 116.30, lat: 40.04 },
    ];
    const style = { styleJson: [{ featureType: 'building', elementType: 'geometry.topfill', stylers: { color: '#6dd5edcc' } }] };
    const { rerender } = renderInBMapContext(
      <Map defaultCenter={{ lng: 116, lat: 39 }} customArea={{ area, style }}>
        <div>c</div>
      </Map>,
      { driver },
    );
    act(() => { driver.__emit('tilesloaded'); });
    (driver.setCustomArea as ReturnType<typeof vi.fn>).mockClear();
    rerender(
      <Map defaultCenter={{ lng: 116, lat: 39 }} customArea={false}>
        <div>c</div>
      </Map>,
    );
    expect(driver.setCustomArea).toHaveBeenCalledWith(expect.anything(), { area: [], style: { styleJson: [] } });
    expect(driver.setMapStyle).toHaveBeenLastCalledWith(expect.anything(), { styleJson: [] });
  });

  it('mapType：首帧同步应用（tilesloaded 之前），避免先普通图再切类型的闪烁', () => {
    const driver = makeFakeDriver({ loaded: true });
    renderInBMapContext(
      <Map defaultCenter={{ lng: 116, lat: 39 }} mapType="B_SATELLITE_MAP">
        <div>c</div>
      </Map>,
      { driver },
    );
    // ★ 不 emit tilesloaded：创建时就应已下发地图类型
    expect(driver.setMapType).toHaveBeenCalledWith(expect.anything(), 'B_SATELLITE_MAP');
  });

  it('卸载时完整清理：destroyMap 被调用，事件退订', () => {
    const driver = makeFakeDriver({ loaded: true });
    const { unmount } = renderInBMapContext(
      <Map defaultCenter={{ lng: 116, lat: 39 }}>
        <div>c</div>
      </Map>,
      { driver },
    );
    act(() => { driver.__emit('tilesloaded'); });
    const listenersBefore = Object.values(driver.__listeners).reduce((n, arr) => n + arr.length, 0);
    expect(listenersBefore).toBeGreaterThan(0);
    act(() => { unmount(); });
    expect(driver.destroyMap).toHaveBeenCalledTimes(1);
    const listenersAfter = Object.values(driver.__listeners).reduce((n, arr) => n + arr.length, 0);
    expect(listenersAfter).toBe(0);
  });

  it('displayOptions：首帧随构造选项下发（避免先渲染出 POI 再隐藏）', () => {
    const driver = makeFakeDriver({ loaded: true });
    renderInBMapContext(
      <Map defaultCenter={{ lng: 116, lat: 39 }} displayOptions={{ poi: false }}>
        <div>c</div>
      </Map>,
      { driver },
    );
    // createMap 的 options 里应带归一化后的 displayOptions（poi:false → poiText/poiIcon=false）
    const createOpts = (driver.createMap as ReturnType<typeof vi.fn>).mock.calls[0][1] as Record<string, any>;
    expect(createOpts.displayOptions).toEqual({ poi: false, poiText: false, poiIcon: false });
    // 构造期已经下发，运行时不再重复调用
    expect(driver.setDisplayOptions).not.toHaveBeenCalled();
  });

  it('displayOptions：受控更新调 setDisplayOptions', () => {
    const driver = makeFakeDriver({ loaded: true });
    const { rerender } = renderInBMapContext(
      <Map defaultCenter={{ lng: 116, lat: 39 }} displayOptions={{ poi: false }}>
        <div>c</div>
      </Map>,
      { driver },
    );
    act(() => { driver.__emit('tilesloaded'); });
    expect(driver.setDisplayOptions).not.toHaveBeenCalled();
    rerender(
      <Map defaultCenter={{ lng: 116, lat: 39 }} displayOptions={{ poi: true, building: false }}>
        <div>c</div>
      </Map>,
    );
    expect(driver.setDisplayOptions).toHaveBeenCalledWith(expect.anything(), { poi: true, building: false });
  });

  it('mapStyle：内容相同的内联对象不重复 setMapStyle，内容变化才下发', () => {
    const driver = makeFakeDriver({ loaded: true });
    const styleJson = [{ featureType: 'land', elementType: 'geometry', stylers: { color: '#eef5ff' } }];
    const renderMap = (style: unknown) => (
      <Map defaultCenter={{ lng: 116, lat: 39 }} mapStyle={style}>
        <div>c</div>
      </Map>
    );
    const { rerender } = renderInBMapContext(renderMap({ styleJson }), { driver });
    act(() => { driver.__emit('tilesloaded'); });
    (driver.setMapStyle as ReturnType<typeof vi.fn>).mockClear();

    // 内联对象每次都是新引用，但内容一致 → 不应重复下发
    rerender(renderMap({ styleJson }));
    rerender(renderMap({ styleJson }));
    expect(driver.setMapStyle).not.toHaveBeenCalled();

    // 内容真的变了 → 下发一次
    rerender(renderMap({ styleJson: [...styleJson, { featureType: 'water', stylers: { color: '#cfe8ff' } }] }));
    expect(driver.setMapStyle).toHaveBeenCalledTimes(1);
  });

  it('mapStyleV2：内容相同的内联对象不重复下发', () => {
    const driver = makeFakeDriver({ loaded: true });
    const renderMap = (style: unknown) => (
      <Map defaultCenter={{ lng: 116, lat: 39 }} mapStyleV2={style}>
        <div>c</div>
      </Map>
    );
    const { rerender } = renderInBMapContext(renderMap({ styleId: 'abc' }), { driver });
    act(() => { driver.__emit('tilesloaded'); });
    (driver.setMapStyleV2 as ReturnType<typeof vi.fn>).mockClear();

    rerender(renderMap({ styleId: 'abc' }));
    expect(driver.setMapStyleV2).not.toHaveBeenCalled();
    rerender(renderMap({ styleId: 'def' }));
    expect(driver.setMapStyleV2).toHaveBeenCalledTimes(1);
  });

  it('displayOptions：内容相同的内联对象不重复 setDisplayOptions', () => {
    const driver = makeFakeDriver({ loaded: true });
    const renderMap = () => (
      <Map defaultCenter={{ lng: 116, lat: 39 }} displayOptions={{ poi: false, building: false }}>
        <div>c</div>
      </Map>
    );
    const { rerender } = renderInBMapContext(renderMap(), { driver });
    act(() => { driver.__emit('tilesloaded'); });
    (driver.setDisplayOptions as ReturnType<typeof vi.fn>).mockClear();

    rerender(renderMap());
    rerender(renderMap());
    expect(driver.setDisplayOptions).not.toHaveBeenCalled();

    rerender(
      <Map defaultCenter={{ lng: 116, lat: 39 }} displayOptions={{ poi: true, building: false }}>
        <div>c</div>
      </Map>,
    );
    expect(driver.setDisplayOptions).toHaveBeenCalledTimes(1);
  });

  it('bounds：受控更新调 restrictBounds', () => {
    const driver = makeFakeDriver({ loaded: true });
    const b1 = { sw: { lng: 116, lat: 39 }, ne: { lng: 117, lat: 40 } };
    const b2 = { sw: { lng: 100, lat: 30 }, ne: { lng: 110, lat: 35 } };
    const { rerender } = renderInBMapContext(
      <Map defaultCenter={{ lng: 116, lat: 39 }} bounds={b1}>
        <div>c</div>
      </Map>,
      { driver },
    );
    act(() => { driver.__emit('tilesloaded'); });
    expect(driver.restrictBounds).toHaveBeenCalledWith(expect.anything(), b1);
    rerender(
      <Map defaultCenter={{ lng: 116, lat: 39 }} bounds={b2}>
        <div>c</div>
      </Map>,
    );
    expect(driver.restrictBounds).toHaveBeenCalledWith(expect.anything(), b2);
  });

  it('status=error 渲染 errorFallback', () => {
    const driver = makeFakeDriver({ loaded: true });
    renderInBMapContext(
      <Map errorFallback={<span>map-error</span>}>
        <div data-testid="child">c</div>
      </Map>,
      { driver, status: 'error' },
    );
    expect(document.body.textContent).toContain('map-error');
    expect(driver.createMap).not.toHaveBeenCalled();
  });
});
