/**
 * GeoJSONLayer 测试页 — v4+。GeoJSON 覆盖物组合图层。
 * 支持点（markerStyle）、线（polylineStyle）、面（polygonStyle）三种几何类型。
 *
 * 注意：markerStyle.icon 需要 SDK BMap.Icon 实例，plain object 会报错。
 * 组件方式不支持传入 SDK Icon 实例，因此 markerStyle 只设置 title 等基本属性。
 * 如需自定义图标，请用 driver.createIcon() 创建后通过 driver 方式调用。
 */
import React, { useEffect, useRef, useState } from 'react';
import { Map, GeoJSONLayer, useCapabilities } from '@baidumap/react-bmap';
import { BEIJING } from '../../TestProvider';

// ─── 数据预设 ───
const POINTS_DATA = {
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', geometry: { type: 'Point', coordinates: [116.404, 39.915] }, properties: { name: '天安门' } },
    { type: 'Feature', geometry: { type: 'Point', coordinates: [116.415, 39.910] }, properties: { name: '故宫' } },
    { type: 'Feature', geometry: { type: 'Point', coordinates: [116.397, 39.913] }, properties: { name: '中山公园' } },
    { type: 'Feature', geometry: { type: 'Point', coordinates: [116.417, 39.928] }, properties: { name: '北海公园' } },
  ],
};

const LINES_DATA = {
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', geometry: { type: 'LineString', coordinates: [[116.390, 39.910], [116.404, 39.915], [116.415, 39.910], [116.425, 39.920]] }, properties: { name: '路线1' } },
    { type: 'Feature', geometry: { type: 'LineString', coordinates: [[116.380, 39.925], [116.400, 39.925], [116.420, 39.925]] }, properties: { name: '路线2' } },
  ],
};

const POLYGONS_DATA = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: [[[116.395, 39.910], [116.410, 39.910], [116.410, 39.920], [116.395, 39.920], [116.395, 39.910]]] },
      properties: { name: '区域A' },
    },
    {
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: [[[116.415, 39.915], [116.430, 39.915], [116.430, 39.925], [116.415, 39.925], [116.415, 39.915]]] },
      properties: { name: '区域B' },
    },
  ],
};

const ALL_DATA = {
  type: 'FeatureCollection',
  features: [...POINTS_DATA.features, ...LINES_DATA.features, ...POLYGONS_DATA.features],
};

const DATA_PRESETS = [
  { label: '点标注', data: POINTS_DATA },
  { label: '线路', data: LINES_DATA },
  { label: '区域', data: POLYGONS_DATA },
  { label: '全部', data: ALL_DATA },
] as const;

const COLORS = ['#1890ff', '#52c41a', '#fa8c16', '#ff4d4f', '#722ed1'];

