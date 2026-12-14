/**
 * Overlay position 更新：不再序列化 position；挂载时构造已带坐标，首帧不重复 setOverlayPosition。
 */
import { describe, it, expect } from 'vitest';
import { createOverlayComponent } from '../createComponent';
import { renderInMapContext } from '../../__tests__/renderWithMap';
import { makeFakeDriver } from '../../__tests__/fakeDriver';
import type { Point } from '../../types';

const PosOverlay = createOverlayComponent<{ position?: Point }>({
  displayName: 'PosOverlay',
  factory: (d, p) => d.createMarker(p.position as Point, {}),
  positionProp: 'position',
});

describe('Overlay position 更新', () => {
  it('内联新对象但坐标相同 → 不调 setOverlayPosition；坐标变化才调', () => {
    const driver = makeFakeDriver({ loaded: true });
    const { rerender } = renderInMapContext(<PosOverlay position={{ lng: 1, lat: 2 }} />, { driver });
    expect(driver.setOverlayPosition).not.toHaveBeenCalled();

    rerender(<PosOverlay position={{ lng: 1, lat: 2 }} />);
    expect(driver.setOverlayPosition).not.toHaveBeenCalled();

    rerender(<PosOverlay position={{ lng: 1, lat: 3 }} />);
    expect(driver.setOverlayPosition).toHaveBeenCalledTimes(1);
  });
});
