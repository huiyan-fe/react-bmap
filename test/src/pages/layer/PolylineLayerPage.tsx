/** PolylineLayer 测试页 — v4+ 折线图层。 */
import React, { useRef, useState } from 'react';
import { Map, PolylineLayer, useCapabilities } from '@baidumap/react-bmap';
import type { LayerEditingId, VisualLayerRef } from '@baidumap/react-bmap';
import { BEIJING } from '../../TestProvider';
import { randomLinesData, useEventLog, LogPanel } from './visualDemoUtils';

const COUNT_OPTIONS = [4, 8, 20];

export function PolylineLayerPage() {
  const caps = useCapabilities();
  const supported = caps.has('PolylineLayer');
  const [count, setCount] = useState(8);
  const [data, setData] = useState(() => randomLinesData(8));
  const [strokeColor, setStrokeColor] = useState('#3388ff');
  const [strokeWeight, setStrokeWeight] = useState(4);
  const [strokeOpacity, setStrokeOpacity] = useState(0.9);
  const [strokeStyle, setStrokeStyle] = useState<'solid' | 'dashed' | 'dotted'>('solid');
  const [lineCap, setLineCap] = useState<'butt' | 'round' | 'square'>('round');
  const [lineJoin, setLineJoin] = useState<'miter' | 'bevel' | 'round'>('round');
  // 要素编辑
  const [editOnClick, setEditOnClick] = useState(true);
  const [editingId, setEditingId] = useState<LayerEditingId | null>(null);
  const editingStyle = { strokeColor: '#ff7a00', strokeWeight: 8 };
  const layerRef = useRef<VisualLayerRef>(null);
  const events = useEventLog();

  const regenerate = (n = count) => { setCount(n); setData(randomLinesData(n)); setEditingId(null); events.push(`重新生成 ${n} 条线`); };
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
            <PolylineLayer
              ref={layerRef}
              data={data as any}
              strokeColor={strokeColor}
              strokeWeight={strokeWeight}
              strokeOpacity={strokeOpacity}
              strokeStyle={strokeStyle}
              dashArray={strokeStyle === 'dashed' ? [10, 5] : undefined}
              strokeLineCap={lineCap}
              strokeLineJoin={lineJoin}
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
        <LogPanel state={events} hint="点击 / 悬停线触发事件" />
      </div>
      <div className="test-controls">
        <h2>PolylineLayer</h2>
        <section>
          <h3>能力 <span className={`cap-tag ${supported ? 'ok' : 'no'}`}>{supported ? 'v4+' : 'v3 ✗'}</span></h3>
          <p className="muted small">@since 4.0。折线图层，data 为 GeoJSON 线数据，支持纯色 / 虚线 / 纹理线。</p>
        </section>
        <section>
          <h3>数据</h3>
          <div className="btn-group" style={{ flexWrap: 'wrap' }}>
            {COUNT_OPTIONS.map(n => <button key={n} style={{ fontSize: 11 }} className={count === n ? 'active' : ''} onClick={() => regenerate(n)}>{n} 条</button>)}
            <button style={{ fontSize: 11 }} onClick={() => regenerate()}>重新生成</button>
          </div>
          <p className="muted small">当前 {data.features.length} 条线。</p>
        </section>
        <section>
          <h3>样式</h3>
          <label>线色 <input type="color" value={strokeColor} onChange={e => setStrokeColor(e.target.value)} /></label><br />
          <label>strokeWeight {strokeWeight} <input type="range" min={1} max={16} value={strokeWeight} onChange={e => setStrokeWeight(+e.target.value)} /></label><br />
          <label>strokeOpacity {strokeOpacity} <input type="range" min={0} max={1} step={0.05} value={strokeOpacity} onChange={e => setStrokeOpacity(+e.target.value)} /></label>
        </section>
        <section>
          <h3>线型</h3>
          <div className="btn-group">
            {(['solid', 'dashed', 'dotted'] as const).map(s => <button key={s} style={{ fontSize: 11 }} className={strokeStyle === s ? 'active' : ''} onClick={() => setStrokeStyle(s)}>{s}</button>)}
          </div>
        </section>
        <section>
          <h3>端点 / 连接</h3>
          <div className="btn-group">
            {(['butt', 'round', 'square'] as const).map(s => <button key={s} style={{ fontSize: 11 }} className={lineCap === s ? 'active' : ''} onClick={() => setLineCap(s)}>cap:{s}</button>)}
          </div>
          <div className="btn-group" style={{ marginTop: 4 }}>
            {(['miter', 'bevel', 'round'] as const).map(s => <button key={s} style={{ fontSize: 11 }} className={lineJoin === s ? 'active' : ''} onClick={() => setLineJoin(s)}>join:{s}</button>)}
          </div>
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
          <p className="muted small">当前 editingId：{JSON.stringify(editingId)}。拖动顶点改线形、右键删点；editend 前改动写回 getData()。</p>
        </section>
        <section>
          <h3>代码示例</h3>
          <pre style={{ fontSize: 10, background: '#f5f5f5', padding: 8, borderRadius: 4, overflow: 'auto' }}>{`<PolylineLayer data={geojson} strokeColor="#3388ff"
  strokeWeight={4} strokeOpacity={0.9}
  strokeStyle="${strokeStyle}" dashArray={[10, 5]}
  strokeLineCap="round" strokeLineJoin="round" />`}</pre>
        </section>
      </div>
    </div>
  );
}