export function GeoJSONLayerPage() {
  const caps = useCapabilities();
  const supported = caps.has('GeoJSONLayer');
  const [visible, setVisible] = useState(true);
  const [level, setLevel] = useState(0);
  const [dataIdx, setDataIdx] = useState(0);
  const [lineColor, setLineColor] = useState(COLORS[1]);
  const [lineWidth, setLineWidth] = useState(4);
  const [polygonStroke, setPolygonStroke] = useState(COLORS[2]);
  const [polygonFill, setPolygonFill] = useState(COLORS[0]);
  const [polygonOpacity, setPolygonOpacity] = useState(0.3);

  const data = DATA_PRESETS[dataIdx].data;

  // ─── 调用计数：验证 dataSource/visible/level 不再触发重建 ───
  const ZERO = { add: 0, remove: 0, setData: 0, setVisible: 0, setLevel: 0, resetStyle: 0 };
  const countsRef = useRef({ ...ZERO });
  const [counts, setCounts] = useState({ ...ZERO });
  const wrappedRef = useRef(false);
  useEffect(() => {
    const iv = setInterval(() => {
      if (wrappedRef.current) return;
      const G = (globalThis as any).BMapGL || (globalThis as any).BMap;
      const mapProto = G?.Map?.prototype;
      const layerProto = G?.GeoJSONLayer?.prototype;
      if (!mapProto || !layerProto) return;
      wrappedRef.current = true;
      const wrap = (proto: any, name: string, key: keyof typeof ZERO) => {
        const orig = proto[name];
        if (typeof orig !== 'function') return;
        proto[name] = function (...args: unknown[]) {
          countsRef.current[key] += 1;
          return orig.apply(this, args);
        };
      };
      wrap(mapProto, 'addLayer', 'add');
      wrap(mapProto, 'removeLayer', 'remove');
      wrap(layerProto, 'setVisible', 'setVisible');
      wrap(layerProto, 'setLevel', 'setLevel');
      // setData / resetStyle 不能马上包：SDK 初始的这两个方法只是把参数放进 _queryList
      // 排队，等异步 layer 模块加载后 _asyncReplay 才调用真正实现。包住排队桩会让
      // replay 再次入队，图层能 addLayer 但永远不绘制。等真实实现替换上来后再包。
      const wrapWhenReal = (name: 'setData' | 'resetStyle') => {
        const fn = layerProto[name];
        if (typeof fn !== 'function' || String(fn).includes('_queryList')) return false;
        layerProto[name] = function (...args: unknown[]) {
          countsRef.current[name] += 1;
          return fn.apply(this, args);
        };
        return true;
      };
      const pending = new Set<'setData' | 'resetStyle'>(['setData', 'resetStyle']);
      for (const name of pending) {
        if (wrapWhenReal(name)) pending.delete(name);
      }
      if (pending.size > 0) {
        const t = setInterval(() => {
          for (const name of pending) {
            if (wrapWhenReal(name)) pending.delete(name);
          }
          if (pending.size === 0) clearInterval(t);
        }, 50);
      }
      clearInterval(iv);
    }, 20);
    return () => clearInterval(iv);
  }, []);
  useEffect(() => {
    const t = setInterval(() => setCounts({ ...countsRef.current }), 300);
    return () => clearInterval(t);
  }, []);
  const resetCounts = () => { countsRef.current = { ...ZERO }; setCounts({ ...ZERO }); };

  return (
    <div className="test-page">
      <div className="test-map">
        <Map defaultCenter={BEIJING} defaultZoom={13} style={{ height: '100%' }}>
          {supported && (
            <GeoJSONLayer
              dataSource={data}
              visible={visible}
              level={level}
              markerStyle={{ title: 'GeoJSON 点标注' }}
              polylineStyle={{ strokeColor: lineColor, strokeWeight: lineWidth, strokeOpacity: 0.9 }}
              polygonStyle={{ strokeColor: polygonStroke, strokeWeight: 2, fillColor: polygonFill, fillOpacity: polygonOpacity }}
            />
          )}
        </Map>
      </div>
      <div className="test-controls">
        <h2>GeoJSONLayer</h2>

        <section>
          <h3>能力</h3>
          <span className={`cap-tag ${supported ? 'ok' : 'no'}`}>{supported ? 'v4+' : 'v3 ✗'}</span>
          <p className="muted small">@since 4.0。GeoJSON 覆盖物组合图层，通过 map.addLayer / map.removeLayer 管理。v3 不支持。</p>
        </section>

        <section>
          <h3>显示</h3>
          <label className="checkbox-row">
            <input type="checkbox" checked={visible} onChange={e => setVisible(e.target.checked)} />
            visible（运行时 setVisible，不重建）
          </label>
        </section>

        <section>
          <h3>数据预设</h3>
          <div className="btn-group" style={{ flexWrap: 'wrap' }}>
            {DATA_PRESETS.map((p, i) => (
              <button key={p.label} className={dataIdx === i ? 'active' : ''} style={{ fontSize: 11 }} onClick={() => setDataIdx(i)}>
                {p.label}（{(p.data as any).features.length}）
              </button>
            ))}
          </div>
          <p className="muted small">dataSource 变化走 raw.setData()，不再重建图层；add/remove 计数应保持不变</p>
        </section>

        <section>
          <h3>level（层级）</h3>
          <div className="btn-group">
            {[0, 1, 2].map(n => (
              <button key={n} className={level === n ? 'active' : ''} style={{ fontSize: 11 }} onClick={() => setLevel(n)}>{n}</button>
            ))}
          </div>
          <p className="muted small">走 raw.setLevel()，不重建</p>
        </section>

        <section>
          <h3>调用计数</h3>
          <ul className="state-list">
            <li>addLayer：<code>{counts.add}</code> / removeLayer：<code>{counts.remove}</code></li>
            <li>setData：<code>{counts.setData}</code> / setVisible：<code>{counts.setVisible}</code> / setLevel：<code>{counts.setLevel}</code></li>
            <li>resetStyle：<code>{counts.resetStyle}</code></li>
          </ul>
          <div className="btn-group">
            <button style={{ fontSize: 11 }} onClick={resetCounts}>重置计数</button>
          </div>
          <p className="muted small">
            进入页面后先点「重置计数」，再切 dataSource / visible / level / 样式：应只有对应方法增长，add/remove 不变。
          </p>
        </section>

        <section>
          <h3>markerStyle（点样式）</h3>
          <p className="muted small">
            点标注使用 SDK 默认图标。markerStyle.icon 需要 BMap.Icon 实例，
            组件方式无法传入 plain object（SDK 会报 getCurrentImageUrl is not a function）。
            如需自定义图标请用 driver.createIcon() 创建后通过 driver 方式调用。
          </p>
        </section>

        <section>
          <h3>polylineStyle（线样式）</h3>
          <div className="btn-group" style={{ flexWrap: 'wrap' }}>
            {COLORS.map(c => (
              <button key={c} className={lineColor === c ? 'active' : ''} style={{ fontSize: 10, background: c, color: '#fff' }} onClick={() => setLineColor(c)}>
                {c}
              </button>
            ))}
          </div>
          <label className="checkbox-row">
            strokeWeight: {lineWidth}
            <input type="range" min={1} max={10} value={lineWidth} onChange={e => setLineWidth(Number(e.target.value))} />
          </label>
          <p className="muted small">样式变化写回 raw 同名属性后调 raw.resetStyle()，不重建</p>
        </section>

        <section>
          <h3>polygonStyle（面样式）</h3>
          <div style={{ fontSize: 11, fontWeight: 600, marginBottom: 4 }}>strokeColor</div>
          <div className="btn-group" style={{ flexWrap: 'wrap' }}>
            {COLORS.map(c => (
              <button key={c} className={polygonStroke === c ? 'active' : ''} style={{ fontSize: 10, background: c, color: '#fff' }} onClick={() => setPolygonStroke(c)}>
                {c}
              </button>
            ))}
          </div>
          <div style={{ fontSize: 11, fontWeight: 600, marginTop: 6, marginBottom: 4 }}>fillColor</div>
          <div className="btn-group" style={{ flexWrap: 'wrap' }}>
            {COLORS.map(c => (
              <button key={c} className={polygonFill === c ? 'active' : ''} style={{ fontSize: 10, background: c, color: '#fff' }} onClick={() => setPolygonFill(c)}>
                {c}
              </button>
            ))}
          </div>
          <label className="checkbox-row">
            fillOpacity: {polygonOpacity}
            <input type="range" min={0} max={1} step={0.1} value={polygonOpacity} onChange={e => setPolygonOpacity(Number(e.target.value))} />
          </label>
          <p className="muted small">样式变化写回 raw 同名属性后调 raw.resetStyle()，不重建</p>
        </section>

        <section>
          <h3>动作</h3>
          <div className="btn-group" style={{ flexWrap: 'wrap' }}>
            <button style={{ fontSize: 11 }} onClick={() => {
              setVisible(true); setLevel(0); setDataIdx(0);
              setLineColor(COLORS[1]); setLineWidth(4); setPolygonStroke(COLORS[2]);
              setPolygonFill(COLORS[0]); setPolygonOpacity(0.3);
            }}>reset all</button>
          </div>
        </section>

        <section>
          <h3>代码示例</h3>
          <pre style={{ fontSize: 10, background: '#f5f5f5', padding: 8, borderRadius: 4, overflow: 'auto' }}>
{`const geojson = {
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', geometry: { type: 'Point', coordinates: [116.404, 39.915] }, properties: {} },
    { type: 'Feature', geometry: { type: 'LineString', coordinates: [[...], [...]] }, properties: {} },
    { type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[...]]] }, properties: {} },
  ],
};

<Map defaultCenter={center} defaultZoom={13}>
  <GeoJSONLayer
    dataSource={geojson}
    markerStyle={{ title: '标注' }}
    polylineStyle={{ strokeColor: '#52c41a', strokeWeight: 4 }}
    polygonStyle={{ strokeColor: '#fa8c16', fillColor: '#1890ff', fillOpacity: 0.3 }}
  />
</Map>`}
          </pre>
        </section>
      </div>
    </div>
  );
}
