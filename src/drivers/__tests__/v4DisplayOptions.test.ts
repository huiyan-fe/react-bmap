import { describe, it, expect, vi } from 'vitest';
import { createV4Driver } from '../v4Driver';

const rawMap = { setDisplayOptions: vi.fn() };
const driver = createV4Driver({} as any, { unsupportedBehavior: 'ignore' });
const handle = { __brand: 'MapHandle', raw: rawMap } as any;

describe('v4Driver.setDisplayOptions', () => {
  it('poi:false 自动补 poiText/poiIcon=false（SDK 运行时只认这两个）', () => {
    driver.setDisplayOptions(handle, { poi: false });
    expect(rawMap.setDisplayOptions).toHaveBeenLastCalledWith({ poi: false, poiText: false, poiIcon: false });
  });

  it('poi:true 自动补 poiText/poiIcon=true（撤销上一次的 false）', () => {
    driver.setDisplayOptions(handle, { poi: true });
    expect(rawMap.setDisplayOptions).toHaveBeenLastCalledWith({ poi: true, poiText: true, poiIcon: true });
  });

  it('显式传入的 poiText/poiIcon 不被覆盖', () => {
    driver.setDisplayOptions(handle, { poi: false, poiText: true });
    expect(rawMap.setDisplayOptions).toHaveBeenLastCalledWith({ poi: false, poiText: true, poiIcon: false });
  });

  it('poi:true + poiText:false 保留调用方意图（只显示 icon）', () => {
    driver.setDisplayOptions(handle, { poi: true, poiText: false });
    expect(rawMap.setDisplayOptions).toHaveBeenLastCalledWith({ poi: true, poiText: false, poiIcon: true });
  });

  it('未传 poi 时原样透传（如只关建筑）', () => {
    driver.setDisplayOptions(handle, { building: false });
    expect(rawMap.setDisplayOptions).toHaveBeenLastCalledWith({ building: false });
  });
});
