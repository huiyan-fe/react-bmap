/**
 * Map customArea（个性化生效区域）首帧测试页。
 *
 * 关注点：customArea 应在 createMap 阶段应用一次；地图 ready 后运行时 effect 不应重复下发
 * （重复 setMapStyle + setCustomArea 会重建一次样式，表现为进入页面闪一下）。
 */
import React, { useEffect, useRef, useState } from 'react';
import { Map, Polygon, useCapabilities } from '@baidumap/react-bmap';

const AREA = [
  { lng: 116.3128444483749, lat: 40.060273106485894 },
  { lng: 116.31577741586499, lat: 40.060797716323314 },
  { lng: 116.31685538247696, lat: 40.05968636697625 },
  { lng: 116.31824775601743, lat: 40.058757927582654 },
  { lng: 116.31431766941127, lat: 40.057360067270174 },
];

const STYLE_A = [
  { featureType: 'building', elementType: 'geometry.topfill', stylers: { color: '#6dd5edcc' } },
  { featureType: 'building', elementType: 'geometry.sidefill', stylers: { color: '#2c7fb8b3' } },
];
const STYLE_B = [
  { featureType: 'building', elementType: 'geometry.topfill', stylers: { color: '#ffd591cc' } },
  { featureType: 'building', elementType: 'geometry.sidefill', stylers: { color: '#fa8c16b3' } },
];

const CENTER = { lng: 116.3156, lat: 40.0594 };

// 全局样式（customArea 关闭时应恢复成这个）：建筑顶面染红，便于肉眼确认已恢复
const GLOBAL_STYLE = {
  styleJson: [
    { featureType: 'building', elementType: 'geometry.topfill', stylers: { color: '#ff4d4fcc' } },
    { featureType: 'building', elementType: 'geometry.sidefill', stylers: { color: '#a8071ab3' } },
  ],
};

export function MapCustomAreaPage() {
  const caps = useCapabilities();
  const supported = caps.has('Map.setCustomArea');
  const [variant, setVariant] = useState<'A' | 'B'>('A');
  const [areaOn, setAreaOn] = useState(true);
  const [counts, setCounts] = useState({ customArea: 0, mapStyle: 0 });
  const countsRef = useRef({ customArea: 0, mapStyle: 0 });
  const wrappedRef = useRef(false);

  useEffect(() => {
    const iv = setInterval(() => {
      if (wrappedRef.current) return;
      const G = (globalThis as any).BMapGL || (globalThis as any).BMap;
      const proto = G?.Map?.prototype;
      if (!proto) return;
      wrappedRef.current = true;
      for (const [fn, key] of [['setCustomArea', 'customArea'], ['setMapStyle', 'mapStyle']] as Array<[string, keyof typeof countsRef.current]>) {
        const orig = proto[fn];
        if (typeof orig !== 'function') continue;
        proto[fn] = function (...args: unknown[]) {
          countsRef.current[key] += 1;
          return orig.apply(this, args);
        };
      }
      clearInterval(iv);
    }, 20);
    return () => clearInterval(iv);
  }, []);

  useEffect(() => {
    const t = setInterval(() => setCounts({ ...countsRef.current }), 300);
    return () => clearInterval(t);
  }, []);

  const style = { styleJson: variant === 'A' ? STYLE_A : STYLE_B };

  return (
    <div className="test-page">
      <div className="test-map">
        <Map
          center={CENTER}
          zoom={19}
          tilt={55}
          style={{ height: '100%' }}
          mapStyle={GLOBAL_STYLE}
          customArea={areaOn ? { area: AREA, style } : false}
        >
          <Polygon path={AREA} strokeColor="#1b8eec" strokeWeight={4} strokeStyle="dashed" fillOpacity={0} />
        </Map>
      </div>
      <div className="test-controls">
        <h2>Map customArea（首帧）</h2>
        <section>
          <h3>能力</h3>
          <span className={`cap-tag ${supported ? 'ok' : 'no'}`}>{supported ? 'supported' : 'unsupported'}</span>
          <p className="muted small">
            customArea 在 createMap 阶段下发一次；地图 ready 后不应重复 setMapStyle + setCustomArea。
            重复下发会重建一次样式，表现为进入页面闪一下。
          </p>
        </section>
        <section>
          <h3>SDK 调用计数</h3>
          <ul className="state-list">
            <li>setCustomArea：<code>{counts.customArea}</code></li>
            <li>setMapStyle：<code>{counts.mapStyle}</code></li>
          </ul>
          <p className="muted small">首屏稳定后应为 <code>1 / 1</code>。</p>
        </section>
        <section>
          <h3>操作</h3>
          <div className="btn-group">
            <button style={{ fontSize: 11 }} onClick={() => setVariant((v) => (v === 'A' ? 'B' : 'A'))}>
              切换区域样式（{variant} → {variant === 'A' ? 'B' : 'A'}）
            </button>
            <button style={{ fontSize: 11 }} onClick={() => setAreaOn((v) => !v)}>
              {areaOn ? '关闭 customArea' : '开启 customArea'}
            </button>
            <button style={{ fontSize: 11 }} onClick={() => { countsRef.current = { customArea: 0, mapStyle: 0 }; setCounts({ customArea: 0, mapStyle: 0 }); }}>
              重置计数
            </button>
          </div>
          <p className="muted small">切换区域样式后计数各 +1（运行时更新仍然生效）。</p>
          <p className="muted small">
            关闭 customArea 后：区域内恢复全局样式（<code>mapStyle</code>，建筑顶面为红色），
            计数 setCustomArea +1、setMapStyle +1；再开启会再下发 globalStyle + area 各一次。
          </p>
        </section>
        <section>
          <h3>代码示例</h3>
          <pre style={{ fontSize: 10, background: '#f5f5f5', padding: 8, borderRadius: 4, overflow: 'auto' }}>{`const mapProps = {
  center: { lng: 116.3156, lat: 40.0594 },
  zoom: 19,
  tilt: 55,
  customArea: {
    area,
    style: { styleJson: areaStyle },
  },
};

<Map {...mapProps}>
  <Polygon path={area} strokeColor="#1b8eec" strokeWidth={4} fillOpacity={0} />
</Map>`}</pre>
        </section>
      </div>
    </div>
  );
}
