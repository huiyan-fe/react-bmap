/**
 * 通用组件工厂 — 消除 Overlay / Control / Layer 组件的重复代码。
 *
 * 每个具体组件只需声明：
 * - 工厂方法（driver.createXxx）
 * - 哪个 prop 是 position（→ setOverlayPosition）
 * - 哪个 prop 是 path（→ setOverlayPath）
 * - 哪些 props 是 options（→ setOverlayOptions）
 *
 * 工厂内部统一处理：mount→create→add、unmount→remove、props change→setter。
 */
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ComponentType, MutableRefObject, ReactNode } from 'react';
import { useMapContext } from '../context/MapContext';
import { useOverlayTarget, OverlayTargetContext } from '../context/OverlayTargetContext';
import type { OverlayTargetStore } from '../context/OverlayTargetContext';
import { stableStringify } from '../utils/stableStringify';
import { pointEquals, pointPathEquals } from '../utils/pointEquals';
import { createPropsComparator } from './propsComparator';
import { useLayerData } from './useLayerData';
import { devWarn } from './debugWarn';
import type { BMapDriver } from '../drivers/types';
import type {
  ControlHandle,
  LayerHandle,
  MapHandle,
  OverlayHandle,
  Point,
} from '../types';

// ─────────────── Overlay 组件工厂 ───────────────

export interface OverlayComponentConfig<P> {
  /** 工厂方法：用 driver 创建 overlay */
  factory: (driver: BMapDriver, props: P) => OverlayHandle | null;
  /** position 属性名（变化时调 setOverlayPosition） */
  positionProp?: keyof P & string;
  /** path 属性名（变化时调 setOverlayPath） */
  pathProp?: keyof P & string;
  /** options 属性名列表（变化时调 setOverlayOptions） */
  optionProps?: Array<keyof P & string>;
  /**
   * 只能在 constructor 设置的 props（SDK 无对应 setter 方法）。
   * 这些 props 变化时框架自动重建 overlay 实例（cleanup → create），用户无需手写 key。
   */
  ctorOnlyProps?: Array<keyof P & string>;
  /** 是否支持 children 嵌套（如 Marker 嵌 InfoWindow） */
  supportsChildren?: boolean;
  /**
   * children 嵌套时提供给子组件的 target 类型（默认 'overlay'）。
   * Marker 设为 'marker'，好让 Label 子元素（attachToMarkerAsLabel）识别父级并走 setLabel。
   */
  childTargetType?: OverlayTargetStore['type'];
  /**
   * 作为 Marker 子元素时，通过 marker.setLabel 挂载（随 marker 定位/拖拽跟随），
   * 而非 map.addOverlay。仅 Label 使用；不在 Marker 内时按普通 overlay 挂到地图。
   */
  attachToMarkerAsLabel?: boolean;
  /** overlay 级事件订阅（SDK 事件 → prop 回调） */
  events?: Array<{ sdk: string; prop: keyof P & string }>;
  /** 组件显示名（用于 React DevTools） */
  displayName?: string;
  /**
   * 值对象模式：跳过 addOverlay/removeOverlay。
   * 用于 Symbol/Icon/IconSequence 等不是 Overlay 的值对象。
   * 组件仍然创建 SDK 实例并管理 setter，但不自动加到地图。
   * 用户通过 ref 或 hooks 拿到 handle 传给父组件（如 Marker icon）。
   */
  skipMount?: boolean;
}

