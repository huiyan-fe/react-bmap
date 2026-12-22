import type { BMapVersion, Capability, UnsupportedBehavior } from '../types';
import type {
  Bounds,
  ControlHandle,
  LayerHandle,
  MapHandle,
  OverlayHandle,
  Pixel,
  Point,
  ServiceHandle,
  Size,
} from '../types';
import type { BMapDriver } from './types';
import type { BMapSDK } from '../utils/sdk';
import { CAPABILITY_MATRIX } from './capabilityMatrix';
import { unwrapHandle } from '../utils/handle';
import { reportCallFailure, reportUnsupported, unsupportedValue } from './unsupported';
import { debugWarn } from '../utils/debugWarn';
import { pointToPlain } from '../utils/pointEquals';
import { normalizeDisplayOptions } from '../utils/displayOptions';
import type { DisplayOptions } from '../types/core';

// ─────────────── Handle 工厂 ───────────────
const mapHandle = (raw: unknown): MapHandle => ({ __brand: 'MapHandle', raw });
const overlayHandle = (raw: unknown, type: string): OverlayHandle => ({ __brand: 'OverlayHandle', raw, type });
const controlHandle = (raw: unknown, type: string): ControlHandle => ({ __brand: 'ControlHandle', raw, type });
const layerHandle = (raw: unknown, kind: LayerHandle['kind']): LayerHandle => ({ __brand: 'LayerHandle', raw, kind });
const serviceHandle = (raw: unknown, isNull: boolean): ServiceHandle => ({ __brand: 'ServiceHandle', raw, isNull });

const rawOf = (h: { raw: unknown }) => h.raw as any;
const rawMap = (m: MapHandle) => rawOf(m);

// CanvasLayer 在 SDK 内部是 overlay（实例上 _type === 'overlay'），Map.addLayer 会
// 拒收并打印 "unknown layer type"，必须走 addOverlay。和 v3Driver 的分派保持一致。
// 只认 kind：DOMLayer / FeatureLayer 之类也可能带 _type === 'overlay'，但 addLayer 收得下，
// 按 _type 探测会把它们一起改道，反而挂不上内容。
const isOverlayLikeLayer = (l: LayerHandle) => l.kind === 'canvas';

// v4 的 Map.addLayer 靠实例上的 isXxxLayer 标记分派，认不出就打 "unknown layer type"。
const LAYER_BRANDS = ['isNormalLayer', 'isGeoJSONLayer', 'isTileLayer', 'isDistrictLayer', 'isCustomHtmlLayer', 'isWebGLLayer'];
// PixelLayer / MVTLayer / BaiduVectorLayer 是包在真正 TileLayer 外面的一层壳：TileLayer 挂在
// .layer 上，壳自己一个标记都没有。SDK 里只有 addTileLayer/removeTileLayer 会拆这层壳，
// 但那两个方法又会打 "deprecated, use addLayer instead" —— 两条路都有警告。
// 所以自己先拆壳，再交给 addLayer：命中的还是同一条 _addTileLayer 分支，两条警告都不会出现。
const unwrapTileWrapper = (raw: any) => {
  if (!raw || LAYER_BRANDS.some(b => raw[b])) return raw;
  return raw.layer?.isTileLayer ? raw.layer : raw;
};

// ─── 碰撞检测（SDK v4.0 有 enableCollisionDetection/rank 属性但未实现碰撞逻辑，框架补齐） ───
const collisionState = new WeakMap<object, { hidden: boolean; userVisible: boolean }>();
const collisionManagers = new WeakMap<object, CollisionManager>();
const overlayToCM = new WeakMap<object, CollisionManager>();

// 已 destroy 的原生 Map 实例。React 卸载时父组件 <Map> 的 layout cleanup 先跑 destroyMap，
// 子组件（右键菜单等）的 passive cleanup 后跑，此时地图容器已被清空 —— 需要据此跳过那些
// 会去摸 DOM 的 detach 调用。
const destroyedMaps = new WeakSet<object>();

class CollisionManager {
  private mapRaw: any;
  private markers = new Set<any>();
  private unsub: (() => void) | null = null;
  private rafId: number | null = null;
  private retryCount = 0;
  pendingContainers = false;

  constructor(mapRaw: any) {
    this.mapRaw = mapRaw;
    const evalFn = () => this.schedule();
    try {
      const moveFn = () => evalFn();
      const zoomFn = () => evalFn();
      mapRaw.addEventListener('moveend', moveFn);
      mapRaw.addEventListener('zoomend', zoomFn);
      this.unsub = () => {
        try { mapRaw.removeEventListener?.('moveend', moveFn); } catch { /* ignore */ }
        try { mapRaw.removeEventListener?.('zoomend', zoomFn); } catch { /* ignore */ }
      };
    } catch { /* ignore */ }
  }

  register(rawMarker: any) {
    this.markers.add(rawMarker);
    collisionState.set(rawMarker, { hidden: false, userVisible: true });
    overlayToCM.set(rawMarker, this);
    this.retryCount = 0;
    this.schedule();
  }
  unregister(rawMarker: any) {
    this.markers.delete(rawMarker);
    collisionState.delete(rawMarker);
    overlayToCM.delete(rawMarker);
  }

  clear() {
    for (const m of this.markers) collisionState.delete(m);
    this.markers.clear();
  }

  schedule() {
    if (this.rafId != null) return;
    this.rafId = requestAnimationFrame(() => { this.rafId = null; this.evaluate(); });
  }

  evaluate() {
    if (this.markers.size < 2) return;
    const entries: Array<{ raw: any; px: { x: number; y: number }; rank: number }> = [];
    for (const m of this.markers) {
      try {
        const pos = m.getPosition?.();
        if (!pos) continue;
        const px = this.mapRaw.pointToPixel?.(pos);
        if (!px || typeof px.x !== 'number') continue;
        entries.push({ raw: m, px: { x: px.x, y: px.y }, rank: m.getRank?.() ?? 0 });
      } catch { /* ignore */ }
    }
    if (entries.length < 2) return;

    const THRESHOLD_SQ = 32 * 32;
    for (const e of entries) { const s = collisionState.get(e.raw); if (s) s.hidden = false; }

    for (let i = 0; i < entries.length; i++) {
      for (let j = i + 1; j < entries.length; j++) {
        const a = entries[i], b = entries[j];
        const dx = a.px.x - b.px.x, dy = a.px.y - b.px.y;
        const distSq = dx * dx + dy * dy;
        if (distSq < THRESHOLD_SQ) {
          if (a.rank > b.rank) { const s = collisionState.get(a.raw); if (s) s.hidden = true; }
          else if (b.rank > a.rank) { const s = collisionState.get(b.raw); if (s) s.hidden = true; }
        }
      }
    }

    for (const e of entries) {
      const s = collisionState.get(e.raw);
      if (!s) continue;
      try {
        const container = e.raw._container ?? e.raw.domElement;
        if (s.hidden && s.userVisible !== false) {
          try { e.raw.hide?.(); } catch { /* ignore */ }
          if (container) container.style.display = 'none';
          else this.pendingContainers = true; // 容器未就绪，稍后重试
        } else if (!s.hidden && s.userVisible !== false) {
          if (container) container.style.display = '';
          try { e.raw.show?.(); } catch { /* ignore */ }
        }
      } catch { /* ignore */ }
    }
    if (this.pendingContainers) { this.pendingContainers = false; if (this.retryCount++ < 5) setTimeout(() => this.schedule(), 300); }
  }

  destroy() {
    this.unsub?.();
    if (this.rafId != null) cancelAnimationFrame(this.rafId);
    this.clear();
  }
}

// Point / Pixel / Bounds 转换
// SDK 形参统一用 BMapSDK（构造器签名来自官方 @baidumap/jsapi-v4-types），
// 这一层的参数与返回值因此是真实类型，几何转换写错会在编译期暴露。
function toRawPoint(SDK: BMapSDK, p: Point | null | undefined): BMap.Point {
  if (!p) return p as unknown as BMap.Point;
  if (p instanceof SDK.Point) return p;
  // GeoJSON 坐标是 [lng, lat] 数组；普通写法是 {lng, lat} 对象，两种都支持
  if (Array.isArray(p)) {
    const a = p as unknown as [number, number];
    return new SDK.Point(Number(a[0]), Number(a[1]));
  }
  return new SDK.Point(p.lng, p.lat);
}
/** 官方 IconOptions 只声明了 anchor/imageOffset/imageSize，其余几项是 SDK 额外支持的 */
type RawIconOptions = BMap.IconOptions & {
  infoWindowAnchor?: BMap.Size;
  printImageUrl?: string;
  srcset?: string;
};
/** 把 plain icon 对象 {url, size, imageOffset, imageSize, anchor} 转成 SDK Icon 实例；
 *  或 {symbol: {path/shapeType, ...}} 转成 SDK Symbol 实例（矢量图标）。 */
function toRawIcon(SDK: BMapSDK, icon: any): any {
  if (!icon) return icon;
  if (icon.raw) return icon.raw;                   // 已是 Handle 包装的 SDK 实例
  // Symbol 变体：{ symbol: { path | shapeType, fillColor, ... } } → SDK Symbol 实例
  if (icon.symbol && typeof icon.symbol === 'object') {
    const s = icon.symbol;
    const path = s.path ?? s.shapeType;
    if (path !== undefined) {
      const symOpts: BMap.SymbolOptions = {};
      if (s.anchor) symOpts.anchor = new SDK.Size(s.anchor.width, s.anchor.height);
      if (typeof s.fillColor === 'string') symOpts.fillColor = s.fillColor;
      if (typeof s.fillOpacity === 'number') symOpts.fillOpacity = s.fillOpacity;
      if (typeof s.scale === 'number') symOpts.scale = s.scale;
      if (typeof s.rotation === 'number') symOpts.rotation = s.rotation;
      if (typeof s.strokeColor === 'string') symOpts.strokeColor = s.strokeColor;
      if (typeof s.strokeOpacity === 'number') symOpts.strokeOpacity = s.strokeOpacity;
      if (typeof s.strokeWeight === 'number') symOpts.strokeWeight = s.strokeWeight;
      return new SDK.Symbol(path, symOpts);
    }
  }
  if (!icon.url) return icon;                      // 无法转换，透传
  if (!icon.size) {
    console.warn('[react-bmap] PlainIcon.size is required');
    return icon;
  }
  const sz = new SDK.Size(icon.size.width, icon.size.height);
  // v3 SDK 的 imageOffset 用 CSS background-position 语义（负值=右移），v4 用正值=裁剪起点
      const isV3 = typeof (globalThis as { BMapGL?: unknown }).BMapGL === 'undefined';
  const opts: RawIconOptions = {};
  if (icon.imageOffset) {
    const off = isV3
      ? new SDK.Size(-icon.imageOffset.width, -icon.imageOffset.height)
      : new SDK.Size(icon.imageOffset.width, icon.imageOffset.height);
    opts.imageOffset = off;
  }
  if (icon.imageSize) opts.imageSize = new SDK.Size(icon.imageSize.width, icon.imageSize.height);
  if (icon.anchor) opts.anchor = new SDK.Size(icon.anchor.width, icon.anchor.height);
  if (icon.infoWindowAnchor) opts.infoWindowAnchor = new SDK.Size(icon.infoWindowAnchor.width, icon.infoWindowAnchor.height);
  if (icon.printImageUrl) opts.printImageUrl = icon.printImageUrl;
  if (icon.srcset) opts.srcset = icon.srcset;
  const inst = new SDK.Icon(icon.url, sz, opts);
  // v3 SDK 构造函数不接受 imageSize，需要额外调 setImageSize
  if (icon.imageSize && typeof inst.setImageSize === 'function') {
    inst.setImageSize(new SDK.Size(icon.imageSize.width, icon.imageSize.height));
  }
  return inst;
}
/** 把 plain offset {width, height} 转成 SDK Size */
function toRawSize(SDK: BMapSDK, s: Partial<Size> | null | undefined): BMap.Size {
  if (!s) return s as unknown as BMap.Size;
  if (s instanceof SDK.Size) return s;
  return new SDK.Size(s.width ?? 0, s.height ?? 0);
}
/**
 * option key → SDK getter/setter 方法名。
 * SDK 绝大多数属性走规则命名（icon → getIcon/setIcon），直接由 key 推导；不规则的列在别名表里。
 * 推导出的方法不存在时（如 enableDragging 只有 enable/disable、没有 getter），
 * 快照阶段会跳过该 key，交由上层告警 —— 这就是「能还原就还原、还原不了就说出来」的分界。
 */
const OPTION_ACCESSOR_ALIAS: Record<string, { get: string; set: string }> = {
  url: { get: 'getImageUrl', set: 'setImageUrl' },
  imageURL: { get: 'getImageUrl', set: 'setImageURL' },
};
function optionAccessor(key: string): { get: string; set: string } {
  const alias = OPTION_ACCESSOR_ALIAS[key];
  if (alias) return alias;
  const cap = key.charAt(0).toUpperCase() + key.slice(1);
  return { get: `get${cap}`, set: `set${cap}` };
}
function toRawPoints(SDK: BMapSDK, path: Point[] | null | undefined): BMap.Point[] {
  return Array.isArray(path) ? path.map(p => toRawPoint(SDK, p)) : (path as any);
}
/** BezierCurve 的控制点是二维数组：每组对应一段路径的 1~2 个控制点 */
function toRawPointGroups(SDK: BMapSDK, groups: Point[][] | null | undefined): BMap.Point[][] {
  return Array.isArray(groups) ? groups.map(g => toRawPoints(SDK, g)) : (groups as any);
}
/** 判断是否为多坐标串（Point[][]），Prism 的 constructor 同时接受两种形式 */
function isNestedPath(path: unknown): path is Point[][] {
  return Array.isArray(path) && Array.isArray(path[0]);
}
/**
 * GeoJSON 路径归一化：原生 BMap.Polygon 支持直接传 GeoJSON（Feature / geometry），
 * 这里取出 coordinates，后续再转成 SDK Point[] / Point[][]。
 */
