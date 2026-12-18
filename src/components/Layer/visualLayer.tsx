/**
 * 可视化图层通用工厂 —— 对齐 vue-bmap 1.0.6 的实现语义：
 * - 选项变化 → raw.setOptions(diff)（不重建；实例无 setOptions 时回退重建）
 * - data 变化 → raw.setData()（不重建）
 * - 事件通过 driver.addEventListener(handle, sdkEvent, handler) 绑定
 *
 * 各图层的 optionKeys 决定哪些 props 进构造函数；data 单独走 setData。
 *
 * 声明 `editing: true` 的图层（Point / Polyline / Polygon）额外支持要素编辑：
 * - props：editingId（要编辑的要素 id）、editingStyle（编辑中高亮）、editingOptions（handleStyle 等）
 * - 事件：onEditStart（editstart）、onEditEnd（editend）
 * - ref 句柄：enableEditing / disableEditing / setFeatureStyle / getEditingId / getData / getRaw
 */
import { forwardRef, memo, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import type { ForwardedRef, ForwardRefExoticComponent, ForwardRefRenderFunction, MutableRefObject, PropsWithoutRef, RefAttributes } from 'react';
import { useMapContext } from '../../context/MapContext';
import { useLayerData } from '../../utils/useLayerData';
import { createPropsComparator } from '../../utils/propsComparator';
import { stableStringify } from '../../utils/stableStringify';
import { debugWarn } from '../../utils/debugWarn';
import type { BMapDriver } from '../../drivers/types';
import type { LayerHandle } from '../../types';
import type { GraphEditEvent } from '../../types/events';

export interface VisualLayerBaseProps {
  /** GeoJSON 数据源；变化时调用 raw.setData()（默认按引用比较）；从有值变为 undefined 时 clearData() */
  data?: object;
  /** 数据版本号：提供时只比较它，完全不比较 data 引用（大数据逃生舱） */
  dataKey?: string | number;
  /** setData 第二参（部分图层支持，如 { changeCenter: true }） */
  setDataParams?: object;
}

export interface CreateVisualLayerConfig {
  displayName: string;
  factory: (driver: BMapDriver, opts: Record<string, unknown>) => LayerHandle | null;
  /** 进入构造函数选项的 prop 名 */
  optionKeys: string[];
  /**
   * 运行时可经 raw.setOptions() 更新的 optionKeys（默认全部 optionKeys）。
   * 这些 props 变化不重建图层；原生实例没有 setOptions 时回退重建。
   */
  updateKeys?: string[];
  /** SDK 事件名 → 组件 prop 名 */
  events?: Array<{ sdk: string; prop: string }>;
  /** 是否启用要素编辑（enableEditing / setFeatureStyle / editend） */
  editing?: boolean;
  /** 先 setData 再 addLayer（TextLayer 需要，避免文字图集重建导致描边暗边） */
  setDataBeforeAdd?: boolean;
}

/** 要素 id：SDK 支持 string | number | { id } 三种形态 */
export type LayerEditingId = string | number | { id: string | number };

/** 归一化成 SDK 可比较的原始 id（{ id } 取 id） */
function normalizeEditingId(id: LayerEditingId | null | undefined): string | number | null {
  if (id === null || id === undefined) return null;
  if (typeof id === 'object') return id.id ?? null;
  return id;
}

/** 要素编辑相关 props（Point / Polyline / Polygon 图层支持） */
export interface VisualLayerEditingProps {
  /** 要编辑的要素 id（GeoJSON feature.id / 拾取事件的 e.value）；传 null / undefined 结束编辑 */
  editingId?: LayerEditingId | null;
  /** 编辑中要素的高亮样式，内部调用 setFeatureStyle，结束编辑时清除 */
  editingStyle?: Record<string, unknown> | null;
  /** enableEditing 第二参，如 { handleStyle: { size, midSize, fillColor, strokeColor, strokeWeight } } */
  editingOptions?: Record<string, unknown>;
  /** 开始拖拽编辑点时触发（SDK editstart） */
  onEditStart?: (e: GraphEditEvent) => void;
  /** 一次编辑结束（SDK editend），结果已写回图层数据 */
  onEditEnd?: (e: GraphEditEvent) => void;
  /** 开始拖拽顶点（SDK vertexdragstart） */
  onVertexDragStart?: (e: unknown) => void;
  /** 拖拽顶点过程中持续触发（SDK vertexdragging） */
  onVertexDragging?: (e: unknown) => void;
  /** 拖拽顶点结束（SDK vertexdragend） */
  onVertexDragEnd?: (e: unknown) => void;
  /** 右键删除顶点（SDK vertexdel） */
  onVertexDel?: (e: unknown) => void;
}

/** 可视化图层的命令式句柄 */
export interface VisualLayerRef {
  /** 原生图层实例（BMap.PointLayer 等） */
  getRaw(): unknown;
  /** 进入编辑：id 为要素 id，options 透传给 SDK（如 { handleStyle }） */
  enableEditing(id: LayerEditingId, options?: Record<string, unknown>): void;
  /** 退出编辑 */
  disableEditing(): void;
  /** 按 id 设置要素样式；style 传 null 恢复原样式 */
  setFeatureStyle(id: LayerEditingId, style: Record<string, unknown> | null): void;
  /** 当前处于编辑中的要素 id */
  getEditingId(): string | number | null;
  /** 图层当前数据（编辑结果已写回） */
  getData(): unknown;
}

/** 编辑事件表：editing 图层会自动挂上 */
export const VISUAL_LAYER_EDITING_EVENTS = [
  { sdk: 'editstart', prop: 'onEditStart' },
  { sdk: 'editend', prop: 'onEditEnd' },
  { sdk: 'vertexdragstart', prop: 'onVertexDragStart' },
  { sdk: 'vertexdragging', prop: 'onVertexDragging' },
  { sdk: 'vertexdragend', prop: 'onVertexDragEnd' },
  { sdk: 'vertexdel', prop: 'onVertexDel' },
];

export function createVisualLayer<P extends VisualLayerBaseProps>(
  cfg: CreateVisualLayerConfig,
): ForwardRefExoticComponent<PropsWithoutRef<P> & RefAttributes<VisualLayerRef>> {
  type InnerProps = P & { __latest: MutableRefObject<P> };
  // forwardRef 的泛型 P 会带 PropsWithoutRef 的分布问题（P 可能含 ref），这里统一收窄一次
  const Inner = function VisualLayer(props: InnerProps, ref: ForwardedRef<VisualLayerRef>): null {
    const { map, driver } = useMapContext();
    const handleRef = useRef<LayerHandle | null>(null);
    // Outer 每次 render 写入最新 props；memo 命中时事件/编辑逻辑仍能读到最新值
    const latest = props.__latest;
    // 当前处于编辑中的要素 id（组件视角，含 ref 手动开启的编辑）
    const editingIdRef = useRef<string | number | null>(null);
    // 已下发的 editingOptions，用于判断"真的变了才重开编辑"
    const editingOptionsKeyRef = useRef<string | null>(null);

    const editProps = props as unknown as VisualLayerEditingProps;

    const updateKeys = cfg.updateKeys ?? cfg.optionKeys;
    const ctorKeys = cfg.optionKeys.filter((k) => !updateKeys.includes(k));
    const ctorKey = stableStringify(ctorKeys.map((k) => (props as unknown as Record<string, unknown>)[k]));
    const runtimeKey = stableStringify(updateKeys.map((k) => (props as unknown as Record<string, unknown>)[k]));
    const editingStyleKey = cfg.editing ? stableStringify(editProps.editingStyle) : '';
    const editingOptionsKey = cfg.editing ? stableStringify(editProps.editingOptions) : '';
    const appliedRuntimeRef = useRef<Record<string, unknown>>({});
    // updateKeys 变化但实例没有 setOptions 时，靠 bump 触发重建
    const [rebuildTick, setRebuildTick] = useState(0);

    const rawOf = () => (handleRef.current ? (handleRef.current.raw as any) : null);

    // data 变化 → setData：默认引用比较；传 dataKey 时只比较版本号。
    // render 期间不再序列化 data（1w 点 ≈ 16ms 的开销来自这里）。
    const layerData = useLayerData(props.data as object | undefined, {
      dataKey: props.dataKey,
      paramsKey: stableStringify(props.setDataParams),
      apply: (d) => {
        try { rawOf()?.setData?.(d, props.setDataParams); }
        catch (e) { debugWarn(`${cfg.displayName}.setData`, e); }
      },
      // data 有值 → undefined：清空图层，和工厂图层（GeoJSONLayer 等）保持一致的声明式语义。
      onRemove: () => {
        const raw = rawOf();
        if (typeof raw?.clearData === 'function') {
          try { raw.clearData(); } catch (e) { debugWarn(`${cfg.displayName}.clearData`, e); }
          return;
        }
        // 极老版本没有 clearData：重建为空图层
        setRebuildTick((t) => t + 1);
      },
    });

    /** 退出编辑：清掉组件加的高亮并关闭编辑态 */
    const exitEditing = (id: string | number | null) => {
      if (id === null) return;
      const raw = rawOf();
      if (!raw) return;
      try { raw.setFeatureStyle?.(id, null); } catch { /* ignore */ }
      try { raw.disableEditing?.(); } catch { /* ignore */ }
    };

    /** 进入编辑：先按 editingStyle 高亮，再 enableEditing(id, editingOptions) */
    const enterEditing = (id: string | number) => {
      const raw = rawOf();
      if (!raw) return;
      const p = latest.current as unknown as VisualLayerEditingProps;
      if (p.editingStyle) {
        try { raw.setFeatureStyle?.(id, p.editingStyle); } catch { /* ignore */ }
      }
      try { raw.enableEditing?.(id, p.editingOptions); } catch { /* ignore */ }
      editingIdRef.current = id;
      editingOptionsKeyRef.current = stableStringify(p.editingOptions);
    };

    useLayoutEffect(() => {
      if (!map || !driver) return;
      const opts: Record<string, unknown> = {};
      for (const k of cfg.optionKeys) {
        const v = (props as unknown as Record<string, unknown>)[k];
        if (v !== undefined) opts[k] = v;
      }
      const h = cfg.factory(driver, opts);
      if (!h) return;
      handleRef.current = h;

      const applyData = () => {
        if (props.data === undefined) return;
        try { (h.raw as any)?.setData?.(props.data, props.setDataParams); }
        catch (e) { debugWarn(`${cfg.displayName}.setData`, e); }
      };

      // TextLayer 需要先喂数据再挂载：挂载时 _initGL 会创建文字纹理图集，
      // 先挂载再 setData 会多一次图集重建，文字边缘易采样到黑边。
      if (cfg.setDataBeforeAdd) applyData();
      driver.addLayer(map, h);
      if (!cfg.setDataBeforeAdd) applyData();

      const unsubs: Array<() => void> = [];
      for (const { sdk, prop } of cfg.events ?? []) {
        try {
          unsubs.push(driver.addEventListener(h, sdk, (e: unknown) => {
            const fn = (latest.current as unknown as Record<string, unknown>)[prop];
            if (typeof fn === 'function') (fn as (e: unknown) => void)(e);
          }));
        } catch { /* 事件不支持时忽略 */ }
      }

      if (props.data !== undefined) layerData.markApplied();
      const appliedRuntime: Record<string, unknown> = {};
      for (const k of updateKeys) appliedRuntime[k] = (props as unknown as Record<string, unknown>)[k];
      appliedRuntimeRef.current = appliedRuntime;

      // 图层重建后按最新 editingId 恢复编辑态（重建会清掉 SDK 侧的编辑句柄）
      editingIdRef.current = null;
      if (cfg.editing) {
        const next = normalizeEditingId((latest.current as unknown as VisualLayerEditingProps).editingId);
        if (next !== null) enterEditing(next);
      }

      return () => {
        if (cfg.editing) {
          exitEditing(editingIdRef.current);
          editingIdRef.current = null;
        }
        unsubs.forEach((u) => { try { u(); } catch { /* ignore */ } });
        try { driver.removeLayer(map, h); } catch { /* ignore */ }
        handleRef.current = null;
        appliedRuntimeRef.current = {};
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [map, driver, ctorKey, rebuildTick]);

    // 运行期选项变化 → raw.setOptions(diff)，不重建（无 setOptions 时回退重建）
    useEffect(() => {
      const h = handleRef.current;
      if (!h) return;
      const raw = h.raw as any;
      const diff: Record<string, unknown> = {};
      for (const k of updateKeys) {
        const val = (props as unknown as Record<string, unknown>)[k];
        if (stableStringify(val) === stableStringify(appliedRuntimeRef.current[k])) continue;
        if (val === undefined) {
          // 有值 → 移除：SDK 无法还原构造默认值，重建更稳妥
          setRebuildTick((t) => t + 1);
          return;
        }
        diff[k] = val;
      }
      if (Object.keys(diff).length === 0) return;
      if (typeof raw?.setOptions !== 'function') {
        setRebuildTick((t) => t + 1);
        return;
      }
      try {
        raw.setOptions(diff);
        Object.assign(appliedRuntimeRef.current, diff);
      } catch (e) {
        debugWarn(`${cfg.displayName}.setOptions`, e);
        setRebuildTick((t) => t + 1);
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [runtimeKey]);

    // editingId 变化 → 切换编辑要素
    useEffect(() => {
      if (!cfg.editing) return;
      const next = normalizeEditingId((props as unknown as VisualLayerEditingProps).editingId);
      if (next === editingIdRef.current) return;
      exitEditing(editingIdRef.current);
      editingIdRef.current = null;
      if (next !== null) enterEditing(next);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [editProps.editingId]);

    // editingStyle 变化 → 更新当前编辑要素的高亮
    useEffect(() => {
      if (!cfg.editing) return;
      const id = editingIdRef.current;
      const raw = rawOf();
      if (id === null || !raw) return;
      try { raw.setFeatureStyle?.(id, editProps.editingStyle ?? null); } catch { /* ignore */ }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [editingStyleKey]);

    // editingOptions 变化 → SDK 没有更新接口，重开一次编辑生效
    useEffect(() => {
      if (!cfg.editing) return;
      const id = editingIdRef.current;
      const raw = rawOf();
      if (id === null || !raw) return;
      if (editingOptionsKeyRef.current === editingOptionsKey) return;
      try { raw.disableEditing?.(); } catch { /* ignore */ }
      try { raw.enableEditing?.(id, editProps.editingOptions); } catch { /* ignore */ }
      editingOptionsKeyRef.current = editingOptionsKey;
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [editingOptionsKey]);

    // 命令式句柄：方法调用时读 handleRef，始终指向当前图层
    useImperativeHandle(ref, () => ({
      getRaw: () => handleRef.current?.raw ?? null,
      enableEditing: (id, options) => {
        const raw = rawOf();
        if (!raw) return;
        const normalized = normalizeEditingId(id);
        if (normalized === null) return;
        const p = latest.current as unknown as VisualLayerEditingProps;
        if (p.editingStyle) {
          try { raw.setFeatureStyle?.(normalized, p.editingStyle); } catch { /* ignore */ }
        }
        try { raw.enableEditing?.(normalized, options ?? p.editingOptions); } catch { /* ignore */ }
        editingIdRef.current = normalized;
        editingOptionsKeyRef.current = stableStringify(options ?? p.editingOptions);
      },
      disableEditing: () => {
        exitEditing(editingIdRef.current);
        editingIdRef.current = null;
      },
      setFeatureStyle: (id, style) => {
        const raw = rawOf();
        if (!raw) return;
        try { raw.setFeatureStyle?.(id, style); } catch { /* ignore */ }
      },
      getEditingId: () => editingIdRef.current,
      getData: () => {
        const raw = rawOf();
        try { return raw?.getData?.(); } catch { return null; }
      },
    }), []);

    return null;
  };
  type CompProps = PropsWithoutRef<P> & RefAttributes<VisualLayerRef>;
  type InnerPublicProps = PropsWithoutRef<InnerProps> & RefAttributes<VisualLayerRef>;
  const Forwarded = forwardRef(
    Inner as unknown as ForwardRefRenderFunction<VisualLayerRef, PropsWithoutRef<InnerProps>>,
  ) as unknown as ForwardRefExoticComponent<InnerPublicProps>;
  // 与 Overlay/Control/Layer 工厂共用比较器：忽略 config.events 里的回调身份变化，
  // 父组件无关 re-render 不再重跑 stableStringify 和整套 hooks。
  const InnerMemo = memo(
    Forwarded as any,
    createPropsComparator<InnerPublicProps>(
      (cfg.events?.map(e => e.prop) ?? []) as Array<keyof InnerPublicProps & string>,
    ),
  ) as any;
  InnerMemo.displayName = `${cfg.displayName}Inner`;

  // Outer 不 memo：每次父级 render 刷新 __latest；memo 命中时内层不 render，
  // 但事件/编辑逻辑仍读到最新 props（useCallback 换闭包后不会拿到旧值）。
  const Comp = forwardRef<VisualLayerRef, PropsWithoutRef<P>>((props, ref) => {
    const latest = useRef<P>(props as P);
    latest.current = props as P;
    const InnerAny = InnerMemo as any;
    return <InnerAny {...(props as any)} __latest={latest} ref={ref} />;
  }) as unknown as ForwardRefExoticComponent<CompProps>;
  Comp.displayName = cfg.displayName;
  return Comp;
}
