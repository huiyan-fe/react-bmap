import type { BMapVersion, UnsupportedBehavior } from '../types';
import type { BMapDriver } from './types';

/**
 * 按版本异步加载 driver，供 BMapProvider 使用。
 *
 * 与 createDriver 的选择规则一致（'3.0' → v3，其余 → v4），区别是 driver 模块用动态 import 按需拉取：
 * 用 4.0+ 的页面不会下载 v3Driver。v3Driver 复用 v4Driver 的骨架，所以 3.0 页面两份都会加载。
 * 公开的 createDriver 保持同步签名不变，只有直接引用它的用户才会把两个 driver 都打进包。
 */
function importFactory(version: BMapVersion) {
  return version === '3.0'
    ? import('./v3Driver').then((m) => m.createV3Driver)
    : import('./v4Driver').then((m) => m.createV4Driver);
}

/** 提前开始下载 driver 模块（与 SDK 脚本并行），失败留给 loadDriver 报告。 */
export function preloadDriver(version: BMapVersion): void {
  importFactory(version).catch(() => { /* loadDriver 会再次 import 并抛出 */ });
}

export async function loadDriver(
  version: BMapVersion,
  rawSDK: unknown,
  opts: { unsupportedBehavior: UnsupportedBehavior },
): Promise<BMapDriver> {
  let create: Awaited<ReturnType<typeof importFactory>>;
  try {
    create = await importFactory(version);
  } catch (cause) {
    // 区分于 SDK 脚本加载失败：这里是本库自己的 chunk 没拉到（多见于发版后旧页面请求已删除的文件）
    throw new Error(`[react-bmap] driver 模块加载失败（version=${version}）：${cause instanceof Error ? cause.message : String(cause)}`);
  }
  return create(rawSDK as any, version === 'gl' ? { ...opts, version } : opts);
}
