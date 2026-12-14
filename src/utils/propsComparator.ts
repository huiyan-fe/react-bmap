/**
 * React.memo 共享比较器：忽略事件回调的身份变化，其余 props 浅比较。
 *
 * 四个工厂（Overlay / Control / Layer / 可视化图层）都是「不 memo 的 Outer
 * + memo 的 Inner」结构：Outer 每次 render 都会把最新 props 写入 ref，
 * Inner 命中 memo 不 render 时，事件分发仍从 ref 读到最新回调。
 * 因此忽略回调身份不会造成旧闭包问题。
 *
 * 只忽略「两个值都是函数」的情况：
 * - undefined ↔ 函数 仍会触发重渲染，保证订阅/回调启用状态能同步；
 * - 其它普通 props（包括 icon / text / style 这类语义函数）仍按引用比较。
 */
export function createPropsComparator<P>(
  ignoredProps: ReadonlyArray<keyof P & string> = [],
) {
  const ignored = ignoredProps.length > 0 ? new Set<string>(ignoredProps) : null;
  return (prev: Readonly<P>, next: Readonly<P>): boolean => {
    const a = prev as Record<string, unknown>;
    const b = next as Record<string, unknown>;
    for (const k in a) {
      if (ignored?.has(k) && typeof a[k] === 'function' && typeof b[k] === 'function') continue;
      if (!Object.is(a[k], b[k])) return false;
    }
    for (const k in b) {
      if (ignored?.has(k) && typeof a[k] === 'function' && typeof b[k] === 'function') continue;
      if (!Object.is(a[k], b[k])) return false;
    }
    return true;
  };
}