function normalizeGeoJsonPath(path: unknown): unknown {
  if (path && typeof path === 'object' && !Array.isArray(path)) {
    const p = path as Record<string, any>;
    if (p.type === 'Feature') {
      return p.geometry?.coordinates ?? path;
    }
    if (typeof p.type === 'string' && p.type !== 'FeatureCollection' && 'coordinates' in p) {
      return p.coordinates;
    }
  }
  return path;
}
/** Prism / Polygon 路径：单坐标串走 toRawPoints，多坐标串逐串转换；GeoJSON 先取 coordinates */
function toRawPathOrPaths(SDK: BMapSDK, path: unknown): BMap.Point[] | BMap.Point[][] {
  const normalized = normalizeGeoJsonPath(path);
  return isNestedPath(normalized) ? toRawPointGroups(SDK, normalized) : toRawPoints(SDK, normalized as Point[]);
}
/** 编辑态节点图标 node/nodeT：把 {url,size} 图标配置转成 SDK Icon 实例写入 ctorOpts（enableEditing 时生效） */
function applyEditNodeIcons(SDK: BMapSDK, raw: Record<string, unknown> | undefined, ctorOpts: Record<string, unknown>): void {
  if (raw?.node) ctorOpts.node = toRawIcon(SDK, raw.node);
  if (raw?.nodeT) ctorOpts.nodeT = toRawIcon(SDK, raw.nodeT);
}
function toRawPixel(SDK: BMapSDK, p: Pixel | null | undefined): BMap.Pixel {
  if (!p) return p as unknown as BMap.Pixel;
  if (p instanceof SDK.Pixel) return p;
  return new SDK.Pixel(p.x, p.y);
}
function toRawBounds(SDK: BMapSDK, b: Bounds | null | undefined): BMap.Bounds {
  if (!b) return b as unknown as BMap.Bounds;
  if (b instanceof SDK.Bounds) return b;
  return new SDK.Bounds(toRawPoint(SDK, b.sw), toRawPoint(SDK, b.ne));
}
function toPlainPoint(p: any): Point | null {
  return pointToPlain(p);
}
function toPlainBounds(b: any): Bounds | null {
  if (!b) return null;
  const sw = typeof b.getSouthWest === 'function' ? b.getSouthWest() : b.sw ?? b.southWest;
  const ne = typeof b.getNorthEast === 'function' ? b.getNorthEast() : b.ne ?? b.northEast;
  const swP = toPlainPoint(sw);
  const neP = toPlainPoint(ne);
  if (!swP || !neP) return null;
  return { sw: swP, ne: neP };
}
function toPlainSize(s: any): Size | null {
  if (!s) return null;
  return { width: s.width ?? 0, height: s.height ?? 0 };
}
function toPlainPixel(p: any): Pixel | null {
  if (!p) return null;
  return { x: p.x ?? 0, y: p.y ?? 0 };
}

function toRawControlOptions(SDK: any, options: unknown): Record<string, unknown> {
  const raw = options as Record<string, unknown> | null | undefined;
  const out: Record<string, unknown> = {};
  if (!raw) return out;
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined || value === null) continue;
    if (key === 'children' || key === 'visible') continue;
    if (key.startsWith('on') && key !== 'onLocationStart' && key !== 'onChangeBefore' && key !== 'onChangeAfter' && key !== 'onChangeSuccess' && key !== 'onOpen' && key !== 'onClose') continue;
    if (key === 'offset' || key === 'size') out[key] = toRawSize(SDK, value);
    else if (key === 'locationIcon') out[key] = toRawIcon(SDK, value);
    else if (key === 'mapTypes' && Array.isArray(value)) out[key] = value.map(v => (v && typeof v === 'object' && 'raw' in v ? rawOf(v as any) : v));
    else if (key !== 'showStreetLayer' && key !== 'copyrights') out[key] = value;
  }
  return out;
}

function applyCopyrights(SDK: any, control: any, copyrights: unknown): void {
  if (!Array.isArray(copyrights)) return;
  for (const item of copyrights) {
    if (!item || typeof item !== 'object') continue;
    const rawItem: Record<string, unknown> = { ...(item as Record<string, unknown>) };
    if (rawItem.bounds) rawItem.bounds = toRawBounds(SDK, rawItem.bounds as Bounds);
    control.addCopyright?.(rawItem);
  }
}

/**
 * setOverlayOptions 里实际有 SDK setter 分支的属性名。
 * 组件的 optionProps 声明了但这里没有的属性，运行时修改不会生效（静默失效），
 * 由 warnUnhandledOverlayOptions 在 dev 下提示。新增分支时记得同步这个集合。
 */
const HANDLED_OVERLAY_OPTION_KEYS = new Set([
  'strokeColor', 'strokeWeight', 'strokeOpacity', 'strokeStyle',
  'fillColor', 'fillOpacity',
  'topFillColor', 'topFillOpacity', 'sideFillColor', 'sideFillOpacity',
  'enableEditing', 'enableDragging', 'enableMassClear',
  'radius', 'bounds', 'controlPoints', 'altitude',
  'url', 'imageURL', 'displayOnMinLevel', 'displayOnMaxLevel',
  'rotation', 'title', 'content', 'styles', 'opacity',
  'height', 'fillColor', 'fillOpacity', 'shape', 'size',
  'icon', 'anchor', 'zIndex', 'offset',
  'size', 'scale', 'shape', 'color', 'path',
  'imageOffset', 'imageSize', 'infoWindowAnchor', 'printImageUrl', 'srcset',
  'text', 'userData',
  'point', 'rotationInit', 'properties',
  'rank', 'rotationOrigin',
  // visible 不走 setOverlayOptions，由 showOverlay/hideOverlay 单独处理
  'visible',
]);

const warnedOverlayOptionKeys = new Set<string>();

/**
 * dev 下提示 optionProps 声明了但 driver 未实现的属性。
 * 这类问题类型检查发现不了（optionProps 只是字符串数组），
 * 只会表现为「改了 prop 没反应」，很难排查。每个 type.key 只警告一次，避免刷屏。
 */
function warnUnhandledOverlayOptions(type: string, o: Record<string, unknown>): void {
  // 不依赖 @types/node：从 globalThis 上安全读取，浏览器里 process 不存在时按 dev 处理
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  if (env?.NODE_ENV === 'production') return;
  if (typeof console === 'undefined') return;
  for (const k of Object.keys(o)) {
    if (HANDLED_OVERLAY_OPTION_KEYS.has(k)) continue;
    const seen = `${type}.${k}`;
    if (warnedOverlayOptionKeys.has(seen)) continue;
    warnedOverlayOptionKeys.add(seen);
    console.warn(
      `[react-bmap] ${type} 的 "${k}" 声明在 optionProps 里，`
      + '但 v4Driver.setOverlayOptions 没有对应的 SDK setter 分支，运行时修改该 prop 不会生效。'
      + '要么补上分支，要么把它移到 ctorOnlyProps（改动时重建覆盖物）。',
    );
  }
}

/**
 * v4 Driver — 4.0 baseline 实现。
 * 直接 1:1 调用 window.BMap 上的类与方法；缺的能力（3.0-only）按 unsupportedBehavior 处理。
 *
 * opts.version 只影响日志文案（v3Driver 复用本实现，
 * 不传的话 3.0 会话里也会打成 "JSAPI 4.0"）。
 * capabilities 仍固定取 4.0 矩阵：v3Driver 依赖这一点绕过能力检查直建 v3-only 的类。
 */
