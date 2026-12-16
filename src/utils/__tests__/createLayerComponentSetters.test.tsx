import { describe, it, expect, vi } from 'vitest';
import { createLayerComponent } from '../createComponent';
import { renderInMapContext } from '../../__tests__/renderWithMap';
import { makeFakeDriver } from '../../__tests__/fakeDriver';

interface P {
  dataSource?: object;
  visible?: boolean;
  opacity?: number;
  foo?: string;
  markerStyle?: object;
  polylineStyle?: object;
  opts?: object;
}

const DATA_A = { type: 'FeatureCollection', features: [] };
const DATA_B = { type: 'FeatureCollection', features: [] };

function setup(opts: { withSetters?: boolean; withResetStyle?: boolean } = {}) {
  const withSetters = opts.withSetters !== false;
  const withResetStyle = opts.withResetStyle !== false;
  const raws: Array<Record<string, any>> = [];
  const factory = vi.fn(() => {
    const raw: Record<string, any> = withSetters
      ? { setData: vi.fn(), setVisible: vi.fn(), setOpacity: vi.fn(), setOptions: vi.fn(), clearData: vi.fn() }
      : {};
    if (withSetters && withResetStyle) raw.resetStyle = vi.fn();
    raws.push(raw);
    return { __brand: 'LayerHandle', kind: 'custom', raw };
  });
  const Comp = createLayerComponent<P>({
    factory,
    dataProp: 'dataSource',
    setterProps: { visible: 'setVisible', opacity: 'setOpacity', opts: 'setOptions' },
    styleProps: { props: ['markerStyle', 'polylineStyle'] },
    displayName: 'TestLayer',
  });
  const driver = makeFakeDriver({ loaded: true });
  return { Comp, factory, raws, driver };
}

