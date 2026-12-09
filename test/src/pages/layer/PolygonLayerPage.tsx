/** PolygonLayer 测试页 — v4+ 面图层。 */
import React, { useRef, useState } from 'react';
import { Map, PolygonLayer, useCapabilities } from '@baidumap/react-bmap';
import type { LayerEditingId, VisualLayerRef } from '@baidumap/react-bmap';
import { BEIJING } from '../../TestProvider';
import { randomPolygonsData, useEventLog, LogPanel } from './visualDemoUtils';

const COUNT_OPTIONS = [3, 6, 12];

export function PolygonLayerPage() {
  const caps = useCapabilities();
  const supported = caps.has('PolygonLayer');
  const [count, setCount] = useState(6);
  const [data, setData] = useState(() => randomPolygonsData(6));
  const [fillColor, setFillColor] = useState('#1890ff');
  const [fillOpacity, setFillOpacity] = useState(0.25);
  const [strokeColor, setStrokeColor] = useState('#096dd9');
  const [strokeWeight, setStrokeWeight] = useState(2);
  const [strokeOpacity, setStrokeOpacity] = useState(0.9);
  // 要素编辑
  const [editOnClick, setEditOnClick] = useState(true);
  const [editingId, setEditingId] = useState<LayerEditingId | null>(null);
  const editingStyle = { fillColor: '#ff7a00', fillOpacity: 0.6, strokeColor: '#ffffff', strokeWeight: 2 };
  const layerRef = useRef<VisualLayerRef>(null);
  const events = useEventLog();

  const regenerate = (n = count) => { setCount(n); setData(randomPolygonsData(n)); setEditingId(null); events.push(`重新生成 ${n} 个面`); };
  const startFirstEdit = () => {
    const id = (data.features[0]?.properties as any)?.id ?? 0;
    setEditingId(id);
    events.push(`进入编辑：editingId=${JSON.stringify(id)}`);
  };
  const endEdit = () => { setEditingId(null); events.push('结束编辑'); };
  const readEditedData = () => {
    const d = layerRef.current?.getData() as any;
    events.push(`getData() 编辑后要素数=${d?.features?.length ?? 0}`);
  };

  return (
    <div className="test-page">
      <div className="test-map">
        <Map defaultCenter={BEIJING} defaultZoom={12} style={{ height: '100%' }}>
          {supported && (
            <PolygonLayer
              ref={layerRef}
              data={data as any}
              fillColor={fillColor}
              fillOpacity={fillOpacity}
              strokeColor={strokeColor}
              strokeWeight={strokeWeight}
              strokeOpacity={strokeOpacity}
              editingId={editingId}
              editingStyle={editingStyle}
              onEditStart={(e: any) => events.push(`editstart ${JSON.stringify(e?.value ?? e)}`)}
              onEditEnd={(e: any) => events.push(`editend ${JSON.stringify(e?.value ?? e)}`)}
              onVertexDel={(e: any) => events.push(`vertexdel ${JSON.stringify(e?.value ?? e)}`)}
              onClick={(e: any) => {
                events.push(`click ${e?.value?.properties?.name ?? ''}`);
                if (editOnClick) {
                  setEditingId((e?.value as LayerEditingId) ?? null);
                  events.push('点击进入编辑');
                }
              }}
              onMouseOver={(e: any) => events.push(`mouseover ${e?.value?.properties?.name ?? ''}`)}
              onMouseOut={() => events.push('mouseout')}
              onMouseMove={() => events.push('mousemove')}
            />
          )}
        </Map>
        <LogPanel state={events} hint="点击 / 悬停面触发事件" />
      </div>
      <div className="test-controls">
        <h2>PolygonLayer</h2>
        <section>
          <h3>能力 <span className={`cap-tag ${supported ? 'ok' : 'no'}`}>{supported ? 'v4+' : 'v3 ✗'}</span></h3>
          <p className="muted small">@since 4.0。面图层，data 为 GeoJSON 面数据，支持纯色 / 纹理填充。</p>
        </section>
        <section>
          <h3>数据</h3>
          <div className="btn-group" style={{ flexWrap: 'wrap' }}>
            {COUNT_OPTIONS.map(n => <button key={n} style={{ fontSize: 11 }} className={count === n ? 'active' : ''} onClick={() => regenerate(n)}>{n} 个</button>)}
            <button style={{ fontSize: 11 }} onClick={() => regenerate()}>重新生成</button>
          </div>
          <p className="muted small">当前 {data.features.length} 个面。</p>
        </section>
        <section>
          <h3>填充</h3>
          <label>填充色 <input type="color" value={fillColor} onChange={e => setFillColor(e.target.value)} /></label><br />
          <label>fillOpacity {fillOpacity} <input type="range" min={0} max={1} step={0.05} value={fillOpacity} onChange={e => setFillOpacity(+e.target.value)} /></label>
        </section>
        <section>
          <h3>描边</h3>
          <label>描边色 <input type="color" value={strokeColor} onChange={e => setStrokeColor(e.target.value)} /></label><br />
          <label>strokeWeight {strokeWeight} <input type="range" min={0} max={10} value={strokeWeight} onChange={e => setStrokeWeight(+e.target.value)} /></label><br />
          <label>strokeOpacity {strokeOpacity} <input type="range" min={0} max={1} step={0.05} value={strokeOpacity} onChange={e => setStrokeOpacity(+e.target.value)} /></label>
        </section>
        <section>
          <h3>要素编辑</h3>
          <div className="btn-group" style={{ flexWrap: 'wrap' }}>
            <button style={{ fontSize: 11 }} onClick={startFirstEdit}>编辑首个要素</button>
            <button style={{ fontSize: 11 }} onClick={endEdit}>结束编辑</button>
            <button style={{ fontSize: 11 }} onClick={readEditedData}>读取编辑后数据</button>
          </div>
          <label style={{ display: 'block', marginTop: 4 }}>
            <input type="checkbox" checked={editOnClick} onChange={(e) => setEditOnClick(e.target.checked)} /> 点击要素进入编辑
          </label>
          <p className="muted small">当前 editingId：{JSON.stringify(editingId)}。拖动顶点改面形、右键删点；editend 前改动写回 getData()。</p>
        </section>
        <section>
          <h3>代码示例</h3>
          <pre style={{ fontSize: 10, background: '#f5f5f5', padding: 8, borderRadius: 4, overflow: 'auto' }}>{`<PolygonLayer data={geojson} fillColor="#1890ff" fillOpacity={0.25}
  strokeColor="#096dd9" strokeWeight={2} strokeOpacity={0.9} />`}</pre>
        </section>
      </div>
    </div>
  );
}
