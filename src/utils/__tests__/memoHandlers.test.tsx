/**
 * memo 命中时（父级只换了事件回调）：
 * - 内层组件不重渲染
 * - 事件分发读到的仍是 Outer 刷新的最新 props，不会拿到旧闭包
 */
import { describe, it, expect, vi } from 'vitest';
import { Marker } from '../../components/Overlay';
import { CityListControl } from '../../components/Control';
import { MVTLayer } from '../../components/Layer';
import { PointLayer } from '../../components/Layer/VisualLayers';
import { renderInMapContext } from '../../__tests__/renderWithMap';
import { makeFakeDriver } from '../../__tests__/fakeDriver';

const POS = { lng: 116.4, lat: 39.9 };

describe('memo 命中后事件回调保持最新', () => {
  it('Overlay（Marker）：onClick 换闭包后触发新回调', () => {
    const driver = makeFakeDriver({ loaded: true });
    const a = vi.fn();
    const b = vi.fn();
    const { rerender } = renderInMapContext(<Marker position={POS} onClick={a} />, { driver });

    rerender(<Marker position={POS} onClick={b} />);
    driver.__emit('click', {});
    expect(a).not.toHaveBeenCalled();
    expect(b).toHaveBeenCalledTimes(1);
  });

  it('Overlay（Marker）：非事件 prop 变化仍会下发', () => {
    const driver = makeFakeDriver({ loaded: true });
    const { rerender } = renderInMapContext(<Marker position={POS} title="a" />, { driver });
    (driver.setOverlayOptions as ReturnType<typeof vi.fn>).mockClear();

    rerender(<Marker position={POS} title="b" />);
    expect(driver.setOverlayOptions).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ title: 'b' }));
  });

  it('Control（CityListControl）：onOpen 换闭包后触发新回调', () => {
    const driver = makeFakeDriver({ loaded: true });
    driver.createCityListControl = vi.fn(() => ({ __brand: 'ControlHandle', type: 'cityList', raw: {} }));
    const a = vi.fn();
    const b = vi.fn();
    const { rerender } = renderInMapContext(<CityListControl onOpen={a} />, { driver });

    rerender(<CityListControl onOpen={b} />);
    driver.__emit('onopen', {});
    expect(a).not.toHaveBeenCalled();
    expect(b).toHaveBeenCalledTimes(1);
  });

  it('Layer（MVTLayer）：onclick 换闭包后触发新回调', () => {
    const driver = makeFakeDriver({ loaded: true });
    driver.createMVTLayer = vi.fn(() => ({ __brand: 'LayerHandle', kind: 'custom', raw: {} }));
    const a = vi.fn();
    const b = vi.fn();
    const { rerender } = renderInMapContext(
      <MVTLayer tileUrlTemplate="https://example.com/[z]/[x]/[y].pbf" onclick={a} />,
      { driver },
    );

    rerender(<MVTLayer tileUrlTemplate="https://example.com/[z]/[x]/[y].pbf" onclick={b} />);
    driver.__emit('click', {});
    expect(a).not.toHaveBeenCalled();
    expect(b).toHaveBeenCalledTimes(1);
  });

  it('可视化图层（PointLayer）：onClick 换闭包后触发新回调', () => {
    const driver = makeFakeDriver({ loaded: true });
    driver.createPointLayer = vi.fn(() => ({ __brand: 'LayerHandle', kind: 'custom', raw: {} }));
    const a = vi.fn();
    const b = vi.fn();
    const { rerender } = renderInMapContext(<PointLayer onClick={a} />, { driver });

    rerender(<PointLayer onClick={b} />);
    driver.__emit('click', {});
    expect(a).not.toHaveBeenCalled();
    expect(b).toHaveBeenCalledTimes(1);
  });
});
