/**
 * Overlay path 更新：不再序列化 path，内联新数组但坐标不变时不重复 setOverlayPath。
 */
import { describe, it, expect } from 'vitest';
import { createOverlayComponent } from '../createComponent';
import { renderInMapContext } from '../../__tests__/renderWithMap';
import { makeFakeDriver } from '../../__tests__/fakeDriver';
import type { Point } from '../../types';

const PathOverlay = createOverlayComponent<{ path?: Point[] }>({
  displayName: 'PathOverlay',
  factory: (d) => d.createPolyline([], {}),
  pathProp: 'path',
});

describe('Overlay path 更新', () => {
  it('内联新数组但坐标相同 → 不调 setOverlayPath；坐标变化才调', () => {
    const driver = makeFakeDriver({ loaded: true });
    const { rerender } = renderInMapContext(<PathOverlay path={[{ lng: 1, lat: 2 }]} />, { driver });
    // 挂载时构造函数已带上 path，运行时 effect 首帧不重复下发
    expect(driver.setOverlayPath).not.toHaveBeenCalled();

    rerender(<PathOverlay path={[{ lng: 1, lat: 2 }]} />);
    expect(driver.setOverlayPath).not.toHaveBeenCalled();

    rerender(<PathOverlay path={[{ lng: 1, lat: 3 }]} />);
    expect(driver.setOverlayPath).toHaveBeenCalledTimes(1);
  });
});
