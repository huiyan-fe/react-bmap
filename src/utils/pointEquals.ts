import type { Point } from '../types';

/**
 * 经纬度误差容忍比较，避免浮点误差导致受控循环。
 */
export function pointEquals(a: Point | null | undefined, b: Point | null | undefined, eps = 1e-7): boolean {
  if (!a || !b) return a === b;
  return Math.abs(a.lng - b.lng) <= eps && Math.abs(a.lat - b.lat) <= eps;
}

/**
 * 点数组按坐标线性比较。用于 path 这类长数组：避免 stableStringify 每 render 的
 * 序列化开销，内联 path={[...]} 时内容不变也能跳过 setOverlayPath。
 */
export function pointPathEquals(
  a: readonly Point[] | null | undefined,
  b: readonly Point[] | null | undefined,
  eps = 1e-7,
): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (!pointEquals(a[i], b[i], eps)) return false;
  }
  return true;
}

export function pointToPlain(p: unknown): Point | null {
  if (!p) return null;
  const r = p as { lng?: number; lat?: number };
  if (typeof r.lng !== 'number' || typeof r.lat !== 'number') return null;
  return { lng: r.lng, lat: r.lat };
}
