/**
 * Map 样式去重（性能）测试页。
 *
 * 验证：内联 mapStyle / mapStyleV2 / displayOptions 在组件 re-render 时不会重复下发
 * （内容相同 → 跳过；内容变化 → 只下发一次）。计数直接包在 SDK 原型方法上。
 */
import React, { useEffect, useRef, useState } from 'react';
import { Map, useCapabilities } from '@baidumap/react-bmap';
import { BEIJING } from '../TestProvider';

const STYLE_A = [{ featureType: 'land', elementType: 'geometry', stylers: { color: '#eef5ff' } }];
const STYLE_B = [{ featureType: 'land', elementType: 'geometry', stylers: { color: '#fff1e6' } }];

interface Counts { style: number; display: number; }
const ZERO: Counts = { style: 0, display: 0 };

export function MapStyleDedupPage() {
  const caps = useCapabilities();
  const supported = caps.has('Map.setMapStyle');
  const [variant, setVariant] = useState<'A' | 'B'>('A');
  const [ticking, setTicking] = useState(false);
  const [showPoi, setShowPoi] = useState(false);
  const [, setTick] = useState(0);
  const [counts, setCounts] = useState<Counts>(ZERO);
  const countsRef = useRef<Counts>({ ...ZERO });
  const wrappedRef = useRef(false);

  // 包 SDK 原型方法统计调用次数（Map 实例创建前完成）
  useEffect(() => {
    const iv = setInterval(() => {
      if (wrappedRef.current) return;
      const G = (globalThis as any).BMapGL || (globalThis as any).BMap;
      const proto = G?.Map?.prototype;
      if (!proto) return;
      wrappedRef.current = true;
      const map: Array<[string, keyof Counts]> = [
        ['setMapStyle', 'style'],
        ['setDisplayOptions', 'display'],
      ];
      for (const [fn, key] of map) {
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

  // 周期刷新计数
  useEffect(() => {
    const t = setInterval(() => setCounts({ ...countsRef.current }), 300);
    return () => clearInterval(t);
  }, []);

  // 每 200ms 强制 re-render（模拟父组件频繁更新 / 受控拖动）
  useEffect(() => {
    if (!ticking) return;
    const t = setInterval(() => setTick((x) => x + 1), 200);
    return () => clearInterval(t);
  }, [ticking]);

  const styleJson = variant === 'A' ? STYLE_A : STYLE_B;
  const total = counts.style + counts.display;

  return (
    <div className="test-page">
      <div className="test-map">
        <Map
          defaultCenter={BEIJING}
          defaultZoom={12}
          style={{ height: '100%' }}
          // 故意用内联对象：每次 render 都是新引用
          mapStyle={{ styleJson }}
          displayOptions={{ poi: showPoi }}
        />
      </div>
      <div className="test-controls">
        <h2>Map 样式去重（性能）</h2>

        <section>
          <h3>能力</h3>
          <span className={`cap-tag ${supported ? 'ok' : 'no'}`}>{supported ? 'supported' : 'unsupported'}</span>
          <p className="muted small">
            验证内联 <code>mapStyle</code> / <code>displayOptions</code> 在 re-render 时不会重复下发（<code>mapStyleV2</code> 同理，由单测覆盖）。
            SDK 的 setMapStyle / setDisplayOptions 会重建渲染资源，重复调用代价很高。
          </p>
        </section>

        <section>
          <h3>SDK 调用计数</h3>
          <ul className="state-list">
            <li>setMapStyle：<code>{counts.style}</code></li>
            <li>setDisplayOptions：<code>{counts.display}</code></li>
            <li>合计：<code>{total}</code></li>
          </ul>
        </section>

        <section>
          <h3>操作</h3>
          <div className="btn-group" style={{ flexWrap: 'wrap' }}>
            <button style={{ fontSize: 11 }} onClick={() => setVariant((v) => (v === 'A' ? 'B' : 'A'))}>
              切换样式内容（{variant} → {variant === 'A' ? 'B' : 'A'}）
            </button>
            <button style={{ fontSize: 11 }} onClick={() => setShowPoi((v) => !v)}>
              切换 displayOptions.poi（{String(showPoi)}）
            </button>
            <button style={{ fontSize: 11 }} onClick={() => { countsRef.current = { ...ZERO }; setCounts({ ...ZERO }); }}>
              重置计数
            </button>
          </div>
          <label style={{ display: 'block', marginTop: 6 }}>
            <input type="checkbox" checked={ticking} onChange={(e) => setTicking(e.target.checked)} />
            每 200ms 强制 re-render（模拟父组件频繁更新）
          </label>
          <p className="muted small">
            预期：勾选后计数不再增长；「切换样式内容」和「切换 poi」各只 +1。
          </p>
        </section>

        <section>
          <h3>代码示例</h3>
          <pre style={{ fontSize: 10, background: '#f5f5f5', padding: 8, borderRadius: 4, overflow: 'auto' }}>{`// 组件侧会用浅比较拦住「内容没变」的重复下发；
// 但更推荐把样式对象 memo 化，避免无谓的比较：
const mapStyle = useMemo(() => ({ styleJson }), [styleJson]);

<Map
  defaultCenter={center}
  mapStyle={mapStyle}
  displayOptions={{ poi: false }}
/>`}</pre>
        </section>
      </div>
    </div>
  );
}
