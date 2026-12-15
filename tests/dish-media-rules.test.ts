// 电子菜单第 E1 批「菜品图文」的三条规则（店主 2026-12-14 确认，docs/EMENU_MENUS.md 第 4、5 节）：页面与服务端共用，不要数据库。
//   · 英文齐（MU14）：拦「写了中文介绍没写英文介绍也算齐」——那样英文不齐的菜会被导进菜单、外宾切到英文看到中文；
//   · 长菜名（MU17）：拦「25 个字的菜名当成两行放得下」——平板上被截断却不提醒写短名；
//   · 照片文件名（MU15）：拦「-大图」认成主图、非图片文件被当照片。

import { expect } from 'vitest';
import { test } from './steps';
import { dishEnglishGaps, longNameIssues, menuNameLines, parsePhotoName } from '../src/shared/dish-media-sheet';

test('规则（MU14、MU15、MU17）', async ({ step }) => {
  await step('英文齐：英文名必填；写了中文的小字、介绍、口味标签要有英文', () => {
    const base = { nameEn: 'Pork', tagline: '', taglineEn: '', intro: '', introEn: '', attrs: [] as string[], attrsEn: [] as string[] };
    expect(dishEnglishGaps(base)).toEqual([]);
    expect(dishEnglishGaps({ ...base, nameEn: '' })).toEqual(['英文名']);
    expect(dishEnglishGaps({ ...base, intro: '慢炖两小时' })).toEqual(['介绍英文']);
    expect(dishEnglishGaps({ ...base, attrs: ['微辣', '招牌'], attrsEn: ['Mild'] })).toEqual(['口味标签英文']);
  });
  await step('长菜名：15 个字两行放得下，25 个字两行放不下；写了平板上的菜名看短名', () => {
    expect(menuNameLines('一二三四五六七八九十一二三四五')).toBe(2);
    const long = '一二三四五六七八九十一二三四五六七八九十一二三四五';
    expect(longNameIssues({ name: long, menuName: '', nameEn: 'Pork' })).toEqual(['中文名两行放不下']);
    expect(longNameIssues({ name: long, menuName: '短名', nameEn: 'Pork' })).toEqual([]);
    expect(longNameIssues({ name: '红烧肉', menuName: '', nameEn: 'Braised pork belly with preserved mustard greens in soy' })).toEqual(['英文名两行放不下']);
  });
  await step('照片文件名：编码、菜名都行，「-大图」是详情大图，不是图片的不收', () => {
    expect(parsePhotoName('CP0123.jpg')).toEqual({ key: 'CP0123', slot: 'image' });
    expect(parsePhotoName('红烧肉-大图.PNG')).toEqual({ key: '红烧肉', slot: 'detail' });
    expect(parsePhotoName('说明.txt')).toBeNull();
  });
});
