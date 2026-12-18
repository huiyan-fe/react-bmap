/**
 * 图层数据 diff 的统一入口。
 *
 * 默认按引用比较（O(1)），不在 render 期间序列化 data。大数据/每帧重建数据对象时，
 * 调用方可以传 dataKey 自行管理版本号：只比较 dataKey，完全不看 data 引用。
 *
 * 约定：创建图层时如果已经 setData 过，创建逻辑要调用 markApplied()，避免首帧重复下发。
 * data 从有值变为 undefined 时触发 onRemove：数据图层统一清空（raw.clearData()），
 * 避免「工厂图层变空、手写/可视化图层保留旧数据」的语义分裂。
 */
import { useEffect, useRef } from 'react';

export interface UseLayerDataOptions<T> {
  /**
   * 逃生舱：用户自管版本号。提供时只做 Object.is 比较，不比较 data 引用。
   * 适合 1w+ 要素：数据对象原地复用，内容变化时递增版本号即可。
   */
  dataKey?: string | number;
  /** 数据版本之外，调用 setData 时使用的参数版本。 */
  paramsKey?: string;
  /** data 版本变化时调用（首帧已在创建逻辑里下发过的，通过 markApplied 跳过） */
  apply: (data: T) => void;
  /** data 从有值变为 undefined 时调用（需要清空/重建的图层自行处理） */
  onRemove?: () => void;
}

export interface LayerDataController {
  /** 当前数据版本（默认是 data 引用，传了 dataKey 则是 dataKey） */
  key: unknown;
  /** 创建期已随构造下发数据时调用，避免首帧重复 setData */
  markApplied(): void;
}

const UNSET = Symbol('react-bmap.layerData.unset');

export function useLayerData<T>(
  data: T | undefined,
  options: UseLayerDataOptions<T>,
): LayerDataController {
  const key = options.dataKey !== undefined ? options.dataKey : data;
  const { paramsKey } = options;
  const hasData = data !== undefined;
  const appliedRef = useRef<{ key: unknown; paramsKey?: string } | typeof UNSET>(UNSET);
  // apply / onRemove 每次 render 都是新闭包，用 ref 读取最新的一份，避免进 effect 依赖
  const applyRef = useRef(options.apply);
  applyRef.current = options.apply;
  const onRemoveRef = useRef(options.onRemove);
  onRemoveRef.current = options.onRemove;

  useEffect(() => {
    if (!hasData) {
      // 有值 → undefined：交给图层决定清空还是重建
      if (appliedRef.current !== UNSET) {
        appliedRef.current = UNSET;
        onRemoveRef.current?.();
      }
      return;
    }
    const applied = appliedRef.current;
    if (applied !== UNSET && Object.is(applied.key, key) && applied.paramsKey === paramsKey) return;
    applyRef.current(data as T);
    appliedRef.current = { key, paramsKey };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, hasData, paramsKey]);

  const markApplied = () => { appliedRef.current = { key, paramsKey }; };

  return { key, markApplied };
}
