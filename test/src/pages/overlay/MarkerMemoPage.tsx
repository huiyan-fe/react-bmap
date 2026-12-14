/**
 * Marker memo（性能）临时测试页。
 *
 * 验证 createOverlayComponent 的 memo 比较器会忽略 config.events 里的回调 prop：
 * - 「无关 re-render」只更新本页 tick，Marker 的 position 引用不变 → MarkerInner 不应重渲染
 * - Outer shell 保证事件回调始终是最新闭包：点击 Marker 的日志会打出当前 tick
 * - Inner 是否重渲染请用 React DevTools Profiler 看 `MarkerInner`
 * - 「重建数据」会换掉 position 引用 → MarkerInner 正常重渲染
 */
import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { Map, Marker, useCapabilities } from '@baidumap/react-bmap';
import { BEIJING } from '../../TestProvider';

const COUNT_OPTIONS = [200, 500, 1000, 2000];

function makePoints(n: number) {
  const rows = Math.ceil(n / 40);
  return Array.from({ length: n }, (_, i) => {
    const col = i % 40;
    const row = Math.floor(i / 40);
    return {
      id: i,
      // position 对象只在生成数据时创建一次，保证多次 render 之间引用稳定
      position: {
        lng: BEIJING.lng + (col - 20) * 0.012,
        lat: BEIJING.lat + (row - Math.floor(rows / 2)) * 0.008,
      },
    };
  });
}

export function MarkerMemoPage() {
  const caps = useCapabilities();
  const supported = caps.has('Marker');
  const [points, setPoints] = useState(() => makePoints(1000));
  const [tick, setTick] = useState(0);
  const [logLines, setLogLines] = useState<string[]>([]);
  const [tickMs, setTickMs] = useState<number | null>(null);
  const [rebuildMs, setRebuildMs] = useState<number | null>(null);

  // 本页自身 render 次数（Marker 是否渲染无法直接从外部计数）
  const pageRendersRef = useRef(0);
  pageRendersRef.current += 1;

  const bumpStartRef = useRef(0);
  const rebuildStartRef = useRef(0);

  const log = useCallback((line: string) => {
    setLogLines(s => [`${new Date().toLocaleTimeString()} ${line}`, ...s].slice(0, 30));
  }, []);

  useLayoutEffect(() => {
    if (!bumpStartRef.current) return;
    const ms = performance.now() - bumpStartRef.current;
    bumpStartRef.current = 0;
    setTickMs(ms);
  }, [tick]);

  useLayoutEffect(() => {
    if (!rebuildStartRef.current) return;
    const ms = performance.now() - rebuildStartRef.current;
    rebuildStartRef.current = 0;
    setRebuildMs(ms);
  }, [points]);

  const bump = (n = 1) => {
    bumpStartRef.current = performance.now();
    setTick(t => t + n);
  };
  const regenerate = (n = points.length) => {
    rebuildStartRef.current = performance.now();
    setPoints(makePoints(n));
  };

  return (
    <div className="test-page">
      <div className="test-map">
        <Map defaultCenter={BEIJING} defaultZoom={13} style={{ height: '100%' }}>
          {supported && points.map(p => (
            <Marker
              key={p.id}
              position={p.position}
              // 内联回调：每次本页 render 都是新函数；比较器应忽略它
              onClick={() => log(`#${p.id} click · closure tick=${tick}`)}
            />
          ))}
        </Map>
      </div>

      <div className="test-controls">
        <h2>Marker memo（性能）</h2>

        <section>
          <h3>能力</h3>
          <span className={`cap-tag ${supported ? 'ok' : 'no'}`}>{supported ? 'supported' : 'unsupported'}</span>
          <p className="muted small">
            当前 <code>{points.length}</code> 个 Marker，position 引用稳定，onClick 内联。
            比较器忽略回调身份变化，其余 props 浅比较。
          </p>
        </section>

        <section>
          <h3>操作</h3>
          <div className="btn-group" style={{ flexWrap: 'wrap' }}>
            <button style={{ fontSize: 11 }} onClick={() => bump(1)}>无关 re-render +1</button>
            <button style={{ fontSize: 11 }} onClick={() => bump(100)}>无关 re-render +100</button>
            <button style={{ fontSize: 11 }} onClick={() => regenerate()}>重建数据（新 position 引用）</button>
            <button style={{ fontSize: 11 }} onClick={() => setLogLines([])}>清空日志</button>
          </div>
          <div className="btn-group" style={{ flexWrap: 'wrap', marginTop: 6 }}>
            {COUNT_OPTIONS.map(n => (
              <button key={n} className={points.length === n ? 'active' : ''} style={{ fontSize: 11 }} onClick={() => regenerate(n)}>
                {n} 点
              </button>
            ))}
          </div>
        </section>

        <section>
          <h3>状态</h3>
          <ul className="state-list">
            <li>本页 render 次数：<code>{pageRendersRef.current}</code></li>
            <li>tick：<code>{tick}</code></li>
            <li>无关更新耗时：<code>{tickMs === null ? '-' : `${tickMs.toFixed(1)} ms`}</code></li>
            <li>重建数据耗时：<code>{rebuildMs === null ? '-' : `${rebuildMs.toFixed(1)} ms`}</code></li>
          </ul>
        </section>

        <section>
          <h3>怎么验证</h3>
          <ol className="muted small" style={{ paddingLeft: 18, lineHeight: 1.7 }}>
            <li>先点任意 Marker：日志出现当前 <code>tick</code>。</li>
            <li>点「无关 re-render +N」后，再点同一个 Marker：日志里的 <code>tick</code> 变成新值 —— Outer shell 保证回调始终是最新闭包。</li>
            <li>React DevTools → Profiler 记录后点「无关 re-render +1」：本页和 <code>Marker</code>（外层 shell）会更新，但组件树里的 <code>MarkerInner</code> 不再重渲染，耗时基本只剩 Outer 的 ref 赋值。</li>
            <li>点「重建数据」后再点击：position 引用变化 → <code>MarkerInner</code> 正常重渲染。</li>
          </ol>
          <p className="muted small">
            memo 比对发生在 <code>MarkerInner</code>；外层 <code>Marker</code> 每次 render 只刷新 latest ref，保证事件回调是新闭包。
          </p>
        </section>

        <section>
          <h3>点击日志（{logLines.length}）</h3>
          <div style={{ maxHeight: 180, overflowY: 'auto', background: '#111', color: '#0f0', borderRadius: 4, padding: 8, fontSize: 11, fontFamily: 'monospace' }}>
            {logLines.length === 0 ? <div style={{ color: '#666' }}>点击地图上的 Marker</div> : logLines.map((line, i) => <div key={i}>{line}</div>)}
          </div>
        </section>
      </div>
    </div>
  );
}