export function createOverlayComponent<P extends { children?: ReactNode }>(
  config: OverlayComponentConfig<P>,
) {
  type InnerProps = P & { __latest: MutableRefObject<P> };
  const Inner = function OverlayComponentInner(props: InnerProps) {
    const { map, driver } = useMapContext();
    const target = useOverlayTarget();
    const ref = useRef<OverlayHandle | null>(null);
    // 挂载时从 SDK 实例读到的 option 默认值，prop 变回 undefined 时用它还原
    const optionBaselineRef = useRef<Record<string, unknown>>({});
    // 创建时已带入的 path / position：运行时 effect 首帧跳过，避免重复下发
    const appliedPathRef = useRef<unknown>(null);
    const appliedPositionRef = useRef<unknown>(null);
    // Outer 每次 render 都会写入最新 props：即使 memo 命中、本组件不 render，
    // 事件回调依然能读到最新闭包。
    const propsRef = props.__latest;

    // ─── OverlayTargetContext store ───
    // 用 ref 持有当前 handle + 订阅者列表，store 对象身份永远稳定（只创建一次）。
    // 子组件通过 useSyncExternalStore 订阅；本组件 effect 写入 ref 后立即通知，
    // React 在同一 commit 周期内同步触发订阅者重渲染，避免旧实现里 useState 二次渲染导致的时序错位。
    const targetRef = useRef<OverlayHandle | null>(null);
    const listenersRef = useRef<Set<() => void>>(new Set());
    const store = useMemo<OverlayTargetStore>(() => ({
      type: config.childTargetType ?? 'overlay',
      subscribe: (cb: () => void) => {
        listenersRef.current.add(cb);
        return () => { listenersRef.current.delete(cb); };
      },
      getTarget: () => targetRef.current,
    }), []);
    const notify = () => listenersRef.current.forEach(cb => cb());

    // Marker3D 的延迟重建会把 ref.current 换成新实例。事件订阅 effect 的 deps 里
    // 没有实例身份，必须显式 bump 一个版本号让它重新订阅，否则监听器留在已被移除的旧实例上。
    const [instanceVersion, setInstanceVersion] = useState(0);

    // ─── ctorOnlyProps: 计算 ctorKey，变化时触发创建 effect 重建 overlay ───
    // 用 useMemo 缓存：deps 是各 ctor prop 的原始值，值不变时跳过 O(n) 的 stableStringify。
    const ctorKey = useMemo(
      () => config.ctorOnlyProps
        ? stableStringify(config.ctorOnlyProps.map(k => (props as any)[k]))
        : '',
      // eslint-disable-next-line react-hooks/exhaustive-deps
      config.ctorOnlyProps ? config.ctorOnlyProps.map(k => (props as any)[k]) : [],
    );

    // ─── options / visible 的已应用快照 ───
    // 这些 hook 提到创建 effect 之前：创建时已经把 optionProps / visible 下发到新实例，
    // 运行时 effect 首帧按快照跳过，避免每个 overlay 挂载时多一次 setOverlayOptions / showOverlay。
    const optSnapshot = useMemo<Record<string, unknown>>(
      () => config.optionProps
        ? config.optionProps.reduce<Record<string, unknown>>((acc, k) => {
            if (props[k] !== undefined) acc[k] = props[k];
            return acc;
          }, {})
        : {},
      // eslint-disable-next-line react-hooks/exhaustive-deps
      config.optionProps ? config.optionProps.map(k => props[k]) : [],
    );
    const optKey = useMemo(() => stableStringify(optSnapshot), [optSnapshot]);
    const appliedOptKeysRef = useRef<string[]>([]);
    const appliedOptKeyRef = useRef<string | null>(null);
    // 与 SDK 语义对齐：visible 只有 false 表示隐藏，undefined / true 都算显示
    const visible = (props as any).visible as unknown;
    const appliedVisibleRef = useRef<boolean>(visible !== false);

    // ─── 创建 ───
    useLayoutEffect(() => {
      if (!map || !driver) return;
      // 剥离 children（React 内部字段不能传给 SDK 构造函数）
      // 同时剥离 undefined/null 值：SDK 根据「是否传了第二个参数」和「opts 有哪些 key」
      // 选择不同的内部代码路径。传 {rotation: undefined} 和不传 rotation 是不同行为。
      // 只传用户显式设值的字段，与正常 SDK 用法 new Marker(point) 一致。
      const { children: _children, ...rawProps } = propsRef.current as any;
      void _children;
      const factoryProps: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(rawProps)) {
        if (v !== undefined && v !== null) factoryProps[k] = v;
      }
      const handle = config.factory(driver, factoryProps as P);
      if (!handle) return;
      ref.current = handle;
      // 构造时已带上 path / position：记录一下，避免运行时 effect 首帧重复下发
      if (config.pathProp) appliedPathRef.current = (propsRef.current as any)[config.pathProp];
      if (config.positionProp) appliedPositionRef.current = (propsRef.current as any)[config.positionProp];
      // 立即写入 ref 并通知订阅者：子组件（如 ContextMenu）会同步重渲染，
      // 其 useLayoutEffect 在 cleanup 后会用新的 target 重新挂载。
      targetRef.current = handle;
      notify();
      // 值对象（Symbol/Icon 等）不调 addOverlay
      // Label 作为 Marker 子元素：走 marker.setLabel 挂载（随 marker 定位/拖拽跟随），而非 addOverlay。
      // marker handle 尚未就绪时先不挂——父 Marker 的 store 通知后本 effect 会带着 handle 重跑。
      const markerLabelTarget = (config.attachToMarkerAsLabel && target?.type === 'marker')
        ? (target.target as OverlayHandle | null)
        : null;
      const attachToMarker = config.attachToMarkerAsLabel && target?.type === 'marker';
      if (!config.skipMount) {
        // Hotspot 不是标准 Overlay，用 addHotspot 代替 addOverlay
        if ((handle as any).type === 'hotspot') {
          driver.addHotspot?.(map, handle);
        } else if (attachToMarker) {
          if (markerLabelTarget) driver.setMarkerLabel(markerLabelTarget, handle);
        } else if (target?.addOverlay) target.addOverlay(handle);
        else driver.addOverlay(map, handle);
      }
      // 同步设置一次 options：StrictMode 双调用会重建 overlay（新实例），
      // 但 setOverlayOptions 的独立 useEffect deps 不含 marker 引用、不会重跑。
      // 必须在这里对新实例立即设置 enableDragging 等，否则 v3.0 默认 disabled 的开关不生效。
      if (config.optionProps) {
        // 先记录 SDK 默认值，供之后 prop 变回 undefined 时还原（见 options 更新 effect）。
        // 只记「挂载时用户没传」的 key：这时 getter 读到的才是 SDK 自己的默认值。
        // 用户挂载时就传了值的 key，getter 读到的是用户的值，冒充默认值还原反而更误导，
        // 宁可缺席、让上层照旧告警。
        const defaultableKeys = config.optionProps.filter(k => factoryProps[k] === undefined);
        optionBaselineRef.current = defaultableKeys.length > 0
          ? driver.snapshotOverlayOptions(handle, defaultableKeys)
          : {};
        const initOpts: Record<string, unknown> = {};
        for (const k of config.optionProps) {
          const v = factoryProps[k];
          if (v !== undefined && v !== null) initOpts[k] = v;
        }
        if (Object.keys(initOpts).length > 0) {
          driver.setOverlayOptions(handle, initOpts);
        }
        // 新实例的构造/首帧值已应用，options effect 首帧跳过
        appliedOptKeysRef.current = Object.keys(initOpts);
        appliedOptKeyRef.current = optKey;
      }
      // 同步设置 visible（ctorOnlyProps 变化也会走这里，确保新实例可见性正确）
      if (factoryProps.visible === false) {
        driver.hideOverlay(handle);
        appliedVisibleRef.current = false;
      } else {
        // 未显式隐藏的实例在 SDK 里默认就是可见的
        appliedVisibleRef.current = true;
      }
      // Marker3D SDK bug: 首次 addOverlay 后 size/shape 不渲染（shape/size 无 setter）。
      // 同一实例 removeOverlay+addOverlay 也不生效——SDK 构造时捕获 WebGL 状态，
      // 且要求 GL 首帧已渲染。必须：等 GL 就绪后创建全新实例并替换。
      // 不再用固定 500ms 盲等：地图已 loaded 时走 rAF 尽快重建（几乎无闪烁），
      // 未 loaded 时等 tilesloaded（GL 首帧渲染完成），并保留 500ms fallback 防事件丢失
      // ——与 Map.tsx 的 markReady 同一套就绪判定。
      let reAddTimer: ReturnType<typeof setTimeout> | undefined;
      let reAddRaf: ReturnType<typeof requestAnimationFrame> | undefined;
      let unsubReady: (() => void) | undefined;
      if ((handle as any).type === 'marker3d') {
        let reAdded = false;
        const doReAdd = () => {
          if (reAdded) return;
          reAdded = true;
          if (ref.current !== handle || !map) return;
          try {
            const newHandle = config.factory(driver, factoryProps as P);
            if (!newHandle) return;
            driver.removeOverlay(map, handle);
            driver.addOverlay(map, newHandle);
            ref.current = newHandle;
            targetRef.current = newHandle;
            // 重新设置 optionProps
            if (config.optionProps) {
              const initOpts: Record<string, unknown> = {};
              for (const k of config.optionProps) {
                const v = (factoryProps as Record<string, unknown>)[k];
                if (v !== undefined && v !== null) initOpts[k] = v;
              }
              if (Object.keys(initOpts).length > 0) {
                driver.setOverlayOptions(newHandle, initOpts);
              }
              appliedOptKeysRef.current = Object.keys(initOpts);
              appliedOptKeyRef.current = optKey;
            }
            if (factoryProps.visible === false) {
              driver.hideOverlay(newHandle);
              appliedVisibleRef.current = false;
            } else {
              appliedVisibleRef.current = true;
            }
            // 通知事件订阅 effect 重新绑到新实例上
            setInstanceVersion(v => v + 1);
          } catch { /* ignore */ }
        };
        const glReady = (() => {
          try { return driver.isLoaded(map); } catch { return false; }
        })();
        if (glReady) {
          // GL 已就绪：双 rAF 确保跨过一次绘制后再重建，避免与本次挂载同帧
          reAddRaf = requestAnimationFrame(() => {
            reAddRaf = requestAnimationFrame(doReAdd);
          });
        } else {
          // 等 GL 首帧渲染完成；fallback 防 tilesloaded 事件丢失卡死
          try { unsubReady = driver.addEventListener(map, 'tilesloaded', doReAdd); } catch { /* ignore */ }
          reAddTimer = setTimeout(doReAdd, 500);
        }
      }
      return () => {
      if (reAddTimer) clearTimeout(reAddTimer);
      if (reAddRaf) cancelAnimationFrame(reAddRaf);
      if (unsubReady) unsubReady();
      // Marker3D 的延迟重建可能已经把 ref.current 换成了新实例，闭包里的 handle
      // 那时已被移除。必须以 ref.current 为准，否则新实例会永远留在地图上。
      const current = ref.current ?? handle;
      // 值对象不调 removeOverlay
      if (!config.skipMount) {
        // Hotspot 用 removeHotspot 代替 removeOverlay
        if ((current as any)?.type === 'hotspot') {
          driver.removeHotspot?.(map, current);
        } else if (attachToMarker) {
          if (markerLabelTarget) driver.removeMarkerLabel(markerLabelTarget, current);
        } else if (target?.removeOverlay) target.removeOverlay(current);
        else if (map) driver.removeOverlay(map, current);
      }
        ref.current = null;
        targetRef.current = null;
        appliedPathRef.current = null;
        appliedPositionRef.current = null;
        notify();
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [map, driver, target, ctorKey]);

    // ─── position 更新 ───
    // 与 path 同理：不做序列化，按引用触发 + 坐标比较；挂载时构造已带 position，首帧不重复下发。
    const posVal = config.positionProp ? (props as any)[config.positionProp] : undefined;
    useEffect(() => {
      if (!ref.current || !driver || posVal == null) return;
      if (pointEquals(appliedPositionRef.current as Point | null | undefined, posVal as Point)) return;
      driver.setOverlayPosition(ref.current, posVal as unknown as Point);
      appliedPositionRef.current = posVal;
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [driver, posVal]);

    // ─── path 更新 ───
    // 不做序列化：内联 path={[...]} 每次 render 都是新引用，stableStringify 长路径开销明显。
    // 改为按引用触发 effect + 线性比较坐标，内容没变就跳过 setOverlayPath。
    const pathVal = config.pathProp ? (props as any)[config.pathProp] : undefined;
    useEffect(() => {
      if (!ref.current || !driver || pathVal == null) return;
      if (pointPathEquals(appliedPathRef.current as Point[] | null | undefined, pathVal as Point[])) return;
      driver.setOverlayPath(ref.current, pathVal as Point[]);
      appliedPathRef.current = pathVal;
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [driver, pathVal]);

    // ─── options 更新 ───
    useEffect(() => {
      if (!ref.current || !driver || !config.optionProps) return;
      // 创建 effect 已按当前 optKey 给实例下发过 options；首帧/重建首帧都跳过。
      if (appliedOptKeyRef.current === optKey) return;
      const nextKeys = Object.keys(optSnapshot);
      // props 从有值变 undefined 时快照里就没有这个 key，setOverlayOptions 拿不到任何信息，
      // driver 的 setter 分支都是 typeof 判断、传 undefined 也是 no-op。
      // 受控语义要求「传 undefined 就回到默认」，所以这里改用挂载时抓的 SDK 默认值回写；
      // 只有连默认值都拿不到的 key（SDK 无 getter/setter，或挂载时用户就传了值）才告警。
      const removed = appliedOptKeysRef.current.filter(k => !nextKeys.includes(k));
      if (removed.length > 0) {
        const restorable: Record<string, unknown> = {};
        const unrestorable: string[] = [];
        for (const k of removed) {
          if (k in optionBaselineRef.current) restorable[k] = optionBaselineRef.current[k];
          else unrestorable.push(k);
        }
        if (Object.keys(restorable).length > 0) {
          unrestorable.push(...driver.restoreOverlayOptions(ref.current, restorable));
        }
        if (unrestorable.length > 0) {
          devWarn(
            `${config.displayName ?? 'Overlay'} 的 ${unrestorable.join(' / ')} 由有值变为 undefined，`
            + '框架拿不到 SDK 默认值可还原（覆盖物仍保持上一次设置）。'
            + '请显式传入目标值，或改用 key 强制重建组件',
          );
        }
      }
      appliedOptKeysRef.current = nextKeys;
      if (nextKeys.length > 0) {
        driver.setOverlayOptions(ref.current, optSnapshot);
      }
      appliedOptKeyRef.current = optKey;
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [driver, optKey]);

    // ─── 可见性（show/hide，Overlay 基类方法） ───
    // 创建 effect 已把新实例设为正确可见性：首帧/重建首帧按布尔快照跳过。
    useEffect(() => {
      if (!ref.current || !driver) return;
      const isVisible = visible !== false;
      if (appliedVisibleRef.current === isVisible) return;
      if (isVisible) driver.showOverlay(ref.current);
      else driver.hideOverlay(ref.current);
      appliedVisibleRef.current = isVisible;
    }, [driver, visible]);

    // ─── overlay 级事件订阅 ───
    const eventKey = useMemo(
      () => stableStringify((config.events ?? []).map(e => `${e.sdk}:${typeof props[e.prop]}`)),
      // eslint-disable-next-line react-hooks/exhaustive-deps
      (config.events ?? []).map(e => typeof props[e.prop]),
    );
    const handlersRef = propsRef;
    useEffect(() => {
      if (!ref.current || !driver || !config.events) return;
      const unsubs: Array<() => void> = [];
      for (const { sdk, prop } of config.events) {
        unsubs.push(driver.addEventListener(ref.current, sdk, (raw: unknown) => {
          const fn = handlersRef.current[prop];
          if (typeof fn === 'function') {
            const r = raw as Record<string, unknown>;
            fn(r?.point ?? r?.latlng ?? r?.latLng ?? raw, raw);
          }
        }));
      }
      return () => unsubs.forEach(u => u());
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [driver, eventKey, ctorKey, instanceVersion]);

    // ─── children 嵌套 ───
    if (!props.children) return null;
    if (!config.supportsChildren) return null;

    return (
      <OverlayTargetContext.Provider value={store}>
        {props.children}
      </OverlayTargetContext.Provider>
    );
  };
  const InnerMemo = memo(
    Inner,
    createPropsComparator<InnerProps>(config.events?.map(e => e.prop) ?? []),
  );
  InnerMemo.displayName = `${config.displayName || 'OverlayComponent'}Inner`;
  const InnerAny = InnerMemo as unknown as ComponentType<any>;

  // Outer 不 memo：每次父级 render 都刷新 __latest，memo 命中时内层不 render，
  // 但事件回调仍能读到最新 props（避免 useCallback 换闭包后事件拿到旧值）。
  const Comp = function OverlayComponent(props: P) {
    const latest = useRef<P>(props);
    latest.current = props;
    return <InnerAny {...props} __latest={latest} />;
  };
  Comp.displayName = config.displayName || 'OverlayComponent';
  return Comp;
}

// ─────────────── Control 组件工厂 ───────────────

export interface ControlComponentConfig<P> {
  factory: (driver: BMapDriver, props: P) => ControlHandle | null;
  /**
   * 可通过 Control 基类或具体控件 setter 响应式更新的 props。
   * 注意：这类 prop 在 null/undefined 与有值之间切换时控件会整体重建
   * （见下方 optionDefaultKey），控件内部的交互状态会丢失 —— 需要稳定状态时
   * 不要让 option prop 在「不传」和「传」之间来回切换，给一个固定值即可。
   */
  optionProps?: Array<keyof P & string>;
  /** 只能在 constructor options 中读取的 props，变化时自动重建控件 */
  ctorOnlyProps?: Array<keyof P & string>;
  /** Control 级事件订阅（SDK 事件 → prop 回调） */
  events?: Array<{ sdk: string; prop: keyof P & string }>;
  displayName?: string;
}

export function createControlComponent<P>(
  config: ControlComponentConfig<P>,
) {
  type InnerProps = P & { __latest: MutableRefObject<P> };
  const Inner = function ControlComponentInner(props: InnerProps): null {
    const { map, driver } = useMapContext();
    const ref = useRef<ControlHandle | null>(null);
    const propsRef = props.__latest;

    const ctorKey = useMemo(
      () => config.ctorOnlyProps
        ? stableStringify(config.ctorOnlyProps.map(k => (props as any)[k]))
        : '',
      // eslint-disable-next-line react-hooks/exhaustive-deps
      config.ctorOnlyProps ? config.ctorOnlyProps.map(k => (props as any)[k]) : [],
    );
    const optionDefaultKey = useMemo(
      () => config.optionProps
        ? stableStringify(config.optionProps.map(k => (props as any)[k] == null))
        : '',
      // eslint-disable-next-line react-hooks/exhaustive-deps
      config.optionProps ? config.optionProps.map(k => (props as any)[k] == null) : [],
    );

    useLayoutEffect(() => {
      if (!map || !driver) return;
      const { children: _c, visible: _v, ...rawCtrl } = propsRef.current as any;
      void _c; void _v;
      const ctrlProps: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(rawCtrl)) { if (v !== undefined && v !== null) ctrlProps[k] = v; }
      const handle = config.factory(driver, ctrlProps as P);
      if (!handle) return;
      ref.current = handle;
      driver.addControl(map, handle);

      if (config.optionProps) {
        const initOpts: Record<string, unknown> = {};
        for (const k of config.optionProps) {
          const v = ctrlProps[k];
          if (v !== undefined && v !== null) initOpts[k] = v;
        }
        // 不在 useLayoutEffect 中调用 setControlOptions（会导致 setAnchor 重置 SDK 默认 offset）
        // 构造函数已经设置了所有选项，后续变更由 useEffect 处理
      }
      if ((propsRef.current as any).visible === false) driver.hideControl(handle);

      return () => {
        driver.removeControl(map, handle);
        ref.current = null;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [map, driver, ctorKey, optionDefaultKey]);

    const optSnapshot = useMemo<Record<string, unknown>>(
      () => config.optionProps
        ? config.optionProps.reduce<Record<string, unknown>>((acc, k) => {
            if ((props as any)[k] !== undefined) acc[k] = (props as any)[k];
            return acc;
          }, {})
        : {},
      // eslint-disable-next-line react-hooks/exhaustive-deps
      config.optionProps ? config.optionProps.map(k => (props as any)[k]) : [],
    );
    const optKey = useMemo(() => stableStringify(optSnapshot), [optSnapshot]);
    const firstRunRef = useRef(true);
    useEffect(() => {
      if (!ref.current || !driver || !config.optionProps) return;
      // 跳过首次运行：构造函数已设置所有选项，首次 setControlOptions 会调用 setAnchor 重置 SDK 默认 offset
      if (firstRunRef.current) { firstRunRef.current = false; return; }
      if (Object.keys(optSnapshot).length > 0) driver.setControlOptions(ref.current, optSnapshot);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [driver, optKey]);

    const visible = (props as any).visible;
    useEffect(() => {
      if (!ref.current || !driver) return;
      if (visible === false) driver.hideControl(ref.current);
      else driver.showControl(ref.current);
    }, [driver, visible]);

    const eventKey = useMemo(
      () => stableStringify((config.events ?? []).map(e => `${e.sdk}:${typeof (props as any)[e.prop]}`)),
      // eslint-disable-next-line react-hooks/exhaustive-deps
      (config.events ?? []).map(e => typeof (props as any)[e.prop]),
    );
    const handlersRef = propsRef;
    useEffect(() => {
      if (!ref.current || !driver || !config.events) return;
      const unsubs: Array<() => void> = [];
      for (const { sdk, prop } of config.events) {
        unsubs.push(driver.addEventListener(ref.current, sdk, (raw: unknown) => {
          const fn = handlersRef.current[prop];
          if (typeof fn === 'function') fn(raw);
        }));
      }
      return () => unsubs.forEach(unsub => unsub());
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [driver, eventKey, ctorKey]);

    return null;
  };
  const InnerMemo = memo(
    Inner,
    createPropsComparator<InnerProps>(config.events?.map(e => e.prop) ?? []),
  );
  InnerMemo.displayName = `${config.displayName || 'ControlComponent'}Inner`;
  const InnerAny = InnerMemo as unknown as ComponentType<any>;

  const Comp = function ControlComponent(props: P) {
    const latest = useRef<P>(props);
    latest.current = props;
    return <InnerAny {...props} __latest={latest} />;
  };
  Comp.displayName = config.displayName || 'ControlComponent';
  return Comp;
}

// ─────────────── Layer 组件工厂 ───────────────

export interface LayerComponentConfig<P> {
  factory: (driver: BMapDriver, props: P) => LayerHandle | null;
  /** 添加方法名，默认 'addLayer' */
  addMethod?: keyof BMapDriver;
  /** 移除方法名，默认 'removeLayer' */
  removeMethod?: keyof BMapDriver;
  /** React StrictMode 下复用同一个 SDK layer 实例，避免 add/remove 不成对 */
  reuseHandle?: boolean;
  /** 延后一拍添加 layer，让 StrictMode 的模拟卸载可以取消首次 add */
  deferMount?: boolean;
  /** 事件列表（SDK 事件名 → React 回调 prop 名） */
  events?: ReadonlyArray<{ sdk: string; prop: keyof P & string }>;
  displayName?: string;
  /**
   * 可通过原生实例 setter 更新的 props（prop 名 → SDK setter 名）。
   * 这些 prop 变化不再重建图层；原生实例没有对应 setter 时自动回退到重建。
   * 按值（stableStringify）比较，内联对象字面量不会造成无意义调用。
   */
  setterProps?: Record<string, string>;
  /** 数据 prop（如 dataSource）：变化时优先调用 raw[dataSetter]，而非重建 */
  dataProp?: string;
  /** 数据 setter 名，默认 'setData' */
  dataSetter?: string;
  /**
   * 样式类 props（如 GeoJSONLayer 的 markerStyle/polylineStyle/polygonStyle）：
   * 变化时先写回原生实例的同名属性，再调用 resetMethod（默认 'resetStyle'）重绘，
   * 不重建图层。props 被移除（变 undefined）或实例缺少该方法时回退重建。
   * 原生实例没有公开 setStyle 时，可用 apply 自定义应用方式（返回 false 回退重建）。
   */
  styleProps?: {
    props: string[];
    resetMethod?: string;
    apply?: (raw: any, values: Record<string, unknown>) => boolean;
  };
}

export function createLayerComponent<P>(
  config: LayerComponentConfig<P>,
) {
  type InnerProps = P & { __latest: MutableRefObject<P> };
  const Inner = function LayerComponentInner(props: InnerProps): null {
    const { map, driver } = useMapContext();
    const ref = useRef<LayerHandle | null>(null);
    // Outer 每次 render 写入最新 props；memo 命中时事件同样能读到最新回调
    const cbRefs = props.__latest;

    // setterProps / dataProp 变化走运行时更新；其余 props 变化才重建
    const [rebuildTick, setRebuildTick] = useState(0);
    const appliedSetterKeysRef = useRef<Record<string, string>>({});
    const appliedStyleKeyRef = useRef<string>('');
    const appliedStyleValuesRef = useRef<Record<string, unknown>>({});

    // 图层没有 setter 抽象（driver 只有 addLayer/removeLayer），props 变化只能靠重建生效。
    // 用值比较而不是引用比较：stableStringify 把函数折叠成 'fn'，所以内联的
    // tileLoadFunction / onclick 之类不会造成无意义的重建。
    // 例外：声明了 setterProps / dataProp 的 key 由运行时 setter 处理，不参与重建 key。
    const { __latest: _latest, children: _keyChildren, ...restForKey } = props as any;
    void _latest; void _keyChildren;
    const skipKeyProps = new Set<string>();
    if (config.dataProp) { skipKeyProps.add(config.dataProp); skipKeyProps.add('dataKey'); }
    if (config.setterProps) for (const k of Object.keys(config.setterProps)) skipKeyProps.add(k);
    if (config.styleProps) for (const k of config.styleProps.props) skipKeyProps.add(k);
    const propsForKey: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(restForKey)) {
      if (!skipKeyProps.has(k)) propsForKey[k] = v;
    }
    const layerKey = stableStringify(propsForKey);
    // 样式 props 单独比较：变化走「写回 raw + resetStyle」，不参与重建 key。
    const styleKey = config.styleProps
      ? stableStringify(config.styleProps.props.map(k => (props as any)[k]))
      : '';
    // reuseHandle 是为 StrictMode 的双次挂载准备的（props 没变才复用）；
    // props 真的变了必须造新实例，否则新配置永远不生效。
    const handleKeyRef = useRef<string | null>(null);

    // dataProp 变化 → 优先 raw.setData：默认引用比较；传 dataKey 时只比较版本号。
    const dataVal = config.dataProp ? (props as any)[config.dataProp] : undefined;
    const layerData = useLayerData(dataVal, {
      dataKey: config.dataProp ? (props as any).dataKey : undefined,
      apply: (d) => {
        const raw = ref.current?.raw as any;
        const setter = config.dataSetter ?? 'setData';
        if (typeof raw?.[setter] === 'function') {
          try { raw[setter](d); } catch { /* ignore */ }
        } else {
          handleKeyRef.current = null;
          setRebuildTick(t => t + 1);
        }
      },
      // 数据被移除：优先 clearData 就地清空（保留图层实例与事件绑定）；
      // 老版本实例没有 clearData 时重建为空图层。
      onRemove: () => {
        const raw = ref.current?.raw as any;
        if (typeof raw?.clearData === 'function') {
          try { raw.clearData(); return; } catch { /* 回退重建 */ }
        }
        handleKeyRef.current = null;
        setRebuildTick(t => t + 1);
      },
    });

    useLayoutEffect(() => {
      if (!map || !driver) return;
      const { __latest: _l2, children: _c2, ...rawLayer } = props as any; void _l2; void _c2;
      const layerProps: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(rawLayer)) { if (v !== undefined && v !== null) layerProps[k] = v; }
      // dataKey 是 React 侧的数据版本号，不下发给 SDK
      if (config.dataProp) delete layerProps.dataKey;
      let handle = config.reuseHandle && handleKeyRef.current === layerKey ? ref.current : null;
      if (!handle) {
        handle = config.factory(driver, layerProps as P);
        if (!handle) return;
        ref.current = handle;
        handleKeyRef.current = layerKey;
      }
      const add = config.addMethod ?? 'addLayer';
      const remove = config.removeMethod ?? 'removeLayer';
      let mounted = false;
      let mountTimer: ReturnType<typeof setTimeout> | null = null;
      const mountLayer = () => {
        mounted = true;
        (driver as any)[add](map, handle);
      };
      if (config.deferMount) mountTimer = setTimeout(mountLayer, 0);
      else mountLayer();

      // 注册事件
      // 走 driver.addEventListener：裸 SDK 的 addEventListener 不返回退订函数，
      // 直接用它的返回值收集 unsub 等于永远收不到，卸载后回调仍在（reuseHandle 的图层还会叠加）。
      const unsubs: Array<() => void> = [];
      if (config.events && handle.raw) {
        for (const ev of config.events) {
          unsubs.push(driver.addEventListener(handle, ev.sdk, (e: any) => (cbRefs.current as any)[ev.prop]?.(e)));
        }
      }

      // 记录本次创建时已带上的数据 / setter 值，运行时 effect 首帧跳过重复下发
      if (config.dataProp && dataVal !== undefined) layerData.markApplied();
      if (config.setterProps) {
        const applied: Record<string, string> = {};
        for (const k of Object.keys(config.setterProps)) applied[k] = stableStringify((props as any)[k]);
        appliedSetterKeysRef.current = applied;
      }
      if (config.styleProps) {
        appliedStyleKeyRef.current = styleKey;
        const appliedStyles: Record<string, unknown> = {};
        for (const k of config.styleProps.props) appliedStyles[k] = (props as any)[k];
        appliedStyleValuesRef.current = appliedStyles;
      }

      return () => {
        unsubs.forEach(u => u());
        if (mountTimer) clearTimeout(mountTimer);
        if (mounted) (driver as any)[remove](map, handle);
        if (!config.reuseHandle) ref.current = null;
        appliedSetterKeysRef.current = {};
        appliedStyleKeyRef.current = '';
        appliedStyleValuesRef.current = {};
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [map, driver, layerKey, rebuildTick]);

    // setterProps 变化 → 调对应 setter（缺失时回退重建）
    const setterKey = config.setterProps
      ? stableStringify(Object.keys(config.setterProps).map(k => (props as any)[k]))
      : '';
    useEffect(() => {
      if (!config.setterProps || !ref.current) return;
      const raw = ref.current.raw as any;
      for (const [prop, setter] of Object.entries(config.setterProps)) {
        const val = (props as any)[prop];
        const valKey = stableStringify(val);
        if (valKey === appliedSetterKeysRef.current[prop]) continue;
        if (val === undefined) {
          // 属性被移除：重建回默认值
          handleKeyRef.current = null;
          setRebuildTick(t => t + 1);
          return;
        }
        if (typeof raw?.[setter] === 'function') {
          try { raw[setter](val); appliedSetterKeysRef.current[prop] = valKey; } catch { /* ignore */ }
        } else {
          handleKeyRef.current = null;
          setRebuildTick(t => t + 1);
          return;
        }
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [setterKey]);

    // styleProps 变化 → 写回 raw 同名属性 + resetStyle（无该方法时回退重建）
    useEffect(() => {
      if (!config.styleProps || !ref.current) return;
      if (styleKey === appliedStyleKeyRef.current) return;
      const values: Record<string, unknown> = {};
      for (const prop of config.styleProps.props) {
        const val = (props as any)[prop];
        if (val === undefined) {
          // 只有「原本有值、现在被移除」才需要重建回默认样式；
          // 一直没传过的可选样式属性不影响其它属性更新。
          if (appliedStyleValuesRef.current[prop] !== undefined) {
            handleKeyRef.current = null;
            setRebuildTick(t => t + 1);
            return;
          }
          continue;
        }
        values[prop] = val;
      }
      const raw = ref.current.raw as any;
      if (config.styleProps.apply) {
        let ok = false;
        try { ok = config.styleProps.apply(raw, values); } catch { ok = false; }
        if (!ok) {
          handleKeyRef.current = null;
          setRebuildTick(t => t + 1);
          return;
        }
        appliedStyleKeyRef.current = styleKey;
        Object.assign(appliedStyleValuesRef.current, values);
        return;
      }
      const method = config.styleProps.resetMethod ?? 'resetStyle';
      if (typeof raw?.[method] !== 'function') {
        handleKeyRef.current = null;
        setRebuildTick(t => t + 1);
        return;
      }
      Object.assign(raw, values);
      try {
        raw[method]();
        appliedStyleKeyRef.current = styleKey;
        Object.assign(appliedStyleValuesRef.current, values);
      } catch { /* ignore，下次 styleKey 变化再试 */ }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [styleKey]);

    return null;
  };
  const InnerMemo = memo(
    Inner,
    createPropsComparator<InnerProps>(config.events?.map(e => e.prop) ?? []),
  );
  InnerMemo.displayName = `${config.displayName || 'LayerComponent'}Inner`;
  const InnerAny = InnerMemo as unknown as ComponentType<any>;

  const Comp = function LayerComponent(props: P) {
    const latest = useRef<P>(props);
    latest.current = props;
    return <InnerAny {...props} __latest={latest} />;
  };
  Comp.displayName = config.displayName || 'LayerComponent';
  return Comp;
}
