import { createRef } from 'react';
import { BMapProvider, Map, PointLayer, useGeocoder } from '@baidumap/react-bmap';
import type { MapRef, Point } from '@baidumap/react-bmap';

const center: Point = { lng: 116.4, lat: 39.9 };
const ref = createRef<MapRef>();
ref.current?.zoomTo(12);

export function Consumer() {
  const { getPoints } = useGeocoder();
  const result: Promise<(Point | null)[]> = getPoints(['北京']);
  void result;

  return (
    <BMapProvider ak="unused" version="4.0">
      <Map ref={ref} center={center} zoom={12}>
        <PointLayer />
      </Map>
    </BMapProvider>
  );
}
