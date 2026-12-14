/**
 * FillLayer 运行时 style：描边由 SDK 内部 attach LineLayer 绘制，
 * style 变化必须同时同步给 raw.attach，否则 border/stroke 属性切不动。
 */
import { describe, it, expect, vi } from 'vitest';
import { FillLayer } from '../FillLayer';
import { renderInMapContext } from '../../../__tests__/renderWithMap';
import { makeFakeDriver } from '../../../__tests__/fakeDriver';

function setup() {
  const driver = makeFakeDriver({ loaded: true });
  const raws: Array<Record<string, any>> = [];
  driver.createFillLayer = vi.fn(() => {
    const raw = {
      setStyleOptions: vi.fn(),
      doOnceDraw: vi.fn(),
      setData: vi.fn(),
      attach: { setStyleOptions: vi.fn(), doOnceDraw: vi.fn() },
    };
    raws.push(raw);
    return { __brand: 'LayerHandle', kind: 'custom', raw };
  });
  return { driver, raws };
}

describe('FillLayer style', () => {
  it('style 变化时同步给 raw 和内部 attach LineLayer', () => {
    const { driver, raws } = setup();
    const { rerender } = renderInMapContext(
      <FillLayer style={{ borderColor: '#111', borderWeight: 2 }} />,
      { driver },
    );
    raws[0].setStyleOptions.mockClear();
    raws[0].attach.setStyleOptions.mockClear();
    raws[0].attach.doOnceDraw.mockClear();

    const next = { borderColor: '#f00', borderWeight: 8 };
    rerender(<FillLayer style={next} />);
    expect(raws.length).toBe(1);
    expect(raws[0].setStyleOptions).toHaveBeenCalledWith(next);
    expect(raws[0].attach.setStyleOptions).toHaveBeenCalledWith(next);
    expect(raws[0].attach.doOnceDraw).toHaveBeenCalled();
  });
});
