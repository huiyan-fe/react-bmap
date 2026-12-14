import { describe, it, expect, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { useLayerData } from '../useLayerData';

const A = { id: 'a' };
const B = { id: 'b' };

describe('useLayerData', () => {
  it('默认按引用比较：同引用不重复下发，新引用下发', () => {
    const apply = vi.fn();
    const { rerender } = renderHook(
      ({ data }: { data: object }) => useLayerData(data, { apply }),
      { initialProps: { data: A } },
    );
    expect(apply).toHaveBeenCalledTimes(1);
    expect(apply).toHaveBeenLastCalledWith(A);

    rerender({ data: A });
    expect(apply).toHaveBeenCalledTimes(1);

    rerender({ data: B });
    expect(apply).toHaveBeenCalledTimes(2);
    expect(apply).toHaveBeenLastCalledWith(B);
  });

  it('传 dataKey 时只比较版本号，data 新引用不触发', () => {
    const apply = vi.fn();
    const { rerender } = renderHook(
      ({ data, dataKey }: { data: object; dataKey: number }) => useLayerData(data, { dataKey, apply }),
      { initialProps: { data: A, dataKey: 1 } },
    );
    expect(apply).toHaveBeenCalledTimes(1);

    rerender({ data: B, dataKey: 1 });
    expect(apply).toHaveBeenCalledTimes(1);

    rerender({ data: B, dataKey: 2 });
    expect(apply).toHaveBeenCalledTimes(2);
    expect(apply).toHaveBeenLastCalledWith(B);
  });

  it('markApplied 后首帧不重复下发（创建期已 setData 的场景）', () => {
    const apply = vi.fn();
    const { rerender } = renderHook(
      ({ data }: { data: object }) => {
        const ctrl = useLayerData(data, { apply });
        // 模拟创建 effect：首帧数据已随构造下发
        useLayoutEffect(() => { ctrl.markApplied(); }, []);
        return ctrl;
      },
      { initialProps: { data: A } },
    );
    expect(apply).not.toHaveBeenCalled();

    rerender({ data: B });
    expect(apply).toHaveBeenCalledTimes(1);
    expect(apply).toHaveBeenLastCalledWith(B);
  });

  it('data 变为 undefined → onRemove 只触发一次；重新给数据会再次下发', () => {
    const apply = vi.fn();
    const onRemove = vi.fn();
    const { rerender } = renderHook(
      ({ data }: { data: object | undefined }) => useLayerData(data, { apply, onRemove }),
      { initialProps: { data: A as object | undefined } },
    );
    expect(apply).toHaveBeenCalledTimes(1);

    rerender({ data: undefined });
    expect(onRemove).toHaveBeenCalledTimes(1);

    rerender({ data: undefined });
    expect(onRemove).toHaveBeenCalledTimes(1);

    rerender({ data: A });
    expect(apply).toHaveBeenCalledTimes(2);
  });
});
