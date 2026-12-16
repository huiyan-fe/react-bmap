/**
 * PointShapeLayer — 点形状图层（手写组件）。
 * @since 4.0 使用 2D 几何图形（圆形、方形、三角形、五角星等）渲染点数据。
 *
 * 组件方式：
 * ```tsx
 * <PointShapeLayer style={{ shapeType: 2, size: 20, color: '#ff0000' }} data={geojson} />
 * ```
 */
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useMapContext } from '../../context/MapContext';
import { useLayerData } from '../../utils/useLayerData';
import { debugWarn } from '../../utils/debugWarn';

export interface PointShapeStyle {
  visibility?: boolean;
  /** 0=圆形 1=方形 2=三角形 3=菱形 4=十字 5=箭头 6=箭头尾 7=星形 9=水滴 */
  shapeType?: number;
  anchor?: number;
  size?: number;
  scale?: number;
  rotation?: number;
  offset?: [number, number];
  color?: string;
  opacity?: number;
  strokeColor?: string;
  /** 描边宽度，默认 0（不显示描边）；shapeType 5/6（箭头）不渲染描边 */
  strokeWeight?: number;
}

export interface PointShapeLayerOptions {
  isFlat?: boolean;
  style?: PointShapeStyle;
  idKey?: string;
  crs?: string;
  selectedIndex?: number;
  selectedColor?: string;
  visible?: boolean;
  opacity?: number;
  minZoom?: number;
  maxZoom?: number;
  zIndex?: number;
  enablePicked?: boolean;
  autoSelect?: boolean;
  popEvent?: boolean;
  pickWidth?: number;
  pickHeight?: number;
}

export interface PointShapeLayerProps extends PointShapeLayerOptions {
  /** GeoJSON 数据源，变化时调用 raw.setData()（默认按引用比较） */
  data?: object;
  /** 数据版本号：提供时只比较它，完全不比较 data 引用（大数据逃生舱） */
  dataKey?: string | number;
}

export const PointShapeLayer = memo(function PointShapeLayer(props: PointShapeLayerProps) {
  const { isFlat, style, idKey, crs, selectedIndex, selectedColor, visible, opacity, minZoom, maxZoom, zIndex, enablePicked, autoSelect, popEvent, pickWidth, pickHeight, data } = props;
  const { map, driver } = useMapContext();
  const rawRef = useRef<any>(null);

  // data 变化 → setData：默认引用比较，render 期间不序列化 data
  const layerData = useLayerData(data, {
    dataKey: props.dataKey,
    apply: (d) => { try { rawRef.current?.setData?.(d); } catch { /* noop */ } },
    // data 有值 → undefined：清空图层，保持声明式语义
    onRemove: () => { try { rawRef.current?.clearData?.(); } catch { /* noop */ } },
  });

  // style 走运行时 setStyleOptions（与 FillLayer / LineLayer 对齐）；只有实例缺少该方法时才重建
  const [styleFallbackTick, setStyleFallbackTick] = useState(0);
  const appliedStyleKeyRef = useRef<string | null>(null);
  const appliedStyleKeysRef = useRef<string[]>([]);
  const styleKey = style ? JSON.stringify(style) : '';
  const ctorKey = `${isFlat ?? ''}|${idKey ?? ''}|${crs ?? ''}|${selectedIndex ?? ''}|${selectedColor ?? ''}|${visible ?? ''}|${opacity ?? ''}|${minZoom ?? ''}|${maxZoom ?? ''}|${zIndex ?? ''}|${enablePicked ?? ''}|${autoSelect ?? ''}|${popEvent ?? ''}|${pickWidth ?? ''}|${pickHeight ?? ''}|${styleFallbackTick}`;

  useLayoutEffect(() => {
    if (!map || !driver) return;
    const opts: Record<string, unknown> = {};
    if (isFlat !== undefined) opts.isFlat = isFlat;
    if (style !== undefined) opts.style = style;
    if (idKey !== undefined) opts.idKey = idKey;
    if (crs !== undefined) opts.crs = crs;
    if (selectedIndex !== undefined) opts.selectedIndex = selectedIndex;
    if (selectedColor !== undefined) opts.selectedColor = selectedColor;
    if (visible !== undefined) opts.visible = visible;
    if (opacity !== undefined) opts.opacity = opacity;
    if (minZoom !== undefined) opts.minZoom = minZoom;
    if (maxZoom !== undefined) opts.maxZoom = maxZoom;
    if (zIndex !== undefined) opts.zIndex = zIndex;
    if (enablePicked !== undefined) opts.enablePicked = enablePicked;
    if (autoSelect !== undefined) opts.autoSelect = autoSelect;
    if (popEvent !== undefined) opts.popEvent = popEvent;
    if (pickWidth !== undefined) opts.pickWidth = pickWidth;
    if (pickHeight !== undefined) opts.pickHeight = pickHeight;

    const handle = driver.createPointShapeLayer(opts);
    if (!handle) return;
    rawRef.current = (handle as any).raw;
    appliedStyleKeyRef.current = styleKey;
    appliedStyleKeysRef.current = style ? Object.keys(style) : [];
    driver.addLayer(map, handle);

    if (data && rawRef.current) {
      try { rawRef.current.setData?.(data); layerData.markApplied(); } catch (e) { debugWarn('PointShapeLayer.setData', e); }
    }

    return () => {
      driver.removeLayer(map, handle);
      rawRef.current = null;
      appliedStyleKeyRef.current = null;
      appliedStyleKeysRef.current = [];
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, driver, ctorKey]);

  // style 变化 → raw.setStyleOptions（不重建）；实例不支持 / 删除某个样式键时回退重建
  useEffect(() => {
    if (!rawRef.current) return;
    if (appliedStyleKeyRef.current === styleKey) return;
    const nextKeys = style ? Object.keys(style) : [];
    // SDK 的 setStyleOptions 是浅合并：删掉某个键时旧值会残留，只能整层重建回默认样式
    const removedKey = appliedStyleKeysRef.current.some((k) => !nextKeys.includes(k));
    if (!style || removedKey) {
      setStyleFallbackTick(t => t + 1);
      return;
    }
    const raw = rawRef.current;
    if (typeof raw.setStyleOptions === 'function') {
      try {
        raw.setStyleOptions(style);
        raw.doOnceDraw?.();
        appliedStyleKeyRef.current = styleKey;
        appliedStyleKeysRef.current = nextKeys;
      } catch { /* ignore，下次 styleKey 变化再试 */ }
    } else {
      setStyleFallbackTick(t => t + 1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [styleKey]);

  return null;
});