export function createV4Driver(
  rawSDK: any,
  opts: { unsupportedBehavior: UnsupportedBehavior; version?: BMapVersion },
): BMapDriver {
  const capabilities = CAPABILITY_MATRIX['4.0'];
  const behavior = opts.unsupportedBehavior;
  const version = opts.version ?? '4.0';

  // 通用工具：调原生方法，失败按错误性质分流
  // （成员不存在 = 不支持，其余 = 运行时失败）
  const callRaw = (cap: Capability, fn: () => void) => {
    try { fn(); } catch (e: any) {
      if (e?.name === 'UnsupportedCapabilityError') throw e;
      reportCallFailure(cap, version, behavior, e);
    }
  };
  const getRaw = <T,>(cap: Capability, fn: () => T, fallback: T): T => {
    try { const v = fn(); return v ?? fallback; } catch (e: any) {
      if (e?.name === 'UnsupportedCapabilityError') throw e;
      // getter 无论如何都得给出兜底值；错误分类交给 reportCallFailure，不在这里重复一遍。
      reportCallFailure(cap, version, behavior, e);
      return fallback;
    }
  };

  // 类工厂：capabilities 不含 → null / isNull
  const createOverlayFactory = <T>(cap: Capability, ctor: () => T, type: string): OverlayHandle | null => {
    if (!capabilities.has(cap)) { reportUnsupported(cap, version, behavior); return null; }
    try { return overlayHandle(ctor(), type); }
    catch (e) { reportCallFailure(cap, version, behavior, e); return null; }
  };
  const createControlFactory = <T>(cap: Capability, ctor: () => T, type: string): ControlHandle | null => {
    if (!capabilities.has(cap)) { reportUnsupported(cap, version, behavior); return null; }
    try { return controlHandle(ctor(), type); }
    catch (e) { reportCallFailure(cap, version, behavior, e); return null; }
  };
  const createLayerFactory = <T>(cap: Capability, ctor: () => T, kind: LayerHandle['kind']): LayerHandle | null => {
    if (!capabilities.has(cap)) { reportUnsupported(cap, version, behavior); return null; }
    try { return layerHandle(ctor(), kind); }
    catch (e) { reportCallFailure(cap, version, behavior, e); return null; }
  };
  const createServiceFactory = <T>(cap: Capability, ctor: () => T): ServiceHandle => {
    if (!capabilities.has(cap)) return serviceHandle(null, true);
    // 构造失败要留痕：服务类静默变成 isNull handle，业务只会看到"什么都没发生"。
    try { return serviceHandle(ctor(), false); }
    catch (e) { debugWarn(cap, e); return serviceHandle(null, true); }
  };

  return {
    version,
    rawSDK,
    capabilities,
    unsupportedBehavior: behavior,

    // ─────────────── 1. Map 工厂 ───────────────
    createMap(container, options) {
      // 无 options 时只传 1 个参数：new Map(container) vs new Map(container, {})
      // SDK 可能检查 arguments.length 走不同初始化路径，影响 pane 结构和 marker DOM
      const hasOpts = options && typeof options === 'object' && Object.keys(options).length > 0;
      const map = hasOpts ? new rawSDK.Map(container, options) : new rawSDK.Map(container);
      collisionManagers.set(map, new CollisionManager(map));
      return { __brand: 'MapHandle', raw: map, version };
    },
    destroyMap(handle) {
      const map = rawMap(handle);
      destroyedMaps.add(map);
      collisionManagers.get(map)?.destroy();
      collisionManagers.delete(map);
      try { map.clearOverlays?.(); } catch { /* ignore */ }
      // 先移除所有图层，防止 SDK 异步瓦片加载在 destroy 后崩溃
      try {
        const layers = (map as any).getLayers?.() ?? [];
        for (const layer of layers) {
          // 同 removeLayer：异步模块就绪前排队的方法不要在销毁后的实例上 replay；
          // DOM 覆盖物的 nextTick 定时器也要留安全落点，避免读 null.style。
          const customHtml = !!(layer as any)?.isCustomHtmlLayer;
          const customOverlays: any[] = customHtml ? ((layer as any).getCustomOverlays?.() ?? []) : [];
          if (customHtml && Array.isArray((layer as any)._queryList)) {
            (layer as any)._queryList.length = 0;
          }
          try { (map as any).removeLayer?.(layer); } catch { /* ignore */ }
          for (const o of customOverlays) {
            if (!o) continue;
            if (!o.div) o.div = { style: {} };
            o.draw = () => {};
          }
        }
      } catch { /* ignore */ }
      if (typeof map.destroy === 'function') {
        try { map.destroy(); } catch { /* ignore */ }
      } else {
        const c = typeof map.getContainer === 'function' ? map.getContainer() : null;
        if (c) try { c.replaceChildren?.(); } catch { /* ignore */ }
      }
    },

    // ─────────────── 2. 交互开关 ───────────────
    enableDragging: (map) => callRaw('Map.enableDragging', () => rawMap(map).enableDragging()),
    disableDragging: (map) => callRaw('Map.disableDragging', () => rawMap(map).disableDragging()),
    enableInertialDragging: (map) => callRaw('Map.enableInertialDragging', () => rawMap(map).enableInertialDragging()),
    disableInertialDragging: (map) => callRaw('Map.disableInertialDragging', () => rawMap(map).disableInertialDragging()),
    enableScrollWheelZoom: (map) => callRaw('Map.enableScrollWheelZoom', () => rawMap(map).enableScrollWheelZoom()),
    disableScrollWheelZoom: (map) => callRaw('Map.disableScrollWheelZoom', () => rawMap(map).disableScrollWheelZoom()),
    enableContinuousZoom: (map) => callRaw('Map.enableContinuousZoom', () => rawMap(map).enableContinuousZoom()),
    disableContinuousZoom: (map) => callRaw('Map.disableContinuousZoom', () => rawMap(map).disableContinuousZoom()),
    enableResizeOnCenter: (map) => callRaw('Map.enableResizeOnCenter', () => rawMap(map).enableResizeOnCenter()),
    disableResizeOnCenter: (map) => callRaw('Map.disableResizeOnCenter', () => rawMap(map).disableResizeOnCenter()),
    enableDoubleClickZoom: (map) => callRaw('Map.enableDoubleClickZoom', () => rawMap(map).enableDoubleClickZoom()),
    disableDoubleClickZoom: (map) => callRaw('Map.disableDoubleClickZoom', () => rawMap(map).disableDoubleClickZoom()),
    enableKeyboard: (map) => callRaw('Map.enableKeyboard', () => rawMap(map).enableKeyboard()),
    disableKeyboard: (map) => callRaw('Map.disableKeyboard', () => rawMap(map).disableKeyboard()),
    enablePinchToZoom: (map) => callRaw('Map.enablePinchToZoom', () => rawMap(map).enablePinchToZoom()),
    disablePinchToZoom: (map) => callRaw('Map.disablePinchToZoom', () => rawMap(map).disablePinchToZoom()),
    enableRotate: (map) => callRaw('Map.enableRotate', () => rawMap(map).enableRotate()),
    disableRotate: (map) => callRaw('Map.disableRotate', () => rawMap(map).disableRotate()),
    enableRotateGestures: (map) => callRaw('Map.enableRotateGestures', () => rawMap(map).enableRotateGestures()),
    disableRotateGestures: (map) => callRaw('Map.disableRotateGestures', () => rawMap(map).disableRotateGestures()),
    enableTilt: (map) => callRaw('Map.enableTilt', () => rawMap(map).enableTilt()),
    disableTilt: (map) => callRaw('Map.disableTilt', () => rawMap(map).disableTilt()),
    enableTiltGestures: (map) => callRaw('Map.enableTiltGestures', () => rawMap(map).enableTiltGestures()),
    disableTiltGestures: (map) => callRaw('Map.disableTiltGestures', () => rawMap(map).disableTiltGestures()),
    enableAutoResize: (map) => callRaw('Map.enableAutoResize', () => rawMap(map).enableAutoResize()),
    disableAutoResize: (map) => callRaw('Map.disableAutoResize', () => rawMap(map).disableAutoResize()),
    enableIconInfoWindow: (map) => callRaw('Map.enableIconInfoWindow', () => rawMap(map).enableIconInfoWindow()),
    disableIconInfoWindow: (map) => callRaw('Map.disableIconInfoWindow', () => rawMap(map).disableIconInfoWindow()),

    // ─────────────── 3. 视角 ───────────────
    setHeading: (map, h, o) => callRaw('Map.setHeading', () => rawMap(map).setHeading(h, o)),
    getHeading: (map) => getRaw('Map.getHeading', () => rawMap(map).getHeading(), NaN),
    setTilt: (map, t, o) => callRaw('Map.setTilt', () => rawMap(map).setTilt(t, o)),
    getTilt: (map) => getRaw('Map.getTilt', () => rawMap(map).getTilt(), NaN),
    getCurrentMaxTilt: (map) => getRaw('Map.getCurrentMaxTilt', () => rawMap(map).getCurrentMaxTilt(), NaN),

    // ─────────────── 4. 缩放级别 ───────────────
    setMinZoom: (map, z) => callRaw('Map.setMinZoom', () => rawMap(map).setMinZoom(z)),
    setMaxZoom: (map, z) => callRaw('Map.setMaxZoom', () => rawMap(map).setMaxZoom(z)),
    getMinZoom: (map) => getRaw('Map.getMinZoom', () => rawMap(map).getMinZoom(), NaN),
    getMaxZoom: (map) => getRaw('Map.getMaxZoom', () => rawMap(map).getMaxZoom(), NaN),

    // ─────────────── 5. resize ───────────────
    checkResize: (map) => callRaw('Map.checkResize', () => rawMap(map).checkResize()),
    resize: (map) => callRaw('Map.checkResize', () => rawMap(map).checkResize?.()),
    setSize: (map, size) => callRaw('Map.setSize', () => { rawMap(map).setSize?.(size); }),
    zoomTo: (map, level, point) => callRaw('Map.zoomTo', () => { const m = rawMap(map); if (point) m.zoomTo?.(level, toRawPixel(rawSDK, point as Pixel)); else m.zoomTo?.(level); }),

    // ─────────────── 6. 显示配置 ───────────────
    // SDK 4.0 的 setDisplayOptions 运行时只认 poiText / poiIcon：单独传 poi 不会生效，
    // 且这两个开关会保留上一次的值——统一走 normalizeDisplayOptions 归一化。
    setDisplayOptions: (map, o) => callRaw('Map.setDisplayOptions', () => {
      rawMap(map).setDisplayOptions(normalizeDisplayOptions(o as DisplayOptions));
    }),
    setOptions: (map, o) => callRaw('Map.setOptions', () => rawMap(map).setOptions(o)),

    // ─────────────── 7. 容器信息 ───────────────
    getSize: (map) => getRaw('Map.getSize', () => toPlainSize(rawMap(map).getSize()) ?? { width: 0, height: 0 }, { width: 0, height: 0 }),
    getContainerSize: (map) => getRaw('Map.getContainerSize', () => toPlainSize(rawMap(map).getContainerSize()) ?? { width: 0, height: 0 }, { width: 0, height: 0 }),
    getZoomUnits: (map) => getRaw('Map.getZoomUnits', () => rawMap(map).getZoomUnits(), NaN),
    getContainer: (map) => getRaw('Map.getContainer', () => rawMap(map).getContainer(), document.createElement('div')),

    // ─────────────── 8. 坐标转换 ───────────────
    pixelToPoint: (map, p, o) => getRaw('Map.pixelToPoint', () => toPlainPoint(rawMap(map).pixelToPoint(toRawPixel(rawSDK, p), o)) ?? ({ lng: NaN, lat: NaN } as Point), { lng: NaN, lat: NaN } as Point),
    pointToPixel: (map, p, o) => getRaw('Map.pointToPixel', () => toPlainPixel(rawMap(map).pointToPixel(toRawPoint(rawSDK, p), o)) ?? { x: 0, y: 0 }, { x: 0, y: 0 }),
    lnglatToMercator: (map, lng, lat) => getRaw('Map.lnglatToMercator', () => rawMap(map).lnglatToMercator(lng, lat) ?? [NaN, NaN], [NaN, NaN] as [number, number]),
    mercatorToLnglat: (map, x, y) => getRaw('Map.mercatorToLnglat', () => rawMap(map).mercatorToLnglat(x, y) ?? [NaN, NaN], [NaN, NaN] as [number, number]),
    pointToOverlayPixel: (map, p, o) => getRaw('Map.pointToOverlayPixel', () => toPlainPixel(rawMap(map).pointToOverlayPixel(toRawPoint(rawSDK, p), o)) ?? { x: 0, y: 0 }, { x: 0, y: 0 }),
    overlayPixelToPoint: (map, p, o) => getRaw('Map.overlayPixelToPoint', () => toPlainPoint(rawMap(map).overlayPixelToPoint(toRawPixel(rawSDK, p), o)) ?? ({ lng: NaN, lat: NaN } as Point), { lng: NaN, lat: NaN } as Point),
    getDistance: (map, a, b) => getRaw('Map.getDistance', () => rawMap(map).getDistance(toRawPoint(rawSDK, a), toRawPoint(rawSDK, b)), NaN),

    // ─────────────── 9. 地图状态 ───────────────
    isLoaded: (map) => getRaw('Map.isLoaded', () => (typeof rawMap(map).isLoaded === 'function' ? rawMap(map).isLoaded() : true), true),
    getCoordType: (map) => getRaw('Map.getCoordType', () => rawMap(map).getCoordType(), ''),
    getMapTypeId: (map) => getRaw('Map.getMapTypeId', () => rawMap(map).getMapTypeId?.() ?? rawMap(map).getMapType?.() ?? '', ''),
    getMapCoordType: (map) => getRaw('Map.getMapCoordType', () => rawMap(map).getMapCoordType?.(), ''),
    getMapStyleId: (map) => getRaw('Map.getMapStyleId', () => rawMap(map).getMapStyleId?.(), ''),
    getAreaStyleId: (map) => getRaw('Map.getAreaStyleId', () => rawMap(map).getAreaStyleId?.(), ''),
    getRenderType: (map) => getRaw('Map.getRenderType', () => rawMap(map).getRenderType?.(), ''),
    isCanvasMap: (map) => getRaw('Map.isCanvasMap', () => rawMap(map).isCanvasMap?.() ?? false, false),
    getProjection: (map) => getRaw('Map.getProjection', () => rawMap(map).getProjection?.(), null),
    getSolarInfo: (map, date) => getRaw('Map.getSolarInfo', () => rawMap(map).getSolarInfo?.(date), null),
    getTileId: (map, p, level) => getRaw('Map.getTileId', () => rawMap(map).getTileId?.(toRawPoint(rawSDK, p), level), ''),
    getPoiByUid: (map, uid, cb) => callRaw('Map.getPoiByUid', () => rawMap(map).getPoiByUid?.(uid, cb)),
    getPanes: (map) => getRaw('Map.getPanes', () => rawMap(map).getPanes?.(), null),
    getInfoWindow: (map) => getRaw('Map.getInfoWindow', () => { const iw = rawMap(map).getInfoWindow?.(); return iw ? overlayHandle(iw, 'infoWindow') : null; }, null),

    // ─────────────── 10. Spots / 标注 ───────────────
    addSpots: (map, s, o) => getRaw('Map.addSpots', () => rawMap(map).addSpots(s, o) ?? '', ''),
    getSpots: (map, id) => getRaw('Map.getSpots', () => rawMap(map).getSpots(id) ?? [], []),
    removeSpots: (map, id) => callRaw('Map.removeSpots', () => rawMap(map).removeSpots(id)),
    clearSpots: (map) => callRaw('Map.clearSpots', () => rawMap(map).clearSpots()),
    resetSpotStatus: (map) => callRaw('Map.resetSpotStatus', () => rawMap(map).resetSpotStatus?.()),
    hightlightSpotByUid: (map, uid, tilePosStr) => callRaw('Map.hightlightSpotByUid', () => rawMap(map).hightlightSpotByUid(uid, tilePosStr)),
    addAreaSpot: (map, a, o) => getRaw('Map.addAreaSpot', () => rawMap(map).addAreaSpot(a, o) ?? '', ''),
    getAreaSpot: (map, id) => getRaw('Map.getAreaSpot', () => rawMap(map).getAreaSpot(id) ?? [], []),
    removeAreaSpot: (map, id) => callRaw('Map.removeAreaSpot', () => rawMap(map).removeAreaSpot(id)),
    clearAreaSpots: (map) => callRaw('Map.clearAreaSpots', () => rawMap(map).clearAreaSpots()),
    clearLabels: (map) => callRaw('Map.clearLabels', () => rawMap(map).clearLabels?.()),
    addMapLabels: (map, l) => getRaw('Map.addMapLabels', () => rawMap(map).addMapLabels(l) ?? [], []),
    removeMapLabels: (map, u) => callRaw('Map.removeMapLabels', () => rawMap(map).removeMapLabels(u)),
    getIconByClickPosition: (map, p) => getRaw('Map.getIconByClickPosition', () => rawMap(map).getIconByClickPosition?.(toRawPixel(rawSDK, p)) ?? null, null),
    setBounds: (map, b) => callRaw('Map.setBounds', () => rawMap(map).setBounds?.(toRawBounds(rawSDK, b))),

    // ─────────────── 11. 视野控制 ───────────────
    centerAndZoom: (map, c, z, o) => callRaw('Map.centerAndZoom', () => {
      const m = rawMap(map);
      if (typeof c === 'string') m.centerAndZoom(c, z, o);
      else m.centerAndZoom(toRawPoint(rawSDK, c), z, o);
    }),
    panTo: (map, c, o) => callRaw('Map.panTo', () => rawMap(map).panTo(toRawPoint(rawSDK, c as Point), o)),
    panBy: (map, x, y, o) => callRaw('Map.panBy', () => rawMap(map).panBy(x, y, o)),
    flyTo: (map, c, z, o) => callRaw('Map.flyTo', () => rawMap(map).flyTo(toRawPoint(rawSDK, c), z, o)),
    reset: (map) => callRaw('Map.reset', () => rawMap(map).reset()),
    setCenter: (map, c, o) => callRaw('Map.setCenter', () => rawMap(map).setCenter(typeof c === 'string' ? c : toRawPoint(rawSDK, c), o)),
    getCenter: (map) => getRaw('Map.getCenter', () => toPlainPoint(rawMap(map).getCenter()) ?? ({ lng: NaN, lat: NaN } as Point), { lng: NaN, lat: NaN } as Point),
    setViewport: (map, v, o) => callRaw('Map.setViewport', () => rawMap(map).setViewport(Array.isArray(v) ? toRawPoints(rawSDK, v) : v, o)),
    getViewport: (map, v, o) => getRaw('Map.getViewport', () => rawMap(map).getViewport(Array.isArray(v) ? toRawPoints(rawSDK, v) : v, o), null),
    setZoom: (map, z, o) => callRaw('Map.setZoom', () => rawMap(map).setZoom(z, o)),
    getZoom: (map) => getRaw('Map.getZoom', () => rawMap(map).getZoom(), NaN),
    zoomIn: (map, zc) => callRaw('Map.zoomIn', () => rawMap(map).zoomIn(zc && toRawPoint(rawSDK, zc))),
    zoomOut: (map, zc) => callRaw('Map.zoomOut', () => rawMap(map).zoomOut(zc && toRawPoint(rawSDK, zc))),
    getBounds: (map) => getRaw('Map.getBounds', () => toPlainBounds(rawMap(map).getBounds()) ?? ({ sw: { lng: NaN, lat: NaN }, ne: { lng: NaN, lat: NaN } }), { sw: { lng: NaN, lat: NaN }, ne: { lng: NaN, lat: NaN } }),
    restrictBounds: (map, b) => callRaw('Map.restrictBounds', () => rawMap(map).restrictBounds(b ? toRawBounds(rawSDK, b) : null)),

    // ─────────────── 12. 地图类型 ───────────────
    setMapType: (map, t) => callRaw('Map.setMapType', () => rawMap(map).setMapType(t)),
    getMapType: (map) => getRaw('Map.getMapType', () => rawMap(map).getMapType?.() ?? '', ''),

    // ─────────────── 13. 控件 / 右键菜单 ───────────────
    addControl: (map, c) => callRaw('Map.addControl', () => rawMap(map).addControl(rawOf(c))),
    removeControl: (map, c) => callRaw('Map.removeControl', () => rawMap(map).removeControl(rawOf(c))),
    setControlOptions: (c, options) => {
      try {
        const raw = rawOf(c);
        const opts = toRawControlOptions(rawSDK, options);
        if (opts.anchor !== undefined) raw.setAnchor?.(opts.anchor);
        if (opts.offset !== undefined) raw.setOffset?.(opts.offset);
        if (c.type === 'navigation' && opts.type !== undefined) raw.setType?.(opts.type);
        if (c.type === 'scale' && (options as any)?.unit !== undefined) raw.setUnit?.((options as any).unit);
        if (c.type === 'overview') {
          if (opts.size !== undefined) raw.setSize?.(opts.size);
          if ((options as any)?.isOpen !== undefined) {
            // v3 没有 isOpen() 方法，读 _opts.isOpen；changeView 是 toggle，只在状态不同时调
            const currentOpen = typeof raw.isOpen === 'function' ? raw.isOpen() : (raw as any)._opts?.isOpen;
            const desired = (options as any).isOpen;
            if (currentOpen !== desired) raw.changeView?.();
          }
        }
        if ((c.type === 'geolocation' || c.type === 'location') && raw.setOptions) raw.setOptions(opts);
        if (c.type === 'mapType' && (options as any)?.showStreetLayer !== undefined) raw.showStreetLayer?.((options as any).showStreetLayer);
        if (c.type === 'copyright') applyCopyrights(rawSDK, raw, (options as any)?.copyrights);
      } catch { /* ignore */ }
    },
    showControl: (c) => { try { rawOf(c).show?.(); } catch { /* ignore */ } },
    hideControl: (c) => { try { rawOf(c).hide?.(); } catch { /* ignore */ } },
    addContextMenu: (target, menu) => callRaw('Map.addContextMenu', () => rawOf(target).addContextMenu(rawOf(menu))),
    removeContextMenu: (target, menu) => {
      const raw = rawOf(target);
      // SDK 的 ContextMenu.remove() 是裸的 this.P.parentNode.removeChild(this.P)，不判空 parentNode。
      // 地图 destroy 后容器已被清空，菜单 DOM 连 parentNode 都没了 —— 这时地图本身都不在了，
      // 没什么需要摘的，直接跳过，避免报成"能力不支持"的误导性警告。
      if (destroyedMaps.has(raw) || destroyedMaps.has(raw?.getMap?.())) return;
      callRaw('Map.removeContextMenu', () => raw.removeContextMenu(rawOf(menu)));
    },

    // ─────────────── 14. 覆盖物 ───────────────
    addOverlay: (map, o) => {
      callRaw('Map.addOverlay', () => rawMap(map).addOverlay(rawOf(o)));
      const raw = rawOf(o);
      if (raw?._config?.enableCollisionDetection) {
        collisionManagers.get(rawMap(map))?.register(raw);
      }
    },
    removeOverlay: (map, o) => {
      const raw = rawOf(o);
      collisionManagers.get(rawMap(map))?.unregister(raw);
      // 在 removeOverlay 前先关闭编辑：Circle/Polyline/Polygon 的编辑句柄
      // 在 overlay 被移除时若仍激活，会触发 "Cannot read properties of null"。
      try { raw?.disableEditing?.(); } catch { /* ignore */ }
      callRaw('Map.removeOverlay', () => rawMap(map).removeOverlay(raw));
    },
    clearOverlays: (map) => {
      collisionManagers.get(rawMap(map))?.clear();
      callRaw('Map.clearOverlays', () => rawMap(map).clearOverlays());
    },
    getOverlays: (map) => getRaw('Map.getOverlays', () => (rawMap(map).getOverlays() ?? []).map((o: any) => overlayHandle(o, inferOverlayType(o))), []),

    // Label 挂到 Marker：marker.setLabel 会把 label 定位到 marker 的 point，并随 marker 定位/拖拽跟随。
    setMarkerLabel: (marker, label) => callRaw('Marker.setLabel', () => rawOf(marker)?.setLabel?.(rawOf(label))),
    // SDK 没有官方「解除 label」API（setLabel(null) 会因 instanceof 检查被忽略）：
    // 兜底隐藏 label 实例并清掉 marker 内部引用，避免 label 组件卸载后残留在 marker 上。
    removeMarkerLabel: (marker, label) => {
      try {
        rawOf(label)?.hide?.();
        const m = rawOf(marker);
        if (m?._config && m._config.label === rawOf(label)) m._config.label = null;
        // 触发 marker 重绘，让清掉的 label 立即从画面消失
        try { m?.setPoint?.(m.getPosition?.() ?? m.point); } catch { /* ignore */ }
      } catch { /* ignore */ }
    },

    // ─────────────── 15. 图层 ───────────────
    addLayer: (map, l) => {
      if (isOverlayLikeLayer(l)) { callRaw('Map.addOverlay', () => rawMap(map).addOverlay(rawOf(l))); return; }
      const raw = rawMap(map);
      const rawLayer = unwrapTileWrapper(rawOf(l));
      // 正常 4.0 走 addLayer；若拿到的原生 Map 实例没有 addLayer（版本错配 / 被代理的实例），
      // 退回 3.0 风格的 addTileLayer / addOverlay，避免把「成员不存在」误报成能力不支持。
      if (typeof raw?.addLayer === 'function') {
        callRaw('Map.addLayer', () => raw.addLayer(rawLayer));
        return;
      }
      callRaw('Map.addLayer', () => {
        if (typeof raw?.addTileLayer === 'function') raw.addTileLayer(rawLayer);
        else if (typeof raw?.addOverlay === 'function') raw.addOverlay(rawLayer);
      });
    },
    removeLayer: (map, l) => {
      if (isOverlayLikeLayer(l)) { callRaw('Map.removeOverlay', () => rawMap(map).removeOverlay(rawOf(l))); return; }
      const raw = rawMap(map);
      const rawLayer = unwrapTileWrapper(rawOf(l));
      // CustomHtmlLayer（DOMLayer）在异步 layer 模块就绪前会把 setData 排进 _queryList，
      // 模块加载后再 replay。若实例在就绪前已被移除（StrictMode 双挂载 / 快速卸载），
      // _distory() 会把 config 置 null，replay 读到 null.config.coordinate 直接抛错。
      // 移除时丢弃待执行队列；图层实例本身不会被复用，无需保留。
      const customHtml = !!(rawLayer as any)?.isCustomHtmlLayer;
      const customOverlays: any[] = customHtml ? ((rawLayer as any).getCustomOverlays?.() ?? []) : [];
      if (customHtml && Array.isArray((rawLayer as any)._queryList)) {
        (rawLayer as any)._queryList.length = 0;
      }
      // DOM 覆盖物的 draw() 在 nextTick 模式下会 setTimeout 再读 div.style / 再 draw。
      // 图层销毁时 _distory() 会把 overlay.div 置 null，但已排队的定时器仍会执行，
      // 读到 null.style 直接抛错。移除后给这些 overlay 留一个安全落点（dummy div + no-op draw）。
      const neutralizeCustomOverlays = () => {
        for (const o of customOverlays) {
          if (!o) continue;
          if (!o.div) o.div = { style: {} };
          o.draw = () => {};
        }
      };
      if (typeof raw?.removeLayer === 'function') {
        try { raw.removeLayer(rawLayer); }
        catch (e) {
          // 地图销毁时序：React 卸载时 Map 的 cleanup 可能先于子图层 cleanup 执行，
          // SDK 销毁后内部 `_removeVisualLayer` 已不可用，此时 removeLayer 会抛
          // `this._removeVisualLayer is not a function`。地图都销毁了，无需再移除图层，
          // 直接跳过（也不要误报成「能力不支持」）。
          if (e instanceof TypeError && /_removeVisualLayer is not a function/.test(e.message)) {
            neutralizeCustomOverlays();
            return;
          }
          reportCallFailure('Map.removeLayer', version, behavior, e);
        }
        neutralizeCustomOverlays();
        return;
      }
      callRaw('Map.removeLayer', () => {
        if (typeof raw?.removeTileLayer === 'function') raw.removeTileLayer(rawLayer);
        else if (typeof raw?.removeOverlay === 'function') raw.removeOverlay(rawLayer);
      });
      neutralizeCustomOverlays();
    },
    addTileLayer: (map, l) => callRaw('Map.addTileLayer', () => rawMap(map).addTileLayer(rawOf(l))),
    removeTileLayer: (map, l) => callRaw('Map.removeTileLayer', () => rawMap(map).removeTileLayer(rawOf(l))),
    getTileLayer: (map, t) => {
      if (!capabilities.has('Map.getTileLayer')) { reportUnsupported('Map.getTileLayer', version, behavior); return null; }
      const r = rawMap(map).getTileLayer?.(t);
      return r ? layerHandle(r, 'tile') : null;
    },
    addGeoJSONLayer: (map, l) => callRaw('Map.addGeoJSONLayer', () => rawMap(map).addGeoJSONLayer(rawOf(l))),
    removeGeoJSONLayer: (map, l) => callRaw('Map.removeGeoJSONLayer', () => rawMap(map).removeGeoJSONLayer(rawOf(l))),
    addDistrictLayer: (map, l) => callRaw('Map.addDistrictLayer', () => rawMap(map).addDistrictLayer(rawOf(l))),
    removeDistrictLayer: (map, l) => callRaw('Map.removeDistrictLayer', () => rawMap(map).removeDistrictLayer(rawOf(l))),
    addNormalLayer: (map, l) => callRaw('Map.addNormalLayer', () => rawMap(map).addNormalLayer(rawOf(l))),
    removeNormalLayer: (map, l) => callRaw('Map.removeNormalLayer', () => rawMap(map).removeNormalLayer(rawOf(l))),
    setTrafficOn: (map) => callRaw('Map.setTrafficOn', () => rawMap(map).setTrafficOn()),
    setTrafficOff: (map) => callRaw('Map.setTrafficOff', () => rawMap(map).setTrafficOff()),
    showOverlayContainer: (map) => callRaw('Map.showOverlayContainer', () => rawMap(map).showOverlayContainer?.()),
    hideOverlayContainer: (map) => callRaw('Map.hideOverlayContainer', () => rawMap(map).hideOverlayContainer?.()),

    // ─────────────── 16. 信息窗口（v4 由 Marker 承载） ───────────────
    openInfoWindow: (target, iw, point) => {
      const t = rawOf(target);
      if (typeof t.openInfoWindow === 'function') {
        callRaw('Marker.openInfoWindow', () => t.openInfoWindow(rawOf(iw), point && toRawPoint(rawSDK, point)));
      } else {
        reportUnsupported('Marker.openInfoWindow', version, behavior);
      }
    },
    closeInfoWindow: (target) => callRaw('Map.closeInfoWindow', () => rawOf(target).closeInfoWindow?.()),
    openSimpleInfoWindow: (map, iw, point) => callRaw('Map.openSimpleInfoWindow', () => rawMap(map).openSimpleInfoWindow?.(rawOf(iw), toRawPoint(rawSDK, point))),
    closeSimpleInfoWindow: (map) => callRaw('Map.closeSimpleInfoWindow', () => rawMap(map).closeSimpleInfoWindow?.()),

    // ─────────────── 17. 样式 / 主题 ───────────────
    setMapStyle: (map, o) => callRaw('Map.setMapStyle', () => rawMap(map).setMapStyle(o)),
    setMapStyleV2: (map, o) => callRaw('Map.setMapStyleV2', () => rawMap(map).setMapStyleV2(o)),
    setTheme: (map, t, cv) => callRaw('Map.setTheme', () => rawMap(map).setTheme(t, cv)),
    setCopyrightOffset: (map, l, c) => callRaw('Map.setCopyrightOffset', () => rawMap(map).setCopyrightOffset(l, c)),
    setDefaultCursor: (map, c) => callRaw('Map.setDefaultCursor', () => rawMap(map).setDefaultCursor(c)),
    getDefaultCursor: (map) => getRaw('Map.getDefaultCursor', () => rawMap(map).getDefaultCursor?.() ?? '', ''),
    setDraggingCursor: (map, c) => callRaw('Map.setDraggingCursor', () => rawMap(map).setDraggingCursor(c)),
    getDraggingCursor: (map) => getRaw('Map.getDraggingCursor', () => rawMap(map).getDraggingCursor?.() ?? '', ''),
    setOverlayMoveCursor: (map, c) => callRaw('Map.setOverlayMoveCursor', () => rawMap(map).setOverlayMoveCursor?.(c)),

    // ─────────────── 18. 视角动画 ───────────────
    // pause/continue/cancel 在没有进行中的动画时会抛 TypeError（读 _viewAnimationController 为 undefined），
    // 这是 SDK 正常行为，不算"不支持"，静默吞掉即可。
    startViewAnimation: (map, a) => getRaw('Map.startViewAnimation', () => rawMap(map).startViewAnimation(a) ?? 0, 0),
    pauseViewAnimation: (map, a) => { try { rawMap(map).pauseViewAnimation?.(a); } catch { /* 无进行中动画 */ } },
    continueViewAnimation: (map, a) => { try { rawMap(map).continueViewAnimation?.(a); } catch { /* 无进行中动画 */ } },
    cancelViewAnimation: (map, a) => { try { rawMap(map).cancelViewAnimation?.(a); } catch { /* 无进行中动画 */ } },

    // ─────────────── 19. 截图 ───────────────
    getScreenshot: (map) => getRaw('Map.getScreenshot', () => rawMap(map).getScreenshot?.() ?? rawMap(map).getMapScreenshot?.() ?? '', ''),

    // ─────────────── 20. 地球模式 ───────────────
    isSupportEarth: (map) => getRaw('Map.isSupportEarth', () => rawMap(map).isSupportEarth?.() ?? false, false),
    getEarth: (map) => getRaw('Map.getEarth', () => rawMap(map).getEarth?.(), null),
    showEarthBoundary: (map) => callRaw('Map.showEarthBoundary', () => rawMap(map).showEarthBoundary?.()),
    hideEarthBoundary: (map) => callRaw('Map.hideEarthBoundary', () => rawMap(map).hideEarthBoundary?.()),
    setEarthMaxZoom: (map, z) => callRaw('Map.setEarthMaxZoom', () => rawMap(map).setEarthMaxZoom?.(z)),
    setEarthMinZoom: (map, z) => callRaw('Map.setEarthMinZoom', () => rawMap(map).setEarthMinZoom?.(z)),

    // ─────────────── 21. 室内 ───────────────
    showIndoor: (map, uid, floor) => callRaw('Map.showIndoor', () => rawMap(map).showIndoor?.(uid, floor)),
    setIndoor: (map, uid, floor) => callRaw('Map.setIndoor', () => rawMap(map).setIndoor?.(uid, floor)),
    getIndoorInfo: (map) => getRaw('Map.getIndoorInfo', () => rawMap(map).getIndoorInfo?.() ?? null, null),
    initIndoorLayer: (map, opts) => getRaw('Map.initIndoorLayer', () => rawMap(map).initIndoorLayer?.(opts), null),
    setNormalMapDisplay: (map, display) => callRaw('Map.setNormalMapDisplay', () => rawMap(map).setNormalMapDisplay?.(display)),
    getVectorContainer: (map) => getRaw('Map.getVectorContainer', () => rawMap(map).getVectorContainer?.(), null),

    // ─────────────── 22. 街景图层 ───────────────
    showStreetLayer: (map, s) => callRaw('Map.showStreetLayer', () => rawMap(map).showStreetLayer?.(s)),
    hideStreetLayer: (map) => callRaw('Map.hideStreetLayer', () => rawMap(map).hideStreetLayer?.()),
    isStreetLayerShow: (map) => getRaw('Map.isStreetLayerShow', () => rawMap(map).isStreetLayerShow?.() ?? false, false),
    showVectorStreetLayer: (map) => callRaw('Map.showVectorStreetLayer', () => rawMap(map).showVectorStreetLayer?.()),
    hideVectorStreetLayer: (map) => callRaw('Map.hideVectorStreetLayer', () => rawMap(map).hideVectorStreetLayer?.()),

    // ─────────────── 23. 语言 ───────────────
    getLanguage: (map) => getRaw('Map.getLanguage', () => rawMap(map).getLanguage?.() ?? '', ''),
    changeLanguage: (map, l) => callRaw('Map.changeLanguage', () => rawMap(map).changeLanguage?.(l)),
    enablePreferredLanguage: (map, l) => callRaw('Map.enablePreferredLanguage', () => rawMap(map).enablePreferredLanguage?.(l)),
    disablePreferredLanguage: (map) => callRaw('Map.disablePreferredLanguage', () => rawMap(map).disablePreferredLanguage?.()),

    // ─────────────── 24. 私有 / 焦点遮罩 / 自定义 HTML 图层 ───────────────
    setLock: (map, l) => callRaw('Map.setLock', () => rawMap(map).setLock?.(l)),
    setPrivateRegions: (map, r) => callRaw('Map.setPrivateRegions', () => rawMap(map).setPrivateRegions?.(r)),
    getPrivateRegions: (map) => getRaw('Map.getPrivateRegions', () => rawMap(map).getPrivateRegions?.() ?? [], []),
    setPrivateStatus: (map, s) => callRaw('Map.setPrivateStatus', () => rawMap(map).setPrivateStatus?.(s)),
    getPrivateStatus: (map) => getRaw('Map.getPrivateStatus', () => rawMap(map).getPrivateStatus?.() ?? false, false),
    setCustomArea: (map, c) => callRaw('Map.setCustomArea', () => {
      const cfg = (c ?? {}) as { area?: Point[]; [k: string]: unknown };
      // area 用普通经纬度传入，这里转成原生 Point（已是 Point 实例则原样返回）
      const rawCfg = Array.isArray(cfg.area) ? { ...cfg, area: toRawPoints(rawSDK, cfg.area) } : cfg;
      return rawMap(map).setCustomArea?.(rawCfg);
    }),
    addFocusMask: (map, m) => callRaw('Map.addFocusMask', () => rawMap(map).addFocusMask?.(m)),
    removeFocusMask: (map, m) => callRaw('Map.removeFocusMask', () => rawMap(map).removeFocusMask?.(m)),
    clearFocusMasks: (map) => callRaw('Map.clearFocusMasks', () => rawMap(map).clearFocusMasks?.()),
    addCustomHtmlLayer: (map, l) => callRaw('Map.addCustomHtmlLayer', () => rawMap(map).addCustomHtmlLayer?.(l)),
    removeCustomHtmlLayer: (map, l) => callRaw('Map.removeCustomHtmlLayer', () => rawMap(map).removeCustomHtmlLayer?.(l)),
    addParkingSpot: (map, l) => callRaw('Map.addParkingSpot', () => rawMap(map).addParkingSpot?.(l)),
    removeParkingSpot: (map, p) => callRaw('Map.removeParkingSpot', () => rawMap(map).removeParkingSpot?.(p)),

    // ─────────────── 25. 3.0-only（v4 不支持） ───────────────
    enableMapClick: () => reportUnsupported('Map.enableMapClick', version, behavior),
    disableMapClick: () => reportUnsupported('Map.disableMapClick', version, behavior),
    enable3DBuilding: () => reportUnsupported('Map.enable3DBuilding', version, behavior),
    disable3DBuilding: () => reportUnsupported('Map.disable3DBuilding', version, behavior),
    setPanorama: () => reportUnsupported('Map.setPanorama', version, behavior),
    getPanorama: () => unsupportedValue('Map.getPanorama', version, behavior, null),
    setCurrentCity: () => reportUnsupported('Map.setCurrentCity', version, behavior),
    highResolutionEnabled: (map) => getRaw('Map.highResolutionEnabled', () => rawMap(map).highResolutionEnabled?.() ?? false, false),
    addHotspot: (map, h) => { try { rawMap(map).addHotspot?.(rawOf(h)); } catch { /* ignore */ } },
    removeHotspot: (map, h) => { try { rawMap(map).removeHotspot?.(rawOf(h)); } catch { /* ignore */ } },
    clearHotspots: (map) => { try { rawMap(map).clearHotspots?.(); } catch { /* ignore */ } },

    // ─────────────── 26. Overlay 工厂 ───────────────
    createMarker: (p, o) => {
      // v3 SDK 可能检查 arguments.length：new Marker(point) vs new Marker(point, undefined) 走不同路径。
      // 必须确保无 opts 时只传 1 个参数。
      const raw = o as Record<string, unknown>;
      const ctorOpts: Record<string, unknown> = {};
      if (raw?.icon) ctorOpts.icon = toRawIcon(rawSDK, raw.icon);
      if (raw?.offset) ctorOpts.offset = toRawSize(rawSDK, raw.offset);
      // 以下选项 SDK 没有 setter 方法，只能在 constructor 设置
      if (typeof raw?.enableClicking === 'boolean') ctorOpts.enableClicking = raw.enableClicking;
      if (typeof raw?.raiseOnDrag === 'boolean') ctorOpts.raiseOnDrag = raw.raiseOnDrag;
      if (typeof raw?.draggingCursor === 'string') ctorOpts.draggingCursor = raw.draggingCursor;
      if (typeof raw?.enableCollisionDetection === 'boolean') ctorOpts.enableCollisionDetection = raw.enableCollisionDetection;
      if (typeof raw?.enableDraggingMap === 'boolean') ctorOpts.enableDraggingMap = raw.enableDraggingMap;
      if (typeof raw?.baseZIndex === 'number') ctorOpts.baseZIndex = raw.baseZIndex;
      if (typeof raw?.restrictDraggingArea === 'boolean') ctorOpts.restrictDraggingArea = raw.restrictDraggingArea;
      if (typeof raw?.anchor === 'number') ctorOpts.anchor = raw.anchor;
      // shadow @removed 4.0，v3 only；icon 类型转换同样适用
      if (raw?.shadow) ctorOpts.shadow = toRawIcon(rawSDK, raw.shadow);
      const hasOpts = Object.keys(ctorOpts).length > 0;
      const point = toRawPoint(rawSDK, p);
      return createOverlayFactory('Marker', () =>
        hasOpts ? new rawSDK.Marker(point, ctorOpts) : new rawSDK.Marker(point),
      'marker');
    },
    createLabel: (c, o) => {
      const raw = o as Record<string, unknown>;
      const ctorOpts: Record<string, unknown> = {};
      if (raw?.offset) ctorOpts.offset = toRawSize(rawSDK, raw.offset);
      if (raw?.position) ctorOpts.position = toRawPoint(rawSDK, raw.position as Point);
      if (typeof raw?.anchor === 'number') ctorOpts.anchor = raw.anchor;
      if (typeof raw?.enableMassClear === 'boolean') ctorOpts.enableMassClear = raw.enableMassClear;
      if (typeof raw?.enableClicking === 'boolean') ctorOpts.enableClicking = raw.enableClicking;
      if (typeof raw?.width === 'number' && raw.width > 0) ctorOpts.width = raw.width;
      // SDK 的 OverlayInternal.setConfig 对 styles 是「整体替换」而非合并，用户传 styles 会覆盖掉
      // Label 默认的 whiteSpace:'nowrap'（单行），导致文字变多行。这里在用户未显式指定 whiteSpace 时
      // 补回 nowrap，保持与原生 JSAPI 一致的单行显示（用户仍可显式传 whiteSpace:'normal' 换行）。
      if (raw?.styles && typeof raw.styles === 'object') {
        const s = raw.styles as Record<string, unknown>;
        ctorOpts.styles = ('whiteSpace' in s) ? s : { whiteSpace: 'nowrap', ...s };
      }
      const hasOpts = Object.keys(ctorOpts).length > 0;
      return createOverlayFactory('Label', () =>
        hasOpts ? new rawSDK.Label(c, ctorOpts) : new rawSDK.Label(c),
      'label');
    },
    createPolyline: (p, o) => {
      const raw = o as Record<string, unknown>;
      const ctorOpts: Record<string, unknown> = {};
      const strokeFields = ['strokeColor', 'strokeWeight', 'strokeOpacity', 'strokeStyle', 'strokeLineCap', 'strokeLineJoin'];
      for (const f of strokeFields) { if (raw?.[f] !== undefined) ctorOpts[f] = raw[f]; }
      if (typeof raw?.enableMassClear === 'boolean') ctorOpts.enableMassClear = raw.enableMassClear;
      if (typeof raw?.enableEditing === 'boolean') ctorOpts.enableEditing = raw.enableEditing;
      if (typeof raw?.enableClicking === 'boolean') ctorOpts.enableClicking = raw.enableClicking;
      if (typeof raw?.geodesic === 'boolean') ctorOpts.geodesic = raw.geodesic;
      if (typeof raw?.linkRight === 'boolean') ctorOpts.linkRight = raw.linkRight;
      if (typeof raw?.clip === 'boolean') ctorOpts.clip = raw.clip;
      if (typeof raw?.coordType === 'string') ctorOpts.coordType = raw.coordType;
      if (raw?.icons) ctorOpts.icons = (raw.icons as unknown[]).map(ic =>
        ic && typeof ic === 'object' && 'raw' in ic ? rawOf(ic as any) : ic,
      );
      if (raw?.dashArray) ctorOpts.dashArray = raw.dashArray;
      if (raw?.strokeTexture) ctorOpts.strokeTexture = raw.strokeTexture;
      if (typeof raw?.zIndex === 'number') ctorOpts.zIndex = raw.zIndex;
      applyEditNodeIcons(rawSDK, raw, ctorOpts);
      const hasOpts = Object.keys(ctorOpts).length > 0;
      return createOverlayFactory('Polyline', () =>
        hasOpts ? new rawSDK.Polyline(toRawPoints(rawSDK, p), ctorOpts) : new rawSDK.Polyline(toRawPoints(rawSDK, p)),
      'polyline');
    },
    createPolygon: (p, o) => {
      const raw = o as Record<string, unknown>;
      const ctorOpts: Record<string, unknown> = {};
      const fields = ['strokeColor', 'fillColor', 'strokeWeight', 'strokeOpacity', 'fillOpacity', 'strokeStyle', 'strokeLineCap', 'strokeLineJoin'];
      for (const f of fields) { if (raw?.[f] !== undefined) ctorOpts[f] = raw[f]; }
      if (typeof raw?.enableMassClear === 'boolean') ctorOpts.enableMassClear = raw.enableMassClear;
      if (typeof raw?.enableEditing === 'boolean') ctorOpts.enableEditing = raw.enableEditing;
      if (typeof raw?.enableClicking === 'boolean') ctorOpts.enableClicking = raw.enableClicking;
      if (typeof raw?.linkRight === 'boolean') ctorOpts.linkRight = raw.linkRight;
      if (typeof raw?.coordType === 'string') ctorOpts.coordType = raw.coordType;
      if (raw?.dashArray) ctorOpts.dashArray = raw.dashArray;
      if (typeof raw?.zIndex === 'number') ctorOpts.zIndex = raw.zIndex;
      applyEditNodeIcons(rawSDK, raw, ctorOpts);
      const hasOpts = Object.keys(ctorOpts).length > 0;
      // path 支持单坐标串 Point[] 或多坐标串 Point[][]（镂空/多环，对齐 JSAPI）
      const rawPath = toRawPathOrPaths(rawSDK, p as Point[] | Point[][]);
      return createOverlayFactory('Polygon', () =>
        hasOpts ? new rawSDK.Polygon(rawPath, ctorOpts) : new rawSDK.Polygon(rawPath),
      'polygon');
    },
    createCircle: (c, r, o) => {
      const raw = o as Record<string, unknown>;
      // enableEditing 不传给 constructor：SDK 在 constructor 阶段初始化编辑句柄时
      // 会访问内部 path 数组（Circle 没有 path，只有 center+radius），
      // 导致 "Cannot read properties of null (reading '0')"。
      // 改为创建后用 rAF 延迟调用 enableEditing()，此时 overlay 已 addOverlay 到地图。
      const wantEditing = raw?.enableEditing === true;
      const ctorOpts: Record<string, unknown> = {};
      const fields = ['strokeColor', 'fillColor', 'strokeWeight', 'strokeOpacity', 'fillOpacity', 'strokeStyle'];
      for (const f of fields) { if (raw?.[f] !== undefined) ctorOpts[f] = raw[f]; }
      if (typeof raw?.enableMassClear === 'boolean') ctorOpts.enableMassClear = raw.enableMassClear;
      if (typeof raw?.enableClicking === 'boolean') ctorOpts.enableClicking = raw.enableClicking;
      if (typeof raw?.coordType === 'string') ctorOpts.coordType = raw.coordType;
      if (raw?.dashArray) ctorOpts.dashArray = raw.dashArray;
      if (typeof raw?.zIndex === 'number') ctorOpts.zIndex = raw.zIndex;
      applyEditNodeIcons(rawSDK, raw, ctorOpts);
      const hasOpts = Object.keys(ctorOpts).length > 0;
      return createOverlayFactory('Circle', () => {
        const inst = hasOpts
          ? new rawSDK.Circle(toRawPoint(rawSDK, c), r, ctorOpts)
          : new rawSDK.Circle(toRawPoint(rawSDK, c), r);
        if (wantEditing) {
          const rafId = requestAnimationFrame(() => {
            try { inst.enableEditing?.(); } catch { /* ignore */ }
          });
          const origRemove = inst.remove?.bind(inst);
          if (origRemove) inst.remove = function () { cancelAnimationFrame(rafId); return origRemove(); };
        }
        return inst;
      }, 'circle');
    },
    createRectangle: (b, o) => {
      const raw = o as Record<string, unknown>;
      const ctorOpts: Record<string, unknown> = {};
      const fields = ['strokeColor', 'fillColor', 'strokeWeight', 'strokeOpacity', 'fillOpacity', 'strokeStyle'];
      for (const f of fields) { if (raw?.[f] !== undefined) ctorOpts[f] = raw[f]; }
      if (typeof raw?.enableMassClear === 'boolean') ctorOpts.enableMassClear = raw.enableMassClear;
      if (typeof raw?.enableClicking === 'boolean') ctorOpts.enableClicking = raw.enableClicking;
      if (typeof raw?.linkRight === 'boolean') ctorOpts.linkRight = raw.linkRight;
      if (typeof raw?.coordType === 'string') ctorOpts.coordType = raw.coordType;
      if (raw?.dashArray) ctorOpts.dashArray = raw.dashArray;
      if (typeof raw?.zIndex === 'number') ctorOpts.zIndex = raw.zIndex;
      applyEditNodeIcons(rawSDK, raw, ctorOpts);
      const hasOpts = Object.keys(ctorOpts).length > 0;
      return createOverlayFactory('Rectangle', () =>
        hasOpts
          ? new rawSDK.Rectangle(toRawBounds(rawSDK, b), ctorOpts)
          : new rawSDK.Rectangle(toRawBounds(rawSDK, b)),
      'rectangle');
    },
    createBezierCurve: (p, cp, o) => {
      const raw = o as Record<string, unknown>;
      // P2: controlPoints 兜底，防止漏传导致 SDK 抛错被误报为 unsupported
      const safeCp = Array.isArray(cp) ? cp : [];
      // P1: controlPoints 组数必须 >= path.length - 1，否则 SDK 内部索引越界
      const pathLen = Array.isArray(p) ? p.length : 0;
      if (safeCp.length < Math.max(0, pathLen - 1)) {
        // eslint-disable-next-line no-console
        console.warn(`[react-bmap] BezierCurve: controlPoints 需要 ${pathLen - 1} 组，实际 ${safeCp.length} 组，已自动补齐`);
        while (safeCp.length < pathLen - 1) safeCp.push([{ lng: 0, lat: 0 }]);
      }
      const ctorOpts: Record<string, unknown> = {};
      const fields = ['strokeColor', 'strokeWeight', 'strokeOpacity', 'strokeStyle'];
      for (const f of fields) { if (raw?.[f] !== undefined) ctorOpts[f] = raw[f]; }
      if (typeof raw?.enableMassClear === 'boolean') ctorOpts.enableMassClear = raw.enableMassClear;
      if (typeof raw?.enableClicking === 'boolean') ctorOpts.enableClicking = raw.enableClicking;
      if (typeof raw?.enableEditing === 'boolean') ctorOpts.enableEditing = raw.enableEditing;
      if (raw?.dashArray) ctorOpts.dashArray = raw.dashArray;
      if (typeof raw?.zIndex === 'number') ctorOpts.zIndex = raw.zIndex;
      applyEditNodeIcons(rawSDK, raw, ctorOpts);
      const hasOpts = Object.keys(ctorOpts).length > 0;
      // controlPoints 是第 2 个位置参数，opts 是第 3 个，顺序不能省
      return createOverlayFactory('BezierCurve', () =>
        hasOpts
          ? new rawSDK.BezierCurve(toRawPoints(rawSDK, p), toRawPointGroups(rawSDK, safeCp), ctorOpts)
          : new rawSDK.BezierCurve(toRawPoints(rawSDK, p), toRawPointGroups(rawSDK, safeCp)),
      'bezierCurve');
    },
    createPrism: (p, altitude, o) => {
      const raw = o as Record<string, unknown>;
      const ctorOpts: Record<string, unknown> = {};
      const fields = ['topFillColor', 'topFillOpacity', 'sideFillColor', 'sideFillOpacity'];
      for (const f of fields) { if (raw?.[f] !== undefined) ctorOpts[f] = raw[f]; }
      if (typeof raw?.enableMassClear === 'boolean') ctorOpts.enableMassClear = raw.enableMassClear;
      if (typeof raw?.enableClicking === 'boolean') ctorOpts.enableClicking = raw.enableClicking;
      if (typeof raw?.zIndex === 'number') ctorOpts.zIndex = raw.zIndex;
      const hasOpts = Object.keys(ctorOpts).length > 0;
      // altitude 是第 2 个位置参数，opts 是第 3 个，顺序不能省
      return createOverlayFactory('Prism', () =>
        hasOpts
          ? new rawSDK.Prism(toRawPathOrPaths(rawSDK, p), altitude, ctorOpts)
          : new rawSDK.Prism(toRawPathOrPaths(rawSDK, p), altitude),
      'prism');
    },
    createGroundOverlay: (b, o) => {
      const raw = o as Record<string, unknown>;
      const ctorOpts: Record<string, unknown> = {};
      if (typeof raw?.opacity === 'number') ctorOpts.opacity = raw.opacity;
      if (typeof raw?.enableMassClear === 'boolean') ctorOpts.enableMassClear = raw.enableMassClear;
      if (typeof raw?.enableClicking === 'boolean') ctorOpts.enableClicking = raw.enableClicking;
      // url 可以是图片/视频地址，也可以是 canvas 元素（type='canvas'）
      if (raw?.url !== undefined) {
        ctorOpts.url = raw.url;
        // v3 SDK 不识别 url，用 imageURL 作为 fallback
        if (typeof raw.url === 'string' && typeof raw.imageURL !== 'string') ctorOpts.imageURL = raw.url;
      }
      if (typeof raw?.displayOnMinLevel === 'number') ctorOpts.displayOnMinLevel = raw.displayOnMinLevel;
      if (typeof raw?.displayOnMaxLevel === 'number') ctorOpts.displayOnMaxLevel = raw.displayOnMaxLevel;
      if (typeof raw?.imageURL === 'string') ctorOpts.imageURL = raw.imageURL;
      if (typeof raw?.stretch === 'boolean') ctorOpts.stretch = raw.stretch;
      if (typeof raw?.type === 'string') ctorOpts.type = raw.type;
      if (typeof raw?.top === 'boolean') ctorOpts.top = raw.top;
      if (typeof raw?.isReDraw === 'boolean') ctorOpts.isReDraw = raw.isReDraw;
      if (typeof raw?.drawHook === 'function') ctorOpts.drawHook = raw.drawHook;
      // zIndex 不是 SDK 的 constructor 选项，只能通过 setZIndex 设置，故不放进 ctorOpts
      const hasOpts = Object.keys(ctorOpts).length > 0;
      return createOverlayFactory('GroundOverlay', () =>
        hasOpts
          ? new rawSDK.GroundOverlay(toRawBounds(rawSDK, b), ctorOpts)
          : new rawSDK.GroundOverlay(toRawBounds(rawSDK, b)),
      'groundOverlay');
    },
    createGroundPoint: (p, o) => {
      const raw = o as Record<string, unknown>;
      const ctorOpts: Record<string, unknown> = {};
      // GroundPointOptions 自身字段
      if (typeof raw?.url === 'string') ctorOpts.url = raw.url;
      if (raw?.size) ctorOpts.size = toRawSize(rawSDK, raw.size as Size);
      if (raw?.anchor) ctorOpts.anchor = toRawSize(rawSDK, raw.anchor as Size);
      if (typeof raw?.scale === 'number') ctorOpts.scale = raw.scale;
      if (typeof raw?.rotation === 'number') ctorOpts.rotation = raw.rotation;
      if (raw?.offset) ctorOpts.offset = toRawSize(rawSDK, raw.offset as Size);
      if (typeof raw?.level === 'number') ctorOpts.level = raw.level;
      // 继承自 GroundOverlayOptions 的字段
      if (typeof raw?.opacity === 'number') ctorOpts.opacity = raw.opacity;
      if (typeof raw?.enableMassClear === 'boolean') ctorOpts.enableMassClear = raw.enableMassClear;
      if (typeof raw?.enableClicking === 'boolean') ctorOpts.enableClicking = raw.enableClicking;
      if (typeof raw?.displayOnMinLevel === 'number') ctorOpts.displayOnMinLevel = raw.displayOnMinLevel;
      if (typeof raw?.displayOnMaxLevel === 'number') ctorOpts.displayOnMaxLevel = raw.displayOnMaxLevel;
      if (typeof raw?.imageURL === 'string') ctorOpts.imageURL = raw.imageURL;
      // type/top/isReDraw/drawHook 继承自 GroundOverlayOptions
      if (typeof raw?.type === 'string') ctorOpts.type = raw.type;
      if (typeof raw?.top === 'boolean') ctorOpts.top = raw.top;
      if (typeof raw?.isReDraw === 'boolean') ctorOpts.isReDraw = raw.isReDraw;
      if (typeof raw?.drawHook === 'function') ctorOpts.drawHook = raw.drawHook;
      // zIndex 不是 constructor 选项（见 GroundOverlayOptions 注释），跳过
      // Bug fix: SDK GroundPoint 构造函数直接读 options.size，不传 options 会崩溃
      return createOverlayFactory('GroundPoint', () =>
        new rawSDK.GroundPoint(toRawPoint(rawSDK, p), ctorOpts),
      'groundPoint');
    },
    createPointCollection: (p, o) => {
      const raw = o as Record<string, unknown>;
      const ctorOpts: Record<string, unknown> = {};
      if (raw?.shape !== undefined) ctorOpts.shape = raw.shape;
      if (typeof raw?.color === 'string') ctorOpts.color = raw.color;
      if (raw?.size !== undefined) ctorOpts.size = raw.size;
      const hasOpts = Object.keys(ctorOpts).length > 0;
      return createOverlayFactory('PointCollection', () =>
        hasOpts ? new rawSDK.PointCollection(toRawPoints(rawSDK, p), ctorOpts) : new rawSDK.PointCollection(toRawPoints(rawSDK, p)),
      'pointCollection');
    },
    createInfoWindow: (c, o) => {
      const raw = o as Record<string, unknown>;
      const ctorOpts: Record<string, unknown> = {};
      if (typeof raw?.width === 'number') ctorOpts.width = raw.width;
      if (typeof raw?.height === 'number') ctorOpts.height = raw.height;
      if (typeof raw?.maxWidth === 'number') ctorOpts.maxWidth = raw.maxWidth;
      if (raw?.offset) ctorOpts.offset = toRawSize(rawSDK, raw.offset as Size);
      if (typeof raw?.title === 'string') ctorOpts.title = raw.title;
      if (typeof raw?.enableAutoPan === 'boolean') ctorOpts.enableAutoPan = raw.enableAutoPan;
      if (typeof raw?.enableCloseOnClick === 'boolean') ctorOpts.enableCloseOnClick = raw.enableCloseOnClick;
      if (typeof raw?.enableMessage === 'boolean') ctorOpts.enableMessage = raw.enableMessage;
      if (typeof raw?.message === 'string') ctorOpts.message = raw.message;
      if (typeof raw?.maxContent === 'string') ctorOpts.maxContent = raw.maxContent;
      if (typeof raw?.enableMaximize === 'boolean') ctorOpts.enableMaximize = raw.enableMaximize;
      if (typeof raw?.enableSearchTool === 'boolean') ctorOpts.enableSearchTool = raw.enableSearchTool;
      const hasOpts = Object.keys(ctorOpts).length > 0;
      return createOverlayFactory('InfoWindow', () =>
        hasOpts ? new rawSDK.InfoWindow(c, ctorOpts) : new rawSDK.InfoWindow(c),
      'infoWindow');
    },
    createSymbol: (path, o) => {
      const raw = o as Record<string, unknown>;
      const ctorOpts: Record<string, unknown> = {};
      if (raw?.anchor) ctorOpts.anchor = toRawSize(rawSDK, raw.anchor as Size);
      if (typeof raw?.fillColor === 'string') ctorOpts.fillColor = raw.fillColor;
      if (typeof raw?.fillOpacity === 'number') ctorOpts.fillOpacity = raw.fillOpacity;
      if (typeof raw?.scale === 'number') ctorOpts.scale = raw.scale;
      if (typeof raw?.rotation === 'number') ctorOpts.rotation = raw.rotation;
      if (typeof raw?.strokeColor === 'string') ctorOpts.strokeColor = raw.strokeColor;
      if (typeof raw?.strokeOpacity === 'number') ctorOpts.strokeOpacity = raw.strokeOpacity;
      if (typeof raw?.strokeWeight === 'number') ctorOpts.strokeWeight = raw.strokeWeight;
      const hasOpts = Object.keys(ctorOpts).length > 0;
      return createOverlayFactory('Symbol', () =>
        hasOpts ? new rawSDK.Symbol(path, ctorOpts) : new rawSDK.Symbol(path),
      'symbol');
    },
    createIcon: (url, size, o) => {
      const raw = o as Record<string, unknown>;
  const isV3 = typeof (globalThis as { BMapGL?: unknown }).BMapGL === 'undefined';
      const ctorOpts: Record<string, unknown> = {};
      if (raw?.anchor) ctorOpts.anchor = toRawSize(rawSDK, raw.anchor as Size);
      // v3 的 imageOffset 用 CSS background-position 语义（负值=右移），v4 用正值=裁剪起点
      if (raw?.imageOffset) {
        const off = raw.imageOffset as Size;
        ctorOpts.imageOffset = isV3
          ? new rawSDK.Size(-off.width, -off.height)
          : toRawSize(rawSDK, off);
      }
      if (raw?.imageSize) ctorOpts.imageSize = toRawSize(rawSDK, raw.imageSize as Size);
      if (raw?.infoWindowAnchor) ctorOpts.infoWindowAnchor = toRawSize(rawSDK, raw.infoWindowAnchor as Size);
      if (typeof raw?.printImageUrl === 'string') ctorOpts.printImageUrl = raw.printImageUrl;
      if (raw?.srcset) ctorOpts.srcset = raw.srcset;
      const hasOpts = Object.keys(ctorOpts).length > 0;
      const imgSize = raw?.imageSize ? toRawSize(rawSDK, raw.imageSize as Size) : null;
      return createOverlayFactory('Icon', () => {
        const inst = hasOpts
          ? new rawSDK.Icon(url, new rawSDK.Size(size.width, size.height), ctorOpts)
          : new rawSDK.Icon(url, new rawSDK.Size(size.width, size.height));
        // v3 SDK 构造函数不接受 imageSize，需要额外调 setImageSize
        if (imgSize && typeof inst.setImageSize === 'function') inst.setImageSize(imgSize);
        return inst;
      }, 'icon');
    },
    createIconSequence: (sym, offset, repeat, fr) => createOverlayFactory('IconSequence', () => new rawSDK.IconSequence(sym ? rawOf(sym) : undefined, offset, repeat ?? '', fr), 'iconSequence'),
    createHotspot: (p, o) => {
      const raw = o as Record<string, unknown>;
      const ctorOpts: Record<string, unknown> = {};
      if (typeof raw?.text === 'string') ctorOpts.text = raw.text;
      if (Array.isArray(raw?.offsets)) ctorOpts.offsets = raw.offsets;
      if (raw?.userData !== undefined) ctorOpts.userData = raw.userData;
      if (typeof raw?.minZoom === 'number') ctorOpts.minZoom = raw.minZoom;
      if (typeof raw?.maxZoom === 'number') ctorOpts.maxZoom = raw.maxZoom;
      const hasOpts = Object.keys(ctorOpts).length > 0;
      return createOverlayFactory('Hotspot', () =>
        hasOpts ? new rawSDK.Hotspot(toRawPoint(rawSDK, p), ctorOpts) : new rawSDK.Hotspot(toRawPoint(rawSDK, p)),
      'hotspot');
    },
    createCustomOverlay: (domCreate, o) => {
      const raw = o as Record<string, unknown>;
      const ctorOpts: Record<string, unknown> = {};
      if (raw?.point) ctorOpts.point = toRawPoint(rawSDK, raw.point as Point);
      if (raw?.anchors) ctorOpts.anchors = raw.anchors;
      if (typeof raw?.offsetX === 'number') ctorOpts.offsetX = raw.offsetX;
      if (typeof raw?.offsetY === 'number') ctorOpts.offsetY = raw.offsetY;
      if (typeof raw?.rotation === 'number') ctorOpts.rotation = raw.rotation;
      if (typeof raw?.rotationInit === 'number') ctorOpts.rotationInit = raw.rotationInit;
      if (typeof raw?.minZoom === 'number') ctorOpts.minZoom = raw.minZoom;
      if (typeof raw?.maxZoom === 'number') ctorOpts.maxZoom = raw.maxZoom;
      if (raw?.properties !== undefined) ctorOpts.properties = raw.properties;
      if (typeof raw?.fixBottom === 'boolean') ctorOpts.fixBottom = raw.fixBottom;
      if (typeof raw?.useTranslate === 'boolean') ctorOpts.useTranslate = raw.useTranslate;
      if (typeof raw?.autoFollowHeadingChanged === 'boolean') ctorOpts.autoFollowHeadingChanged = raw.autoFollowHeadingChanged;
      if (typeof raw?.zIndex === 'number') ctorOpts.zIndex = raw.zIndex;
      if (typeof raw?.enableMassClear === 'boolean') ctorOpts.enableMassClear = raw.enableMassClear;
      if (typeof raw?.enableDraggingMap === 'boolean') ctorOpts.enableDraggingMap = raw.enableDraggingMap;
      return createOverlayFactory('CustomOverlay', () =>
        new rawSDK.CustomOverlay(domCreate ?? (() => document.createElement('div')), ctorOpts),
      'customOverlay');
    },
    createMarker3D: (p, height, o) => {
      const raw = o as Record<string, unknown>;
      const ctorOpts: Record<string, unknown> = {};
      if (typeof raw?.shape === 'number') ctorOpts.shape = raw.shape;
      if (typeof raw?.size === 'number') ctorOpts.size = raw.size;
      if (typeof raw?.fillColor === 'string') ctorOpts.fillColor = raw.fillColor;
      if (typeof raw?.fillOpacity === 'number') ctorOpts.fillOpacity = raw.fillOpacity;
      if (typeof raw?.enableMassClear === 'boolean') ctorOpts.enableMassClear = raw.enableMassClear;
      const hasOpts = Object.keys(ctorOpts).length > 0;
      return createOverlayFactory('Marker3D', () =>
        hasOpts
          ? new rawSDK.Marker3D(toRawPoint(rawSDK, p), height, ctorOpts)
          : new rawSDK.Marker3D(toRawPoint(rawSDK, p), height),
      'marker3d');
    },

    // ─────────────── 27. Overlay 属性 setter ───────────────
    setOverlayPosition: (ov, p) => {
      try {
        const r = rawOf(ov);
        // Circle 用 setCenter，GroundPoint 用 setPoint，其余用 setPosition
        if (ov.type === 'circle') r.setCenter?.(toRawPoint(rawSDK, p));
        else if (ov.type === 'groundPoint') r.setPoint?.(toRawPoint(rawSDK, p));
        else r.setPosition?.(toRawPoint(rawSDK, p));
      } catch { /* ignore */ }
    },
    setOverlayPath: (ov, path) => {
      try {
        const normalized = normalizeGeoJsonPath(path);
        // PointCollection 用 setPoints 而非 setPath
        if (ov.type === 'pointCollection') {
          rawOf(ov).setPoints?.(toRawPoints(rawSDK, normalized as Point[]));
          return;
        }
        if (isNestedPath(normalized)) {
          // 只有 Polygon 的 setPath 支持多坐标串（Point[][]，镂空/多环，对齐 JSAPI）。
          // 其余（如 Prism）无法用多坐标串更新，交由 ctorOnlyProps/key 重建处理。
          if (ov.type === 'polygon') rawOf(ov).setPath?.(toRawPointGroups(rawSDK, normalized));
          return;
        }
        rawOf(ov).setPath?.(toRawPoints(rawSDK, normalized as Point[]));
      } catch { /* ignore */ }
    },
    setOverlayOptions: (ov, options) => {
      const r = rawOf(ov);
      const o = options as Record<string, unknown>;
      warnUnhandledOverlayOptions(ov.type, o);
      try {
        if (typeof o.strokeColor === 'string') r.setStrokeColor?.(o.strokeColor);
        if (typeof o.strokeWeight === 'number') r.setStrokeWeight?.(o.strokeWeight);
        if (typeof o.strokeOpacity === 'number') r.setStrokeOpacity?.(o.strokeOpacity);
        if (typeof o.strokeStyle === 'string') r.setStrokeStyle?.(o.strokeStyle);
        if (o.enableEditing === true) r.enableEditing?.();
        else if (o.enableEditing === false && ov.type !== 'circle') r.disableEditing?.();
        if (typeof o.fillColor === 'string') r.setFillColor?.(o.fillColor);
        if (typeof o.fillOpacity === 'number') r.setFillOpacity?.(o.fillOpacity);
        // Prism 专属：顶面/侧面填充分开设置，空字符串表示无填充，所以用 typeof 判断而非真值判断
        if (typeof o.topFillColor === 'string') r.setTopFillColor?.(o.topFillColor);
        if (typeof o.topFillOpacity === 'number') r.setTopFillOpacity?.(o.topFillOpacity);
        if (typeof o.sideFillColor === 'string') r.setSideFillColor?.(o.sideFillColor);
        if (typeof o.sideFillOpacity === 'number') r.setSideFillOpacity?.(o.sideFillOpacity);
        if (typeof o.radius === 'number' && ov.type === 'circle') r.setRadius?.(o.radius);
        if (o.bounds && (ov.type === 'rectangle' || ov.type === 'groundOverlay')) r.setBounds?.(toRawBounds(rawSDK, o.bounds as Bounds));
        if (o.controlPoints && ov.type === 'bezierCurve') r.setControlPoints?.(toRawPointGroups(rawSDK, o.controlPoints as Point[][]));
        if (typeof o.altitude === 'number' && ov.type === 'prism') r.setAltitude?.(o.altitude);
        // GroundOverlay / GroundPoint 共有（按 type 收窄，避免命中其他同名属性）。
        // url 为 canvas 元素时没有对应 setter（SDK 的 setImage 只接受地址），
        // canvas 场景本来就应保持同一元素、靠 isReDraw + drawHook 每帧重采集内容，所以只处理字符串。
        // setImage 是 @since 4.0；v3 上为 undefined，此时靠 imageURL → setImageURL 生效。
        if (ov.type === 'groundOverlay' || ov.type === 'groundPoint') {
          if (typeof o.url === 'string') r.setImage?.(o.url);
          if (typeof o.imageURL === 'string') r.setImageURL?.(o.imageURL);
          else if (typeof o.url === 'string') r.setImageURL?.(o.url); // v3 fallback
          if (typeof o.displayOnMinLevel === 'number') r.setDisplayOnMinLevel?.(o.displayOnMinLevel);
          if (typeof o.displayOnMaxLevel === 'number') r.setDisplayOnMaxLevel?.(o.displayOnMaxLevel);
        }
        // GroundPoint 专属 setter：size/scale。anchor 是 Size（与 Marker 的 number 枚举不同）。
        if (ov.type === 'groundPoint') {
          if (o.size && typeof o.size === 'object') r.setSize?.(toRawSize(rawSDK, o.size as Size));
        }
        // GroundPoint / Symbol 共有：scale
        if (typeof o.scale === 'number' && (ov.type === 'groundPoint' || ov.type === 'symbol')) r.setScale?.(o.scale);
        // Symbol 专属：path 是 SVG path 字符串或符号常量（非 Point[]），走 setPath 而非 setOverlayPath
        if (ov.type === 'symbol' && o.path !== undefined) r.setPath?.(o.path);
        // Icon 专属 setter：url→setImageUrl, size→setSize, imageOffset/imageSize/infoWindowAnchor→各自 setter,
        // printImageUrl→setPrintImageUrl（@removed 4.0）, srcset→setImageSrcset（@since 4.0 @hide）
        if (ov.type === 'icon') {
          if (typeof o.url === 'string') r.setImageUrl?.(o.url);
          if (o.size && typeof o.size === 'object') r.setSize?.(toRawSize(rawSDK, o.size as Size));
          if (o.imageOffset && typeof o.imageOffset === 'object') r.setImageOffset?.(toRawSize(rawSDK, o.imageOffset as Size));
          if (o.imageSize && typeof o.imageSize === 'object') r.setImageSize?.(toRawSize(rawSDK, o.imageSize as Size));
          if (o.infoWindowAnchor && typeof o.infoWindowAnchor === 'object') r.setInfoWindowAnchor?.(toRawSize(rawSDK, o.infoWindowAnchor as Size));
          if (typeof o.printImageUrl === 'string') r.setPrintImageUrl?.(o.printImageUrl);
          if (o.srcset) r.setImageSrcset?.(o.srcset);
        }
        // PointCollection 专属：SDK 没有 setColor/setShape/setSize，只有 setStyles(opts) 批量设置。
        // shape/color/size 任一变化时收集当前值整体传给 setStyles。
        if (ov.type === 'pointCollection') {
          const styles: Record<string, unknown> = {};
          if (o.shape !== undefined) styles.shape = o.shape;
          if (typeof o.color === 'string') styles.color = o.color;
          if (o.size !== undefined) styles.size = o.size;
          if (Object.keys(styles).length > 0) r.setStyles?.(styles);
        }
        // rotation=0 在 v4 下安全，v3 下会导致命中区域塌缩（但影响较小，允许设置以支持重置）
        if (typeof o.rotation === 'number') r.setRotation?.(o.rotation);
        if (typeof o.title === 'string') r.setTitle?.(o.title);
        if (typeof o.content === 'string') r.setContent?.(o.content);
        // Hotspot 专属：setText / setUserData（@removed 4.0，仅 v3）
        if (ov.type === 'hotspot') {
          if (typeof o.text === 'string') r.setText?.(o.text);
          if (o.userData !== undefined) r.setUserData?.(o.userData);
        }
        // CustomOverlay 专属（@since 4.0）：setPoint / setRotationOrigin / setProperties
        if (ov.type === 'customOverlay') {
          if (o.point) r.setPoint?.(toRawPoint(rawSDK, o.point as Point));
          if (typeof o.rotationInit === 'number') r.setRotationOrigin?.(o.rotationInit);
          if (o.properties !== undefined) r.setProperties?.(o.properties);
        }
        // Marker3D 专属 setter（shape/size 无 setter，走 ctorOnlyProps 重建）
        if (ov.type === 'marker3d') {
          if (typeof o.height === 'number') r.setHeight?.(o.height);
          if (typeof o.fillColor === 'string') r.setFillColor?.(o.fillColor);
          if (typeof o.fillOpacity === 'number') r.setFillOpacity?.(o.fillOpacity);
        }
        // Label 专属
        if (o.styles && typeof o.styles === 'object') r.setStyles?.(o.styles);
        if (typeof o.opacity === 'number') {
          if (ov.type === 'marker' && typeof r.setOptions === 'function') r.setOptions({ opacity: o.opacity });
          else r.setOpacity?.(o.opacity);
        }
        if (o.icon !== undefined) r.setIcon?.(toRawIcon(rawSDK, o.icon));
        // Marker/Label 的 anchor 是 ControlAnchor 枚举（number）；GroundPoint/Symbol/Icon 的 anchor 是 Size
        if (typeof o.anchor === 'number') r.setAnchor?.(o.anchor);
        else if (o.anchor && typeof o.anchor === 'object' && (ov.type === 'groundPoint' || ov.type === 'symbol' || ov.type === 'icon')) r.setAnchor?.(toRawSize(rawSDK, o.anchor as Size));
        // SDK Marker 默认不可拖拽，必须主动调 enable/disable 控制。
        // undefined 时不干预（用 SDK 默认行为，即不可拖拽）。
        if (o.enableDragging === true) r.enableDragging?.();
        else if (o.enableDragging === false) r.disableDragging?.();
        if (o.enableMassClear === true) r.enableMassClear?.();
        else if (o.enableMassClear === false) r.disableMassClear?.();
        if (typeof o.zIndex === 'number') r.setZIndex?.(o.zIndex);
        if (o.offset) r.setOffset?.(toRawSize(rawSDK, o.offset));
        // Marker v4+ 专属 setter
        if (typeof o.color === 'string' && ov.type === 'marker') r.setColor?.(o.color);
        if (typeof o.rank === 'number' && ov.type === 'marker') { r.setRank?.(o.rank); overlayToCM.get(r)?.schedule(); }
        if (typeof o.rotationOrigin === 'number' && ov.type === 'marker') r.setRotationOrigin?.(o.rotationOrigin);
      } catch { /* ignore */ }
    },

    // ─────────────── 27b. Overlay 默认值快照 / 还原 ───────────────
    // prop 从有值变回 undefined 时，框架需要「SDK 默认值」才能真正复原。SDK 没有 unset 语义，
    // 唯一可靠来源是实例自己的 getter：挂载后先读一份，之后按需写回。
    snapshotOverlayOptions: (ov, keys) => {
      const out: Record<string, unknown> = {};
      const r = rawOf(ov);
      if (!r) return out;
      for (const k of keys) {
        const { get, set } = optionAccessor(k);
        // setter 不存在就不必记 —— 记了也写不回去，只会让上层误判为「已还原」
        if (typeof r[get] !== 'function' || typeof r[set] !== 'function') continue;
        try {
          const v = r[get]();
          if (v !== undefined && v !== null) out[k] = v;
        } catch { /* getter 抛错等同于读不到 */ }
      }
      return out;
    },
    restoreOverlayOptions: (ov, snapshot) => {
      const failed: string[] = [];
      const r = rawOf(ov);
      for (const [k, v] of Object.entries(snapshot)) {
        const { set } = optionAccessor(k);
        if (!r || typeof r[set] !== 'function') { failed.push(k); continue; }
        // 快照里存的已经是 SDK 原始对象，不能再过 toRawXxx 转换
        try { r[set](v); } catch { failed.push(k); }
      }
      return failed;
    },

    // ─────────────── 27c. Overlay 可见性 / PlaceDetail ───────────────
    showOverlay: (ov) => {
      const raw = rawOf(ov);
      const s = collisionState.get(raw);
      if (s) { s.userVisible = true; if (s.hidden) return; }
      try { raw.show?.(); } catch { /* ignore */ }
      const c = raw?.getContainer?.() ?? raw?._container;
      if (c) c.style.display = '';
    },
    hideOverlay: (ov) => {
      const raw = rawOf(ov);
      const s = collisionState.get(raw);
      if (s) s.userVisible = false;
      try { raw.hide?.(); } catch { /* ignore */ }
      const c = raw?.getContainer?.() ?? raw?._container;
      if (c) c.style.display = 'none';
    },
    openPlaceDetail: (marker, pd) => callRaw('Marker.openPlaceDetail', () => rawOf(marker).openPlaceDetail?.(rawOf(pd))),
    closePlaceDetail: (marker) => { try { rawOf(marker).closePlaceDetail?.(); } catch { /* ignore */ } },

    // ─────────────── 28. Control 工厂 ───────────────
    createNavigationControl: (o) => createControlFactory('NavigationControl', () => new rawSDK.NavigationControl(toRawControlOptions(rawSDK, o)), 'navigation'),
    createNavigationControl3D: (o) => createControlFactory('NavigationControl3D', () => new rawSDK.NavigationControl3D(toRawControlOptions(rawSDK, o)), 'navigation3D'),
    createScaleControl: (o) => createControlFactory('ScaleControl', () => new rawSDK.ScaleControl(toRawControlOptions(rawSDK, o)), 'scale'),
    createOverviewMapControl: (o) => createControlFactory('OverviewMapControl', () => new rawSDK.OverviewMapControl(toRawControlOptions(rawSDK, o)), 'overview'),
    createMapTypeControl: (o) => createControlFactory('MapTypeControl', () => new rawSDK.MapTypeControl(toRawControlOptions(rawSDK, o)), 'mapType'),
    createCopyrightControl: (o) => createControlFactory('CopyrightControl', () => { const c = new rawSDK.CopyrightControl(toRawControlOptions(rawSDK, o)); applyCopyrights(rawSDK, c, (o as any)?.copyrights); return c; }, 'copyright'),
    createGeolocationControl: (o) => createControlFactory('GeolocationControl', () => new rawSDK.GeolocationControl(toRawControlOptions(rawSDK, o)), 'geolocation'),
    createPanoramaControl: () => createControlFactory('PanoramaControl', () => new rawSDK.PanoramaControl(), 'panorama'),
    createZoomControl: (o) => createControlFactory('ZoomControl', () => new rawSDK.ZoomControl(toRawControlOptions(rawSDK, o)), 'zoom'),
    createCityListControl: (o) => createControlFactory('CityListControl', () => new rawSDK.CityListControl(toRawControlOptions(rawSDK, o)), 'cityList'),
    createLocationControl: (o) => createControlFactory('GeolocationControl', () => new rawSDK.GeolocationControl(toRawControlOptions(rawSDK, o)), 'geolocation'),
    createLogoControl: (o) => createControlFactory('LogoControl', () => new rawSDK.LogoControl(toRawControlOptions(rawSDK, o)), 'logo'),
    createControl: (o) => createControlFactory('Control', () => { const c = new rawSDK.Control(); Object.assign(c, toRawControlOptions(rawSDK, o)); return c; }, 'custom'),
    createCustomControl: (domCreate, o) => createControlFactory('Control', () => {
      // 动态继承 BMap.Control，重写 initialize：SDK 在 map.addControl() 时通过内部
      // _i() 调用它——_i() 会先执行 initialize() 拿到 DOM 并赋给 this._container，
      // *之后* 才用 `this._opts = this._opts || {printable:false}` 兜底初始化 _opts，
      // 再调用 _setPosition()（内部即 this.setAnchor(this._opts.anchor)）。
      //
      // 所以 anchor/offset 不能在 initialize() 内部调用 setAnchor/setOffset——此刻
      // _opts 还是 undefined，setAnchor 内部访问 this._opts.offset 会直接抛错。
      // 必须把 _opts 的初始化提前到 initialize() 里、_i() 兜底赋值之前，这样 _i()
      // 自带的 _setPosition() 会用到我们预置的 anchor，再显式补一次 setOffset
      // （_setPosition 只处理 anchor，不处理 offset）。
      //
      // defaultAnchor/defaultOffset 必须显式设置：Control.d.ts 明确要求"自定义控件时
      // 需提供此属性"，原生 setAnchor 内部用 `this._opts.offset || this.defaultOffset`
      // 兜底——不传 offset 时若 defaultOffset 也是 undefined，会读 undefined.width 报错。
      const opts = toRawControlOptions(rawSDK, o);
      class CustomControlImpl extends rawSDK.Control {
        defaultAnchor = 0; // BMAP_ANCHOR_TOP_LEFT
        defaultOffset = new rawSDK.Size(0, 0);
        initialize(map: BMap.Map) {
          const div = domCreate();
          map.getContainer().appendChild(div);
          this._opts = { printable: false, anchor: opts.anchor };
          if (opts.offset !== undefined) this.setOffset(opts.offset);
          return div;
        }
      }
      const c = new CustomControlImpl();
      return c;
    }, 'custom'),

    // ─────────────── 29. Layer 工厂 ───────────────
    createTileLayer: (o) => createLayerFactory('TileLayer', () => new rawSDK.TileLayer(o), 'tile'),
    createNormalLayer: (o) => createLayerFactory('NormalLayer', () => new rawSDK.NormalLayer(o), 'normal'),
    createGeoJSONLayer: (o) => {
      const opts = o as Record<string, unknown>;
      const layerName = (opts?.layerName as string) || 'react-bmap-geojson';
      return createLayerFactory('GeoJSONLayer', () => new rawSDK.GeoJSONLayer(layerName, opts), 'geojson');
    },
    createDistrictLayer: (o) => createLayerFactory('DistrictLayer', () => new rawSDK.DistrictLayer(o), 'district'),
    createTrafficLayer: (o) => createLayerFactory('TrafficLayer', () => new rawSDK.TrafficLayer(o), 'traffic'),
    createCustomLayer: (o) => createLayerFactory('CustomLayer', () => new rawSDK.CustomLayer(o), 'custom'),
    createCanvasLayer: (o) => createLayerFactory('CanvasLayer', () => new rawSDK.CanvasLayer(o), 'canvas'),

    // 高级图层（4.0+）
    createRasterTileLayer: (o) => createLayerFactory('RasterTileLayer', () => new rawSDK.RasterTileLayer(o), 'tile'),
    createWMSLayer: (o) => createLayerFactory('WMSLayer', () => new rawSDK.WMSLayer(o), 'tile'),
    createWMTSLayer: (o) => createLayerFactory('WMTSLayer', () => new rawSDK.WMTSLayer(o), 'tile'),
    createXYZLayer: (o) => createLayerFactory('XYZLayer', () => new rawSDK.XYZLayer(o), 'tile'),
    createMVTLayer: (o) => createLayerFactory('MVTLayer', () => new rawSDK.MVTLayer(o), 'tile'),
    createFeatureLayer: (o) => createLayerFactory('FeatureLayer', () => new rawSDK.FeatureLayer(o), 'custom'),
    createFillLayer: (o) => createLayerFactory('FillLayer', () => new rawSDK.FillLayer(o), 'custom'),
    createDOMLayer: (o) => createLayerFactory('DOMLayer', () => {
      // DOMLayer 构造函数签名: (createDOM: Function, opts?: DOMLayerOptions)
      const createDOM = (o as any)?.createDOM;
      if (!createDOM) throw new Error('DOMLayer requires createDOM function');
      const { createDOM: _cd, ...opts } = o as any;
      return new rawSDK.DOMLayer(createDOM, opts);
    }, 'custom'),
    createPointIconLayer: (o) => createLayerFactory('PointIconLayer', () => new rawSDK.PointIconLayer(o), 'custom'),
    createPointShapeLayer: (o) => createLayerFactory('PointShapeLayer', () => new rawSDK.PointShapeLayer(o), 'custom'),
    createPanoramaCoverageLayer: (o) => createLayerFactory('PanoramaCoverageLayer', () => new rawSDK.PanoramaCoverageLayer(o), 'custom'),
    createLineLayer: (o) => createLayerFactory('LineLayer', () => new rawSDK.LineLayer(o), 'custom'),
    createPixelLayer: (o) => createLayerFactory('PixelLayer', () => new rawSDK.PixelLayer(o), 'custom'),
    createBaiduLayer: (o) => createLayerFactory('BaiduLayer', () => new rawSDK.BaiduLayer(o), 'custom'),
    createThreeLayer: (o) => createLayerFactory('ThreeLayer', () => new rawSDK.ThreeLayer(o), 'custom'),

    // 数据可视化图层（4.0+ Visualization；@baidumap/jsapi-v4-types >=4.0.6 已声明）
    createHeatmap: (o) => createLayerFactory('HeatmapLayer', () => new rawSDK.Heatmap(o), 'custom'),
    createClusterLayer: (o) => createLayerFactory('ClusterLayer', () => new rawSDK.ClusterLayer(o), 'custom'),
    createPointLayer: (o) => createLayerFactory('PointLayer', () => new rawSDK.PointLayer(o), 'custom'),
    createPolylineLayer: (o) => createLayerFactory('PolylineLayer', () => new rawSDK.PolylineLayer(o), 'custom'),
    createPolygonLayer: (o) => createLayerFactory('PolygonLayer', () => new rawSDK.PolygonLayer(o), 'custom'),
    createTextLayer: (o) => createLayerFactory('TextLayer', () => new rawSDK.TextLayer(o), 'custom'),
    // 特效图层（4.0+ Visualization）
    createBarLayer: (o) => createLayerFactory('BarLayer', () => new rawSDK.BarLayer(o), 'custom'),
    createFlyLineLayer: (o) => createLayerFactory('FlyLineLayer', () => new rawSDK.FlyLineLayer(o), 'custom'),
    createTrackLine: (o) => createLayerFactory('TrackLine', () => new rawSDK.TrackLine(o), 'custom'),
    // 外部库接入图层（4.0+ Visualization：deck.gl / three.js / 自写 WebGL）
    createDeckglLayer: (o) => createLayerFactory('DeckglLayer', () => new rawSDK.DeckglLayer(o), 'custom'),
    createThreejsLayer: (o) => createLayerFactory('ThreejsLayer', () => new rawSDK.ThreejsLayer(o), 'custom'),
    createWebGLCustomLayer: (o) => createLayerFactory('WebGLCustomLayer', () => new rawSDK.WebGLCustomLayer(o), 'custom'),

    // 数据实体（4.0+）：MVTLayer 等图层的数据单元，不是图层/覆盖物；kind 不适用，
    // 复用 OverlayHandle 形态（{__brand, raw}）承载。SDK 全局没有 Entity 时返回 null 并告警。
    createEntity: (id, layerName, properties) => {
      const EntityCtor = rawSDK.Entity;
      if (typeof EntityCtor !== 'function') { debugWarn('Entity'); return null; }
      try {
        const entity = new EntityCtor(id, layerName);
        if (properties !== undefined) entity.properties = properties;
        return overlayHandle(entity, 'entity');
      } catch (e) { reportCallFailure('Entity', version, behavior, e); return null; }
    },

    // ─────────────── 30. ContextMenu ───────────────
    createContextMenu: (o) => createOverlayFactory('ContextMenu', () => new rawSDK.ContextMenu(o), 'contextMenu'),
    createMenuItem: (text, cb, o) => createOverlayFactory('MenuItem', () => new rawSDK.MenuItem(text, cb, o), 'menuItem'),
    addMenuItem: (menu, item, idx) => { try { rawOf(menu).addItem?.(rawOf(item), idx); } catch { /* ignore */ } },
    removeMenuItem: (menu, item) => { try { rawOf(menu).removeItem?.(rawOf(item)); } catch { /* ignore */ } },

    // ─────────────── 31. Panorama ───────────────
    createPanorama: (container, o) => {
      if (!capabilities.has('Panorama')) { reportUnsupported('Panorama', version, behavior); return null; }
      try { return mapHandle(new rawSDK.Panorama(container, o)); }
      catch (e) { reportCallFailure('Panorama', version, behavior, e); return null; }
    },
    createPanoramaLabel: (o) => {
      const opts = o as Record<string, unknown>;
      const content = (opts?.content as string) || '';
      const labelOpts: Record<string, unknown> = {};
      if (opts?.position) labelOpts.position = toRawPoint(rawSDK, opts.position as Point);
      if (typeof opts?.altitude === 'number') labelOpts.altitude = opts.altitude;
      if (typeof opts?.displayDistance === 'boolean') labelOpts.displayDistance = opts.displayDistance;
      if (opts?.customStyle) labelOpts.customStyle = opts.customStyle;
      return createOverlayFactory('PanoramaLabel', () => new rawSDK.PanoramaLabel(content, labelOpts), 'panoramaLabel');
    },
    destroyPanorama: (handle) => { try { rawOf(handle).destroy?.(); } catch { /* ignore */ } },

    // ─────────────── 32. 服务工厂 ───────────────
    createLocalSearch: (loc, o) => createServiceFactory('LocalSearch', () => new rawSDK.LocalSearch(unwrapHandle(loc), o)),
    createGeocoder: () => createServiceFactory('Geocoder', () => new rawSDK.Geocoder()),
    createDrivingRoute: (o) => createServiceFactory('DrivingRoute', () => new rawSDK.DrivingRoute((o as any)?.location, o)),
    createWalkingRoute: (o) => createServiceFactory('WalkingRoute', () => new rawSDK.WalkingRoute((o as any)?.location, o)),
    createRidingRoute: (o) => createServiceFactory('RidingRoute', () => new rawSDK.RidingRoute((o as any)?.location, o)),
    createEBikeRoute: (o) => createServiceFactory('EBikeRoute', () => new rawSDK.EBikeRoute((o as any)?.location, o)),
    createTransitRoute: (o) => createServiceFactory('TransitRoute', () => new rawSDK.TransitRoute((o as any)?.location, o)),
    createBusLineSearch: (o) => createServiceFactory('BusLineSearch', () => new rawSDK.BusLineSearch((o as any)?.location, o)),
    createAutocomplete: (o) => createServiceFactory('Autocomplete', () => new rawSDK.Autocomplete(o)),
    createBoundary: () => createServiceFactory('Boundary', () => new rawSDK.Boundary()),
    createGeolocation: (o) => createServiceFactory('Geolocation', () => new rawSDK.Geolocation(o)),
    createLocalCity: (o) => createServiceFactory('LocalCity', () => new rawSDK.LocalCity(o)),
    createPlaceDetail: (o) => createServiceFactory('PlaceDetail', () => {
      const container = (o as any)?.container ?? document.createElement('div');
      const rawMap = (o as any)?.map;
      const opts: Record<string, unknown> = { ...(o as Record<string, unknown>), map: rawMap };
      return new rawSDK.PlaceDetail(container, opts);
    }),
    createConvertor: () => createServiceFactory('Convertor', () => new rawSDK.Convertor()),
    createPanoramaService: () => createServiceFactory('PanoramaService', () => new rawSDK.PanoramaService()),
    createTruckRoute: (o) => createServiceFactory('TruckRoute', () => {
      if (!rawSDK.TruckRoute) throw new Error('TruckRoute not exposed in runtime SDK');
      return new rawSDK.TruckRoute((o as any)?.location, o);
    }),

    searchService(service, query, callbacks) {
      const raw = rawOf(service);
      if (!raw) return () => {};
      let cancelled = false;
      const safeCb = <T,>(fn?: (data: T) => void) => (data: T) => { if (!cancelled) fn?.(data); };
      if (typeof raw.setSearchCompleteCallback === 'function') raw.setSearchCompleteCallback(safeCb(callbacks.onSuccess));
      else if (typeof raw.setSearchComplete === 'function') raw.setSearchComplete(safeCb(callbacks.onSuccess));
      try { raw.search?.(query); } catch (err) { (safeCb(callbacks.onError as any))(err as Error); }
      return () => { cancelled = true; };
    },
    getServiceResults(service) {
      const raw = rawOf(service);
      if (!raw || typeof raw.getResults !== 'function') return null;
      return raw.getResults();
    },

    // ─────────────── 33. 事件 ───────────────
    addEventListener(target, type, handler) {
      const raw = rawOf(target);
      raw.addEventListener?.(type, handler);
      return () => raw.removeEventListener?.(type, handler);
    },
    removeEventListener(target, type, handler) {
      rawOf(target).removeEventListener?.(type, handler);
    },
  };
}

function inferOverlayType(raw: any): string {
  return (raw?.constructor?.name ?? 'unknown').toLowerCase();
}