describe('createLayerComponent setterProps / dataProp', () => {
  it('dataSource 换引用且有 setData → 只调 setData，不重建', () => {
    const { Comp, factory, raws, driver } = setup();
    const { rerender } = renderInMapContext(<Comp dataSource={DATA_A} />, { driver });

    rerender(<Comp dataSource={DATA_B} />);
    expect(factory).toHaveBeenCalledTimes(1);
    expect(raws[0].setData).toHaveBeenCalledWith(DATA_B);
    expect(driver.removeLayer).not.toHaveBeenCalled();
  });

  it('dataSource 同引用 → 不重复 setData', () => {
    const { Comp, raws, driver } = setup();
    const { rerender } = renderInMapContext(<Comp dataSource={DATA_A} />, { driver });
    (raws[0].setData as ReturnType<typeof vi.fn>).mockClear();

    rerender(<Comp dataSource={DATA_A} />);
    expect(raws[0].setData).not.toHaveBeenCalled();
  });

  it('dataSource 变化但 raw 没有 setData → 回退重建', () => {
    const { Comp, factory, driver } = setup({ withSetters: false });
    const { rerender } = renderInMapContext(<Comp dataSource={DATA_A} />, { driver });
    expect(factory).toHaveBeenCalledTimes(1);

    rerender(<Comp dataSource={DATA_B} />);
    expect(factory).toHaveBeenCalledTimes(2);
    expect(driver.removeLayer).toHaveBeenCalledTimes(1);
  });

  it('visible 变化且有 setVisible → 只调 setter，不重建', () => {
    const { Comp, factory, raws, driver } = setup();
    const { rerender } = renderInMapContext(<Comp visible />, { driver });

    rerender(<Comp visible={false} />);
    expect(factory).toHaveBeenCalledTimes(1);
    expect(raws[0].setVisible).toHaveBeenCalledWith(false);
    expect(driver.removeLayer).not.toHaveBeenCalled();
  });

  it('opacity 变化但 raw 没有 setOpacity → 回退重建', () => {
    const { Comp, factory, driver } = setup({ withSetters: false });
    const { rerender } = renderInMapContext(<Comp opacity={1} />, { driver });

    rerender(<Comp opacity={0.5} />);
    expect(factory).toHaveBeenCalledTimes(2);
    expect(driver.removeLayer).toHaveBeenCalledTimes(1);
  });

  it('构造期 prop（foo）变化仍然重建', () => {
    const { Comp, factory, driver } = setup();
    const { rerender } = renderInMapContext(<Comp foo="a" />, { driver });

    rerender(<Comp foo="b" />);
    expect(factory).toHaveBeenCalledTimes(2);
    expect(driver.removeLayer).toHaveBeenCalledTimes(1);
  });

  it('dataSource 被移除 → clearData，不重建', () => {
    const { Comp, factory, raws, driver } = setup();
    const { rerender } = renderInMapContext(<Comp dataSource={DATA_A} />, { driver });

    rerender(<Comp />);
    expect(factory).toHaveBeenCalledTimes(1);
    expect(raws[0].clearData).toHaveBeenCalledTimes(1);
    expect(driver.removeLayer).not.toHaveBeenCalled();
  });

  it('dataSource 被移除但实例没有 clearData → 回退重建', () => {
    const { Comp, factory, driver } = setup({ withSetters: false });
    const { rerender } = renderInMapContext(<Comp dataSource={DATA_A} />, { driver });

    rerender(<Comp />);
    expect(factory).toHaveBeenCalledTimes(2);
    expect(driver.removeLayer).toHaveBeenCalledTimes(1);
  });

  it('styleProps 变化 → 写回 raw 同名属性 + resetStyle，不重建', () => {
    const { Comp, factory, raws, driver } = setup();
    const styleA = { strokeColor: '#111' };
    const styleB = { strokeColor: '#222' };
    const { rerender } = renderInMapContext(
      <Comp markerStyle={styleA} polylineStyle={styleA} />,
      { driver },
    );
    (raws[0].resetStyle as ReturnType<typeof vi.fn>).mockClear();

    rerender(<Comp markerStyle={styleB} polylineStyle={styleB} />);
    expect(factory).toHaveBeenCalledTimes(1);
    expect(raws[0].markerStyle).toBe(styleB);
    expect(raws[0].polylineStyle).toBe(styleB);
    expect(raws[0].resetStyle).toHaveBeenCalledTimes(1);
    expect(driver.removeLayer).not.toHaveBeenCalled();
  });

  it('styleProps 内容相同（新引用）→ 不重复 resetStyle', () => {
    const { Comp, raws, driver } = setup();
    const { rerender } = renderInMapContext(
      <Comp markerStyle={{ color: '#111' }} polylineStyle={{ color: '#111' }} />,
      { driver },
    );
    (raws[0].resetStyle as ReturnType<typeof vi.fn>).mockClear();

    rerender(<Comp markerStyle={{ color: '#111' }} polylineStyle={{ color: '#111' }} />);
    expect(raws[0].resetStyle).not.toHaveBeenCalled();
  });

  it('未传的可选样式属性不影响其它样式更新', () => {
    const { Comp, factory, raws, driver } = setup();
    const { rerender } = renderInMapContext(<Comp markerStyle={{ color: '#111' }} />, { driver });

    rerender(<Comp markerStyle={{ color: '#222' }} />);
    expect(factory).toHaveBeenCalledTimes(1);
    expect(raws[0].resetStyle).toHaveBeenCalledTimes(1);
    expect(driver.removeLayer).not.toHaveBeenCalled();
  });

  it('styleProps 变化但 raw 没有 resetStyle → 回退重建', () => {
    const { Comp, factory, driver } = setup({ withResetStyle: false });
    const { rerender } = renderInMapContext(<Comp markerStyle={{ color: '#111' }} />, { driver });

    rerender(<Comp markerStyle={{ color: '#222' }} />);
    expect(factory).toHaveBeenCalledTimes(2);
    expect(driver.removeLayer).toHaveBeenCalledTimes(1);
  });

  it('styleProps 被移除 → 重建', () => {
    const { Comp, factory, driver } = setup();
    const { rerender } = renderInMapContext(<Comp markerStyle={{ color: '#111' }} />, { driver });

    rerender(<Comp />);
    expect(factory).toHaveBeenCalledTimes(2);
    expect(driver.removeLayer).toHaveBeenCalledTimes(1);
  });

  it('setterProps 按值比较：内容相同的新对象不重复调 setter', () => {
    const { Comp, raws, driver } = setup();
    const { rerender } = renderInMapContext(<Comp opts={{ color: '#111' }} />, { driver });
    (raws[0].setOptions as ReturnType<typeof vi.fn>).mockClear();

    rerender(<Comp opts={{ color: '#111' }} />);
    expect(raws[0].setOptions).not.toHaveBeenCalled();
  });

  it('setterProps 值有变化 → 调 setter，不重建', () => {
    const { Comp, factory, raws, driver } = setup();
    const { rerender } = renderInMapContext(<Comp opts={{ color: '#111' }} />, { driver });

    rerender(<Comp opts={{ color: '#222' }} />);
    expect(factory).toHaveBeenCalledTimes(1);
    expect(raws[0].setOptions).toHaveBeenCalledWith({ color: '#222' });
    expect(driver.removeLayer).not.toHaveBeenCalled();
  });
});

describe('createLayerComponent styleProps.apply', () => {
  function setupApply(applyResult: boolean) {
    const raws: Array<Record<string, any>> = [];
    const apply = vi.fn(() => applyResult);
    const factory = vi.fn(() => {
      const raw: Record<string, any> = {};
      raws.push(raw);
      return { __brand: 'LayerHandle', kind: 'custom', raw };
    });
    const Comp = createLayerComponent<P>({
      factory,
      styleProps: { props: ['markerStyle'], apply },
      displayName: 'ApplyLayer',
    });
    return { Comp, factory, raws, apply, driver: makeFakeDriver({ loaded: true }) };
  }

  it('自定义 apply → 传入 raw 和样式值，不重建', () => {
    const { Comp, factory, raws, apply, driver } = setupApply(true);
    const { rerender } = renderInMapContext(<Comp markerStyle={{ color: '#111' }} />, { driver });

    rerender(<Comp markerStyle={{ color: '#222' }} />);
    expect(factory).toHaveBeenCalledTimes(1);
    expect(apply).toHaveBeenCalledWith(raws[0], { markerStyle: { color: '#222' } });
    expect(driver.removeLayer).not.toHaveBeenCalled();
  });

  it('apply 返回 false → 回退重建', () => {
    const { Comp, factory, driver } = setupApply(false);
    const { rerender } = renderInMapContext(<Comp markerStyle={{ color: '#111' }} />, { driver });

    rerender(<Comp markerStyle={{ color: '#222' }} />);
    expect(factory).toHaveBeenCalledTimes(2);
    expect(driver.removeLayer).toHaveBeenCalledTimes(1);
  });
});
