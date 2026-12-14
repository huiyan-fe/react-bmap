import { describe, it, expect } from 'vitest';
import { createPropsComparator } from '../propsComparator';

describe('createPropsComparator', () => {
  it('忽略事件回调的身份变化', () => {
    const cmp = createPropsComparator<{ size: number; onClick?: () => void }>(['onClick']);
    expect(cmp({ size: 1, onClick: () => {} }, { size: 1, onClick: () => {} })).toBe(true);
  });

  it('非事件 prop 变化 → 重新渲染', () => {
    const cmp = createPropsComparator<{ size: number; onClick?: () => void }>(['onClick']);
    expect(cmp({ size: 1, onClick: () => {} }, { size: 2, onClick: () => {} })).toBe(false);
  });

  it('事件回调从无到有 / 从有到无 → 重新渲染（保证订阅状态同步）', () => {
    const cmp = createPropsComparator<{ onClick?: () => void }>(['onClick']);
    expect(cmp({}, { onClick: () => {} })).toBe(false);
    expect(cmp({ onClick: () => {} }, {})).toBe(false);
  });

  it('未声明为事件的函数 prop 仍按引用比较（icon / text 等语义函数）', () => {
    const cmp = createPropsComparator<{ icon?: () => void; onClick?: () => void }>(['onClick']);
    expect(cmp({ icon: () => {} }, { icon: () => {} })).toBe(false);
  });
});
