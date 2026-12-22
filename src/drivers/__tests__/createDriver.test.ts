import { describe, it, expect } from 'vitest';
import { createDriver } from '../createDriver';
import { loadDriver } from '../loadDriver';
import { CAPABILITY_MATRIX } from '../capabilityMatrix';

// driver 构造期不触碰 rawSDK（仅在方法调用时惰性访问），所以路由测试传空壳即可。
const rawSDK = {} as unknown;
const opts = { unsupportedBehavior: 'ignore' as const };

describe('createDriver 版本路由', () => {
  it("'3.0' → v3 driver（version=3.0，使用 v3 能力矩阵）", () => {
    const d = createDriver('3.0', rawSDK, opts);
    expect(d.version).toBe('3.0');
    expect(d.capabilities).toBe(CAPABILITY_MATRIX['3.0']);
  });

  it("'4.0' → v4 driver（使用 v4 能力矩阵）", () => {
    const d = createDriver('4.0', rawSDK, opts);
    expect(d.version).toBe('4.0');
    expect(d.capabilities).toBe(CAPABILITY_MATRIX['4.0']);
  });

  it('未知的更高版本（如 5.0）按 4.0 baseline 处理', () => {
    const d = createDriver('5.0', rawSDK, opts);
    // createDriver 非 3.0 分支不透传 version，v4Driver 默认回落 4.0
    expect(d.capabilities).toBe(CAPABILITY_MATRIX['4.0']);
  });

  it('driver 暴露 rawSDK 与 unsupportedBehavior', () => {
    const d = createDriver('4.0', rawSDK, opts);
    expect(d.rawSDK).toBe(rawSDK);
    expect(d.unsupportedBehavior).toBe('ignore');
  });

  it.each(['3.0', '4.0', 'gl'] as const)('地图句柄带有实际版本 %s，原生实例保持不变', (version) => {
    class NativeMap {}
    const driver = createDriver(version, { Map: NativeMap }, opts);
    const handle = driver.createMap(document.createElement('div'), {});
    expect(handle).toMatchObject({ version, __brand: 'MapHandle' });
    expect(handle.raw).toBeInstanceOf(NativeMap);
    expect(handle.raw).not.toHaveProperty('version');
  });
});

// BMapProvider 走的异步加载路径：路由规则必须与 createDriver 完全一致
describe('loadDriver 版本路由与 createDriver 一致', () => {
  it.each(['3.0', '4.0', 'gl', '5.0'] as const)('%s', async (version) => {
    const loaded = await loadDriver(version, rawSDK, opts);
    const sync = createDriver(version, rawSDK, opts);
    expect(loaded.version).toBe(sync.version);
    expect(loaded.version).toBe(version === '5.0' ? '4.0' : version);
    expect(loaded.capabilities).toBe(sync.capabilities);
    expect(loaded.rawSDK).toBe(rawSDK);
    expect(Object.keys(loaded).sort()).toEqual(Object.keys(sync).sort());
  });
});
