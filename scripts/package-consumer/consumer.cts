import api = require('@baidumap/react-bmap');
import react = require('react');

const ref = react.createRef<api.MapRef>();
const point: api.Point = { lng: 116.4, lat: 39.9 };
const zoom: number | undefined = ref.current?.getMaxZoom();
react.createElement(api.Map, { center: point, zoom, ref });

function useConsumerGeocoder(): Promise<(api.Point | null)[]> {
  const driver = api.useDriver();
  if (driver?.version === '4.0') new driver.rawSDK.Map('map').setTheme('dark');
  return api.useGeocoder().getPoints(['北京']);
}

export { useConsumerGeocoder };
