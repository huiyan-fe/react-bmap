/**
 * DeckglLayer：deckProps 变化不再重建 SDK 图层 / Deck，而是走 raw.setProps。
 * deckProps 常含 deck layer 实例，序列化代价大且 Deck 重建不安全。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { DeckglLayer } from '../DeckglLayer';
import { renderInMapContext } from '../../../__tests__/renderWithMap';
import { makeFakeDriver } from '../../../__tests__/fakeDriver';

function setup() {
  const driver = makeFakeDriver({ loaded: true });
  const raws: Array<Record<string, any>> = [];
  driver.createDeckglLayer = vi.fn(() => {
    const raw = { setProps: vi.fn() };
    raws.push(raw);
    return { __brand: 'LayerHandle', kind: 'custom', raw };
  });
  return { driver, raws };
}

describe('DeckglLayer deckProps', () => {
  beforeEach(() => { (globalThis as any).deck = { Deck: class {} }; });
  afterEach(() => { delete (globalThis as any).deck; });

  it('deckProps 新引用 → setProps，不重建图层', () => {
    const { driver, raws } = setup();
    const first = { views: 'v1' };
    const second = { views: 'v2' };
    const { rerender } = renderInMapContext(<DeckglLayer deckProps={first} />, { driver });
    expect(raws.length).toBe(1);

    rerender(<DeckglLayer deckProps={second} />);
    expect(raws.length).toBe(1);
    expect(raws[0].setProps).toHaveBeenCalledWith(second);
    expect(driver.removeLayer).not.toHaveBeenCalled();
  });

  it('deckProps 同引用 → 不重复下发', () => {
    const { driver, raws } = setup();
    const props = { views: 'v1' };
    const { rerender } = renderInMapContext(<DeckglLayer deckProps={props} />, { driver });
    rerender(<DeckglLayer deckProps={props} />);
    expect(raws[0].setProps).not.toHaveBeenCalled();
  });

  it('data 与 deckProps 同时变化 → 合并一次 setProps，data 优先', () => {
    const { driver, raws } = setup();
    const { rerender } = renderInMapContext(
      <DeckglLayer deckProps={{ a: 1 }} data={{ b: 1 }} />,
      { driver },
    );
    raws[0].setProps.mockClear();

    rerender(<DeckglLayer deckProps={{ a: 2 }} data={{ b: 2 }} />);
    expect(raws.length).toBe(1);
    expect(raws[0].setProps).toHaveBeenCalledTimes(1);
    expect(raws[0].setProps).toHaveBeenCalledWith({ a: 2, b: 2 });
  });
});
