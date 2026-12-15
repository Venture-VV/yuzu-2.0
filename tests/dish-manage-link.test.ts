// 「去菜品管理改」的跳转参数（菜品 SKU 表第 3 批，docs/DISH_SKU_MATRIX.md 第 3.1 节，components/DishManageLink）：
// 拼出来的地址读得回来；「回到…」只认本系统里的路径（「//」「/\」开头的会被浏览器当成别的网站，不认）。
import { expect } from 'vitest';
import { test } from './steps';
import { dishManageHref, readDishManageParams } from '../src/client/components/DishManageLink';

const search = (href: string) => href.slice(href.indexOf('?'));

test('去菜品管理改：跳转参数', async ({ step }) => {
  await step('拼出来的地址读得回来（菜、搜索、从哪来、回哪去）', () => {
    const href = dishManageHref({ from: '餐饮设置', back: '/admin/dining/settings?tab=rules', dish: 12, q: '热菜档' });
    expect(href.startsWith('/admin/dining/dishes?')).toBe(true);
    expect(readDishManageParams(search(href))).toEqual({ dish: 12, q: '热菜档', back: { from: '餐饮设置', to: '/admin/dining/settings?tab=rules' } });
  });
  await step('不是从别处跳来的：没有「回到」；菜的编号不对的不认', () => {
    expect(readDishManageParams('')).toEqual({ dish: null, q: '', back: null });
    expect(readDishManageParams('?dish=abc&from=x').dish).toBeNull();
    expect(readDishManageParams('?dish=-3').dish).toBeNull();
  });
  await step('回去的地址只认本系统的路径', () => {
    const back = (to: string) => readDishManageParams(`?${new URLSearchParams({ from: '餐饮设置', back: to })}`).back;
    expect(back('/admin/dining/settings')).toEqual({ from: '餐饮设置', to: '/admin/dining/settings' });
    for (const bad of ['//evil.example', '/\\evil.example', 'https://evil.example', 'javascript:alert(1)', '/a b', 'admin/dining']) expect(back(bad), bad).toBeNull();
  });
});
