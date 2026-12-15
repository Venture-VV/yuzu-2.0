// 催菜本机待重提记录只认哪一种请求（菜品 SKU 表第 2 批 2c 审查修正，#599 Codex 审查）：封闭格式，多带字段、地址或编号对不上的都不认。
import { expect } from 'vitest';
import { test } from './steps';
import { rushOpLabel } from '../src/client/features/frontline/rushOpsFormat';

const key = '0b6f1c1e-3a2d-4d8e-9a51-2f7f9b0c1d23';
const op = (url: string, body: unknown, k = key, method: 'POST' | 'PUT' = 'POST') => rushOpLabel({ key: k, method, url, body });

test('催菜本机待重提记录', async ({ step }) => {
  await step('认得催菜：地址、方法对，内容只有操作编号且就是记录的编号', () => expect(op('/api/dining/items/12/rush', { clientKey: key })).toBe('催菜'));

  await step('不认：别的地址、PUT、编号对不上、多带字段、编号不是 UUID', () => {
    expect(op('/api/dining/items/0/rush', { clientKey: key })).toBeNull();
    expect(op('/api/dining/items/12/rush/x', { clientKey: key })).toBeNull();
    expect(op('/api/kitchen/items/12/serve', { clientKey: key })).toBeNull();
    expect(op('/api/dining/items/12/rush', { clientKey: key }, key, 'PUT')).toBeNull();
    expect(op('/api/dining/items/12/rush', { clientKey: '1b6f1c1e-3a2d-4d8e-9a51-2f7f9b0c1d23' })).toBeNull();
    expect(op('/api/dining/items/12/rush', { clientKey: key, staffId: 1 })).toBeNull();
    expect(op('/api/dining/items/12/rush', {})).toBeNull();
    expect(op('/api/dining/items/12/rush', [key])).toBeNull();
    expect(op('/api/dining/items/12/rush', { clientKey: 'abc' }, 'abc')).toBeNull();
  });
});
