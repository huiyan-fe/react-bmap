/**
 * 全量组件生命周期契约（L2 防退化护栏）：
 * 对主入口导出的每个 React 组件，在 StrictMode 下用 fake driver 走一遍
 * 挂载 → 改 props → 卸载，断言：
 *   1. 全程不抛异常；
 *   2. 加到地图上的 overlay / layer / control 全部被移除（不泄漏、不留孤儿）；
 *   3. 订阅的事件监听全部退订。
 * 新增导出组件会自动纳入；确实不适用的组件放进 SKIP 并写明原因。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { StrictMode, act } from 'react';
import * as api from '../index';
import { renderInMapContext } from './renderWithMap';
import { makeFakeDriver } from './fakeDriver';
import type { FakeDriver } from './fakeDriver';

// 不挂在 MapContext 下工作、或不是组件的导出
const SKIP: Record<string, string> = {
  Map: '自身创建地图，由 Map.test.tsx 覆盖',
  BMapProvider: '加载 SDK 的根组件，由 BMapProvider*.test.tsx 覆盖',
  BMapErrorBoundary: '错误边界，不与地图交互',
  UnsupportedCapabilityError: '错误类',
  GeoJSONSource: '数据工具类',
};

// 不经 addOverlay/addLayer/addControl 上图的组件（只断言不抛、不泄漏监听）。
// 其余组件必须真的走到 add，防止本契约在通用 props 失效后变成空跑；
// 名单里的组件若开始走 add，也会报错提醒移出名单。
const NO_MOUNT: Record<string, string> = {
  Symbol: '值对象，不上图', Icon: '值对象，不上图', IconSequence: '值对象，不上图',
  InfoWindow: '走 openInfoWindow', SimpleInfoWindow: '走 openInfoWindow',
  PlaceDetail: '依赖检索服务回调', PlaceDetailPanel: 'DOM 面板',
  ContextMenu: '走 addContextMenu', MenuItem: '需在 ContextMenu 内',
  Panorama: '自建全景容器', PanoramaLabel: '需在 Panorama 内',
  ThreeLayer: '需注入 three 运行时', ThreejsLayer: '需注入 three 运行时', DeckglLayer: '需注入 deck.gl 运行时',
};

const P0 = { lng: 116.40, lat: 39.90 };
const P1 = { lng: 116.42, lat: 39.92 };
const P2 = { lng: 116.44, lat: 39.90 };
const FC = {
  type: 'FeatureCollection',
  features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: [116.4, 39.9] }, properties: { id: 1 } }],
};

/** 覆盖常见必填项的通用 props；组件只读自己认识的字段。 */
function baseProps(variant: 0 | 1): Record<string, unknown> {
  const p = variant === 0 ? P0 : P1;
  return {
    position: p, point: p, center: p, start: P0, end: P2,
    path: [P0, P1, P2], points: [P0, P1, P2],
    bounds: { sw: P0, ne: P1 },
    data: FC, dataKey: variant,
    radius: 100 + variant, text: `t${variant}`, content: `c${variant}`, title: `title${variant}`,
    url: 'https://example.com/a.png', imageURL: 'https://example.com/a.png',
    size: { width: 10, height: 10 },
    zIndex: variant + 1,
    open: true,
    // RawOverlay / RawControl：deps 变化会销毁重建，顺带验证重建路径
    create: () => ({ variant }), deps: [variant],
  };
}

/** 任意成员都是构造器的 SDK 替身；实例上任意方法都是 vi.fn()。 */
function makeUniversalSDK() {
  const makeInstance = (args: unknown[]) => {
    const own: Record<string | symbol, unknown> = { __args: args };
    return new Proxy(own, {
      get(t, k) {
        if (k in t) return t[k];
        if (k === 'then' || typeof k === 'symbol') return undefined;
        const fn = vi.fn();
        t[k] = fn;
        return fn;
      },
    });
  };
  const cache: Record<string, unknown> = {
    Point: vi.fn(function (this: Record<string, unknown>, lng: number, lat: number) { this.lng = lng; this.lat = lat; }),
  };
  return new Proxy(cache, {
    get(t, k) {
      if (typeof k === 'symbol') return undefined;
      if (!(k in t)) t[k] = vi.fn(function (...args: unknown[]) { return makeInstance(args); });
      return t[k];
    },
  });
}

/** create* 没有显式 stub 的也返回句柄，让组件真正走到 add/remove。 */
function makeDriver(): FakeDriver {
  const fake = makeFakeDriver({ loaded: true, capabilities: Object.keys(api.CAPABILITY_MATRIX ?? {}) });
  let seq = 0;
  return new Proxy(fake, {
    get(t, k: string) {
      if (typeof k === 'string' && k.startsWith('create') && !(k in t)) {
        t[k] = vi.fn(() => ({ __brand: k, type: 'custom', kind: 'custom', raw: makeUniversalSDK().Thing(), id: ++seq }));
      }
      return t[k];
    },
  }) as FakeDriver;
}

function isComponent(value: unknown): boolean {
  if (typeof value === 'function') return !/^class\s/.test(Function.prototype.toString.call(value));
  return typeof value === 'object' && value !== null && '$$typeof' in value;
}

const components = Object.entries(api)
  .filter(([name, value]) => /^[A-Z]/.test(name) && !/^BMAP_|^BMap_/.test(name) && isComponent(value))
  .filter(([name]) => !(name in SKIP));

const calls = (fn: unknown) => (fn as { mock?: { calls: unknown[] } })?.mock?.calls.length ?? 0;

describe('全量组件生命周期契约', () => {
  const g = globalThis as Record<string, unknown>;
  let saved: Record<string, unknown>;
  beforeEach(() => {
    saved = { BMap: g.BMap, BMapGL: g.BMapGL };
    const sdk = makeUniversalSDK();
    g.BMap = sdk;
    g.BMapGL = sdk;
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    g.BMap = saved.BMap;
    g.BMapGL = saved.BMapGL;
  });

  it('覆盖到全部导出组件', () => {
    expect(components.length).toBeGreaterThan(60);
  });

  it.each(components)('%s：挂载 → 改 props → 卸载，资源全部释放', (name, Component) => {
    const C = Component as React.ComponentType<Record<string, unknown>>;
    const driver = makeDriver();
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    const { rerender, unmount } = renderInMapContext(<StrictMode><C {...baseProps(0)} /></StrictMode>, { driver });
    act(() => { vi.runAllTimers(); });
    rerender(<StrictMode><C {...baseProps(1)} /></StrictMode>);
    act(() => { vi.runAllTimers(); });
    unmount();
    act(() => { vi.runAllTimers(); });

    expect(calls(driver.removeOverlay), 'removeOverlay 次数应等于 addOverlay').toBe(calls(driver.addOverlay));
    expect(calls(driver.removeLayer), 'removeLayer 次数应等于 addLayer').toBe(calls(driver.addLayer));
    expect(calls(driver.removeControl), 'removeControl 次数应等于 addControl').toBe(calls(driver.addControl));
    const added = calls(driver.addOverlay) + calls(driver.addLayer) + calls(driver.addControl);
    expect(added > 0, name in NO_MOUNT ? `${name} 已会上图，请移出 NO_MOUNT` : `${name} 没有上图，通用 props 可能已不适用`)
      .toBe(!(name in NO_MOUNT));
    const leaked = Object.entries(driver.__listeners).filter(([, cbs]) => cbs.length > 0).map(([type]) => type);
    expect(leaked, '事件监听应全部退订').toEqual([]);
  });
});
