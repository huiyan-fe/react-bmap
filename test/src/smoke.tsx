/// <reference types="vite/client" />
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { BMapProvider, Map as BMap, PointLayer } from '@baidumap/react-bmap';
import type { MapRef, VisualLayerRef } from '@baidumap/react-bmap';

const ak = import.meta.env.VITE_E2E_BMAP_AK;
const mode = new URLSearchParams(location.search).get('mode');
const version = mode === 'v3' ? '3.0' : '4.0';
const center = { lng: 116.404, lat: 39.915 };
const pointData = {
  type: 'FeatureCollection',
  features: [{
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [center.lng, center.lat] },
    properties: { id: 1 },
  }],
};
const params = {};
type RawLayer = { setData(data: unknown, options?: object): unknown };

function PointProbe() {
  const layer = useRef<VisualLayerRef>(null);
  const initial = useRef<RawLayer | null>(null);
  const [useParams, setUseParams] = useState(false);
  const [lastCall, setLastCall] = useState('waiting');
  const [sameLayer, setSameLayer] = useState(false);

  useEffect(() => {
    const raw = layer.current?.getRaw() as RawLayer | undefined;
    if (!raw || typeof raw.setData !== 'function') return;
    initial.current = raw;
    const original = raw.setData;
    raw.setData = function (data, options) {
      const result = original.call(this, data, options);
      setLastCall(data !== pointData ? 'different-data' : options === params ? 'with-params' : options === undefined ? 'without-params' : 'different-params');
      return result;
    };
    setLastCall('observing');
    return () => { raw.setData = original; };
  }, []);

  useEffect(() => {
    setSameLayer(Boolean(initial.current && initial.current === layer.current?.getRaw()));
  }, [useParams, lastCall]);

  return <>
    {createPortal(<>
      <button type="button" onClick={() => setUseParams(value => !value)}>切换 setDataParams</button>
      <output data-testid="layer-call">{lastCall}</output>
      <output data-testid="same-layer">{String(sameLayer)}</output>
    </>, document.getElementById('layer-controls')!)}
    <PointLayer ref={layer} data={pointData} dataKey={1} setDataParams={useParams ? params : undefined}
      shape="circle" size={42} fillColor="#ff00ff" fillOpacity={1} />
  </>;
}

function Smoke() {
  const [changed, setChanged] = useState(false);
  const [conflicts, setConflicts] = useState(0);
  const [ready, setReady] = useState(0);
  const [mounted, setMounted] = useState(true);
  const [showLayer, setShowLayer] = useState(true);
  const [view, setView] = useState('');
  const map = useRef<MapRef>(null);
  const layerMode = mode === 'layer';
  const readView = () => {
    const current = map.current;
    if (!current) return;
    const p = current.getCenter();
    setView(`${p.lng.toFixed(5)},${p.lat.toFixed(5)},${current.getZoom().toFixed(1)}`);
  };

  return <>
    <button onClick={() => setChanged(true)}>请求不同启动配置</button>
    <button onClick={() => map.current?.setZoom(13)}>设置缩放 13</button>
    <button onClick={readView}>读取视角</button>
    <button onClick={() => setMounted(false)}>卸载地图</button>
    {layerMode && <button onClick={() => setShowLayer(false)}>移除点图层</button>}
    <output data-testid="view">{view}</output>
    <output data-testid="conflicts">{conflicts}</output>
    <output data-testid="ready">{ready}</output>
    <div id="layer-controls" />
    {mounted && <BMapProvider ak={ak} version={version} timeout={25_000}
      globalConfig={version === '3.0' ? undefined
        : changed ? { apiVersion: '4.0', coordType: 'gcj02' }
        : mode === 'compat' ? { apiVersion: '4.0', coordType: 'bd09ll' } : undefined}
      onLoadConflict={() => setConflicts(n => n + 1)}
      fallback={<p data-testid="loading">SDK loading</p>}
      errorFallback={<p data-testid="sdk-error">SDK failed to load (check AK, whitelist and network)</p>}
      onError={() => { /* SDK failures are surfaced by the error fallback without logging the AK. */ }}>
      <div data-testid="map" style={{ width: 480, height: 360 }}>
        <BMap ref={map} defaultCenter={center} defaultZoom={12} style={{ width: '100%', height: '100%' }}
          onReady={() => setReady(n => n + 1)}>
          {layerMode && showLayer && <PointProbe />}
        </BMap>
      </div>
    </BMapProvider>}
  </>;
}

createRoot(document.getElementById('root')!).render(
  ak ? <Smoke /> : <p data-testid="sdk-error">Missing E2E_BMAP_AK</p>,
);
