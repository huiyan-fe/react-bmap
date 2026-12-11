/**
 * DisplayOptions 归一化。
 *
 * SDK 4.0 运行时只认 `poiText` / `poiIcon`：单独传 `poi` 不会生效，且这两项会保留上一次的值。
 * 这里按官方 d.ts 语义把 `poi` 同步成两项，构造期（MapOptions.displayOptions）和运行时
 * （setDisplayOptions）共用，保证 poi 开关真正生效、来回切换都能恢复。
 */
import type { DisplayOptions } from '../types/core';

export function normalizeDisplayOptions(options: DisplayOptions): DisplayOptions {
  const opts: DisplayOptions = { ...options };
  if (opts.poi === false) {
    if (opts.poiText === undefined) opts.poiText = false;
    if (opts.poiIcon === undefined) opts.poiIcon = false;
  } else if (opts.poi === true) {
    if (opts.poiText === undefined) opts.poiText = true;
    if (opts.poiIcon === undefined) opts.poiIcon = true;
  }
  return opts;
}
