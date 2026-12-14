/**
 * 图层数据 diff（性能）临时测试页。
 *
 * 验证 useLayerData 的三条规则：
 * 1. 默认按 data 引用比较（O(1)），render 期间不再序列化 data；
 * 2. 传 dataKey 时只比较版本号，data 换新引用也不下发；
 * 3. 无关 re-render 不触发 setData，耗时不再随数据量增长。
 */
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Map, PointLayer, useCapabilities } from '@baidumap/react-bmap';
import { BEIJING } from '../../TestProvider';
import { randomPointsData } from './visualDemoUtils';

const COUNT_OPTIONS = [1000, 5000, 10000];

export function LayerDataPage() {
  const caps = useCapabilities();
  const supported = caps.has('PointLayer');
  const [count, setCount] = useState(10000);
  const [data, setData] = useState(() => randomPointsData(10000, false));
  const [dataKey, setDataKey] = useState(1);
  const [useVersion, setUseVersion] = useState(false);
  const [tick, setTick] = useState(0);
  const [lastMs, setLastMs] = useState<number | null>(null);
  const [serializeMs, setSerializeMs] = useState<number | null>(null);

  // 本页 render 次数
  const rendersRef = useRef(0);
  rendersRef.current += 1;

  // ─── setData / add / remove 计数（包 SDK 原型） ───
  const ZERO = { setData: 0, add: 0, remove: 0 };
  const countsRef = useRef({ ...ZERO });
  const [counts, setCounts] = useState({ ...ZERO });
  const wrappedRef = useRef(false);
  useEffect(() => {
    const iv = setInterval(() => {
      if (wrappedRef.current) return;
      const G = (globalThis as any).BMapGL || (globalThis as any).BMap;
      const mapProto = G?.Map?.prototype;
      const layerProto = G?.PointLayer?.prototype;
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
      wrap(layerProto, 'setData', 'setData');
      wrap(mapProto, 'addLayer', 'add');
      wrap(mapProto, 'removeLayer', 'remove');
      clearInterval(iv);
    }, 20);
    return () => clearInterval(iv);
  }, []);
  useEffect(() => {
    // 只有计数变化才 setState：否则每 300ms 一次空更新会让「本页 render 次数」一直涨
    const t = setInterval(() => {
      setCounts(prev => {
        const next = countsRef.current;
        if (prev.setData === next.setData && prev.add === next.add && prev.remove === next.remove) return prev;
        return { ...next };
      });
    }, 300);
    return () => clearInterval(t);
  }, []);
  const resetCounts = () => { countsRef.current = { ...ZERO }; setCounts({ ...ZERO }); };

  // ─── 更新耗时 ───
  const startRef = useRef(0);
  const markStart = () => { startRef.current = performance.now(); };
  useLayoutEffect(() => {
    if (!startRef.current) return;
    const ms = performance.now() - startRef.current;
    startRef.current = 0;
    setLastMs(ms);
  }, [tick, data, dataKey, useVersion]);

  const bump = () => { markStart(); setTick(t => t + 1); };
  const newReference = () => { markStart(); setData({ ...data }); };
  const bumpKey = () => { markStart(); setDataKey(k => k + 1); };
  const regenerate = (n: number) => {
    markStart();
    setCount(n);
    setData(randomPointsData(n, false));
    setDataKey(k => k + 1);
  };

  const measureSerialize = () => {
    const t = performance.now();
    JSON.stringify(data);
    setSerializeMs(performance.now() - t);
  };

  return (
    <div className="test-page">
      <div className="test-map">
        <Map defaultCenter={BEIJING} defaultZoom={11} style={{ height: '100%' }}>
          {supported && (
            <PointLayer
              data={data}
              dataKey={useVersion ? dataKey : undefined}
              size={2}
              fillColor="#1890ff"
              fillOpacity={0.35}
            />
          )}
        </Map>
      </div>

      <div className="test-controls">
        <h2>图层数据 diff（性能）</h2>

        <section>
          <h3>能力</h3>
          <span className={`cap-tag ${supported ? 'ok' : 'no'}`}>{supported ? 'supported' : 'unsupported'}</span>
          <p className="muted small">
            当前 <code>{count}</code> 个点。所有数据图层（可视化图层 / GeoJSONLayer / 手写图层）
            共用 <code>useLayerData</code>：默认引用比较，传 <code>dataKey</code> 时只比较版本号。
            render 期间不再 <code>JSON.stringify / stableStringify(data)</code>。
          </p>
        </section>

        <section>
          <h3>模式</h3>
          <label className="checkbox-row">
            <input type="checkbox" checked={useVersion} onChange={e => { markStart(); setUseVersion(e.target.checked); }} />
            使用 dataKey 版本号（当前 {dataKey}）
          </label>
        </section>

        <section>
          <h3>操作</h3>
          <div className="btn-group" style={{ flexWrap: 'wrap' }}>
            <button style={{ fontSize: 11 }} onClick={bump}>无关 re-render +1</button>
            <button style={{ fontSize: 11 }} onClick={newReference}>换新引用（内容相同）</button>
            <button style={{ fontSize: 11 }} onClick={bumpKey}>dataKey +1</button>
            <button style={{ fontSize: 11 }} onClick={() => regenerate(count)}>重新生成</button>
            <button style={{ fontSize: 11 }} onClick={measureSerialize}>测一次 JSON 序列化</button>
            <button style={{ fontSize: 11 }} onClick={resetCounts}>重置计数</button>
          </div>
          <div className="btn-group" style={{ flexWrap: 'wrap', marginTop: 6 }}>
            {COUNT_OPTIONS.map(n => (
              <button key={n} className={count === n ? 'active' : ''} style={{ fontSize: 11 }} onClick={() => regenerate(n)}>
                {n} 点
              </button>
            ))}
          </div>
        </section>

        <section>
          <h3>状态</h3>
          <ul className="state-list">
            <li>本页 render 次数：<code>{rendersRef.current}</code></li>
            <li>tick：<code>{tick}</code></li>
            <li>上次更新耗时：<code>{lastMs === null ? '-' : `${lastMs.toFixed(1)} ms`}</code></li>
            <li>JSON.stringify(data)：<code>{serializeMs === null ? '未测' : `${serializeMs.toFixed(1)} ms`}</code></li>
            <li>setData：<code>{counts.setData}</code> / addLayer：<code>{counts.add}</code> / removeLayer：<code>{counts.remove}</code></li>
          </ul>
          <p className="muted small">
            render 次数是组件体调用次数：空闲时应保持不变；点击操作、计数变化时才增长。
            开发模式下 React StrictMode 会把每次 render 调用两次，所以一次点击可能 +2 以上。
          </p>
        </section>

        <section>
          <h3>怎么验证</h3>
          <ol className="muted small" style={{ paddingLeft: 18, lineHeight: 1.7 }}>
            <li>默认（不勾 dataKey）：点「无关 re-render」多次 → <code>setData</code> 不增长，更新耗时约 1-3ms；点「换新引用」→ <code>setData +1</code>（引用变了）。</li>
            <li>勾选 dataKey 后：点「换新引用」→ <code>setData</code> 不增长；点「dataKey +1」→ <code>setData +1</code>。</li>
            <li>点「测一次 JSON 序列化」：这是旧实现每次 render 都要付的成本；现在只剩你手动测的这一次。</li>
            <li>切到 1000 / 5000 / 10000 点，重复第 1 步：无关 re-render 耗时基本不随数据量增长。</li>
          </ol>
          <p className="muted small">
            默认引用模式下，原地修改 data 内容不会触发更新；需要原地复用大数据时，请传 dataKey 并递增版本号。
          </p>
        </section>
      </div>
    </div>
  );
}
