/**
 * DistrictLayer 测试页 — v4+。行政区划图层。
 *
 * name / adcode / kind 没有 setter，变化时通过 key 重建；
 * 描边/填充样式走 _config + 内部 overlay.setOptions，运行时更新不重建。
 */
import React, { useEffect, useRef, useState } from 'react';
import { Map, DistrictLayer, useCapabilities } from '@baidumap/react-bmap';
import { BEIJING } from '../../TestProvider';

const REGIONS = ['北京市', '上海市', '广东省', '浙江省'];
const COLORS = ['#1890ff', '#52c41a', '#fa8c16', '#ff4d4f', '#722ed1'];

export function DistrictLayerPage() {
  const caps = useCapabilities();
  const supported = caps.has('DistrictLayer');
  const [visible, setVisible] = useState(true);
  const [regionIdx, setRegionIdx] = useState(0);
  const [strokeColor, setStrokeColor] = useState(COLORS[0]);
  const [fillColor, setFillColor] = useState(COLORS[1]);
  const [fillOpacity, setFillOpacity] = useState(0.25);
  const [strokeWeight, setStrokeWeight] = useState(2);

  // ─── 调用计数：验证样式变化不触发重建 ───
  const ZERO = { add: 0, remove: 0 };
  const countsRef = useRef({ ...ZERO });
  const [counts, setCounts] = useState({ ...ZERO });
  const wrappedRef = useRef(false);
  useEffect(() => {
    const iv = setInterval(() => {
      if (wrappedRef.current) return;
      const G = (globalThis as any).BMapGL || (globalThis as any).BMap;
      const mapProto = G?.Map?.prototype;
      if (!mapProto || typeof G?.DistrictLayer !== 'function') return;
      wrappedRef.current = true;
      const wrap = (name: 'addLayer' | 'removeLayer', key: keyof typeof ZERO) => {
        const orig = mapProto[name];
        if (typeof orig !== 'function') return;
        mapProto[name] = function (...args: unknown[]) {
          countsRef.current[key] += 1;
          return orig.apply(this, args);
        };
      };
      wrap('addLayer', 'add');
      wrap('removeLayer', 'remove');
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
        <Map defaultCenter={BEIJING} defaultZoom={8} style={{ height: '100%' }}>
          {visible && supported && (
            <DistrictLayer
              key={REGIONS[regionIdx]}
              name={REGIONS[regionIdx]}
              strokeColor={strokeColor}
              strokeWeight={strokeWeight}
              fillColor={fillColor}
              fillOpacity={fillOpacity}
            />
          )}
        </Map>
      </div>
      <div className="test-controls">
        <h2>DistrictLayer</h2>

        <section>
          <h3>能力</h3>
          <span className={`cap-tag ${supported ? 'ok' : 'no'}`}>{supported ? 'v4+' : 'v3 ✗'}</span>
          <p className="muted small">@since 4.0。行政区划图层，通过 map.addLayer / map.removeLayer 管理。v3 不支持。</p>
        </section>

        <section>
          <h3>显示</h3>
          <label className="checkbox-row">
            <input type="checkbox" checked={visible} onChange={e => setVisible(e.target.checked)} />
            显示图层（挂载 / 卸载）
          </label>
        </section>

        <section>
          <h3>区域</h3>
          <div className="btn-group" style={{ flexWrap: 'wrap' }}>
            {REGIONS.map((name, i) => (
              <button key={name} className={regionIdx === i ? 'active' : ''} style={{ fontSize: 11 }} onClick={() => setRegionIdx(i)}>
                {name}
              </button>
            ))}
          </div>
          <p className="muted small">name 变化走 key 重建（SDK 无 setter）</p>
        </section>

        <section>
          <h3>fillColor</h3>
          <div className="btn-group" style={{ flexWrap: 'wrap' }}>
            {COLORS.map(c => (
              <button key={c} className={fillColor === c ? 'active' : ''} style={{ fontSize: 10, background: c, color: '#fff' }} onClick={() => setFillColor(c)}>
                {c}
              </button>
            ))}
          </div>
          <label className="checkbox-row">
            fillOpacity: {fillOpacity}
            <input type="range" min={0.05} max={1} step={0.05} value={fillOpacity} onChange={e => setFillOpacity(Number(e.target.value))} />
          </label>
        </section>

        <section>
          <h3>strokeColor / strokeWeight</h3>
          <div className="btn-group" style={{ flexWrap: 'wrap' }}>
            {COLORS.map(c => (
              <button key={c} className={strokeColor === c ? 'active' : ''} style={{ fontSize: 10, background: c, color: '#fff' }} onClick={() => setStrokeColor(c)}>
                {c}
              </button>
            ))}
          </div>
          <label className="checkbox-row">
            strokeWeight: {strokeWeight}
            <input type="range" min={1} max={6} value={strokeWeight} onChange={e => setStrokeWeight(Number(e.target.value))} />
          </label>
          <p className="muted small">样式走 _config + 内部 overlay.setOptions，不重建</p>
        </section>

        <section>
          <h3>调用计数</h3>
          <ul className="state-list">
            <li>addLayer：<code>{counts.add}</code> / removeLayer：<code>{counts.remove}</code></li>
          </ul>
          <div className="btn-group">
            <button style={{ fontSize: 11 }} onClick={resetCounts}>重置计数</button>
          </div>
          <p className="muted small">
            先「重置计数」，再改填充/描边：add/remove 应保持不变；切区域仍会重建。
          </p>
        </section>

        <section>
          <h3>代码示例</h3>
          <pre style={{ fontSize: 10, background: '#f5f5f5', padding: 8, borderRadius: 4, overflow: 'auto' }}>
{`<Map defaultCenter={center} defaultZoom={8}>
  <DistrictLayer name="北京市" strokeColor="#1890ff" fillColor="#1890ff33" />
</Map>`}
          </pre>
        </section>
      </div>
    </div>
  );
}
