import { act, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BMapContextValue } from '../../context/BMapContext';

const { load } = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock('@baidumap/jsapi-loader', () => ({ default: { load } }));

let useBMapContext: typeof import('../../context/BMapContext').useBMapContext;
beforeEach(async () => {
  vi.resetModules(); // Each test starts with an empty real registry.
  load.mockReset();
  ({ useBMapContext } = await import('../../context/BMapContext'));
});

function Probe({ name, onDriver }: { name: string; onDriver?: (driver: BMapContextValue['driver']) => void }) {
  const { version, driver } = useBMapContext();
  useEffect(() => { onDriver?.(driver); }, [onDriver, driver]);
  return <output aria-label={name}>{version}</output>;
}

describe('BMapProvider 与 JSAPI loader 集成', () => {
  it('先加载 3.0 时，后挂载的默认 Provider 也拿到 3.0 的版本和 SDK', async () => {
    const { BMapProvider } = await import('../BMapProvider');
    const sdk = { Point: class Point {} };
    load.mockResolvedValue(sdk);
    const onLoadConflict = vi.fn();
    const onDriver = vi.fn();
    const { unmount } = render(
      <BMapProvider ak="ak" version="3.0">
        <Probe name="first" />
      </BMapProvider>,
    );
    expect(await screen.findByLabelText('first')).toHaveTextContent('3.0');
    unmount();
    render(
      <BMapProvider ak="ak" onLoadConflict={onLoadConflict}>
        <Probe name="second" onDriver={onDriver} />
      </BMapProvider>,
    );
    expect(await screen.findByLabelText('second')).toHaveTextContent('3.0');
    expect(onDriver).toHaveBeenCalledWith(expect.objectContaining({ version: '3.0', rawSDK: sdk }));
    expect(onLoadConflict).toHaveBeenCalledOnce();
    expect(load).toHaveBeenCalledOnce();
  });

  it('并发挂载且加载配置按值相同时，只发起一次 SDK 加载', async () => {
    const { BMapProvider } = await import('../BMapProvider');
    let resolve!: (sdk: object) => void;
    load.mockReturnValue(new Promise<object>(r => { resolve = r; }));
    render(
      <>
        <BMapProvider ak="ak" globalConfig={{ a: 1, b: 2 }} fallback={<span>loading-one</span>}>
          <Probe name="first" />
        </BMapProvider>
        <BMapProvider ak="ak" globalConfig={{ b: 2, a: 1 }} fallback={<span>loading-two</span>}>
          <Probe name="second" />
        </BMapProvider>
      </>,
    );
    expect(screen.getByText('loading-one')).toBeInTheDocument();
    expect(screen.getByText('loading-two')).toBeInTheDocument();
    await act(async () => { await vi.dynamicImportSettled(); });
    expect(load).toHaveBeenCalledTimes(1);
    await act(async () => { resolve({}); });
    expect(screen.getByLabelText('first')).toHaveTextContent('4.0');
    expect(screen.getByLabelText('second')).toHaveTextContent('4.0');
  });

  it.each([
    { globalConfig: { coordType: 'gcj02' } },
    { ak: 'other-ak', version: '3.0' as const },
  ])('启动配置冲突 %j → 报告冲突，保留 SDK 和已挂载子树', async (change) => {
    const { BMapProvider } = await import('../BMapProvider');
    load.mockResolvedValue({});
    const onLoadConflict = vi.fn();
    const onDriver = vi.fn();
    const initial = { ak: 'ak', globalConfig: { coordType: 'bd09ll' } };
    const tree = (props: typeof change = {}) => (
      <BMapProvider {...initial} {...props} onLoadConflict={onLoadConflict} fallback="loading-map">
        <Probe name="map-state" onDriver={onDriver} />
      </BMapProvider>
    );
    const { rerender } = render(tree());
    const node = await screen.findByLabelText('map-state');
    await act(async () => { rerender(tree(change)); });

    expect(screen.getByLabelText('map-state')).toBe(node);
    expect(node).toHaveTextContent('4.0');
    expect(onDriver).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('loading-map')).not.toBeInTheDocument();
    expect(onLoadConflict).toHaveBeenCalledTimes(1);
    expect(onLoadConflict).toHaveBeenCalledWith(
      expect.objectContaining(initial), expect.objectContaining(change),
    );
    expect(load).toHaveBeenCalledTimes(1);
  });
});
