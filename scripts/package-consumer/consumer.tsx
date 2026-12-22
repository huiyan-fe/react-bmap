import { createRef } from 'react';
import { BMapProvider, createDriver, Map, PointLayer, useBMapContext, useDriver, useGeocoder, useMap } from '@baidumap/react-bmap';
import type { MapRef, Point } from '@baidumap/react-bmap';

const center: Point = { lng: 116.4, lat: 39.9 };
const ref = createRef<MapRef>();
ref.current?.zoomTo(12);

export function useSDK() {
  const handle = useMap();
  if (handle?.version === '4.0') handle.raw.setTheme('light');
  const ctx = useBMapContext();
  if (ctx.status === 'ready' && ctx.version === '4.0') {
    const SDK = ctx.driver.rawSDK;
    new SDK.Map('map').setTheme('dark');
    // @ts-expect-error 不能把 SDK 推断成 any
    new SDK.MissingClass();
  }
  const driver = useDriver();
  if (driver?.version === '4.0') new driver.rawSDK.PointLayer();
  if (driver?.version === '3.0') {
    // @ts-expect-error 3.0 不应拿到 4.0 专有图层
    new driver.rawSDK.PointLayer();
  }
  const local = createDriver('4.0', { Point: BMap.Point }, { unsupportedBehavior: 'warn' });
  new local.rawSDK.Point(116, 40);
  // @ts-expect-error 自定义 SDK 只提供了 Point
  new local.rawSDK.Map('map');
}

export function Consumer() {
  const { getPoints } = useGeocoder();
  const result: Promise<(Point | null)[]> = getPoints(['北京']);
  void result;

  return (
    <BMapProvider ak="unused" version="4.0">
      <Map ref={ref} center={center} zoom={12} onReady={map => {
        if (map.version === '4.0') map.raw.setTilt(30);
        if (map.version === '3.0') {
          // @ts-expect-error 3.0 不支持俯仰
          map.raw.setTilt(30);
        }
      }}>
        <PointLayer />
      </Map>
    </BMapProvider>
  );
}
