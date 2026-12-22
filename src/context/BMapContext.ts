import { createContext, useContext } from 'react';
import type { BMapSDKByVersion, BMapVersion as SDKVersion } from '@baidumap/jsapi-loader';
import type { BMapVersion, LoaderStatus, MapHandle } from '../types';
import type { BMapDriver } from '../drivers/types';

// Loader 1.0.0 只声明了版本。升级后由 Loader 自己提供各版本的 SDK 类型。
declare module '@baidumap/jsapi-loader' {
  interface BMapSDKByVersion {}
}

type SDKFor<V extends SDKVersion> = V extends keyof BMapSDKByVersion
  ? BMapSDKByVersion[V]
  : V extends '4.0' ? typeof BMap : unknown;

type MapFor<V extends SDKVersion> = MapHandle & {
  readonly version: V;
  readonly raw: SDKFor<V> extends { Map: new (...args: any[]) => infer M } ? M : unknown;
};

/** 只标注真实地图，街景等复用 MapHandle 的对象仍保留原来的类型。 */
export type ReadyMapHandle = { [V in SDKVersion]: MapFor<V> }[SDKVersion];

interface LoadedDriver<V extends SDKVersion> extends BMapDriver {
  readonly version: V;
  readonly rawSDK: SDKFor<V>;
  createMap(container: HTMLElement, options: unknown): MapFor<V>;
}

export interface BMapContextValue {
  status: LoaderStatus;
  driver: BMapDriver | null;
  version: BMapVersion;
  error: Error | null;
}

export const BMapContext = createContext<BMapContextValue>({
  status: 'loading',
  driver: null,
  version: '4.0',
  error: null,
});

// Provider 复用页面已有的 SDK 时，实际版本可能与本次传入的 version 不同。
type LoadedContext = {
  [V in SDKVersion]: {
    status: 'ready';
    version: V;
    driver: LoadedDriver<V>;
    error: null;
  }
}[SDKVersion];

export type BMapContextResult = LoadedContext
  | (BMapContextValue & { status: 'loading' | 'error'; driver: null });

export function useBMapContext(): BMapContextResult {
  return useContext(BMapContext) as BMapContextResult;
}
