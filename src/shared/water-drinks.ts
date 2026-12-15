// 水吧饮品的「温度」「糖度」（店主 2026-12-15：水吧的饮品单独一个编辑弹窗，去掉加料、套餐，固定温度、糖度两项；
// 每杯能选的不一样，菜品表里也能成批填，docs/WATER_DRINKS.md）。
//
// 不另建表：温度、糖度就是这杯饮品上叫「温度」「糖度」的两个做法组（8.1.17 的做法组，dish_methods、dish_method_groups），
// 点单、出品单、加价、核对全照做法走（@shared/dishes 的 methodChoiceProblem）。这里只管两件事：
//   · 一格的写法：和店主的饮品表一样用「/」隔开，「正常冰/少冰/少少冰/去冰」「冰沙」「冷/热」；要加价的写「热+2」；空着 = 这杯不设；
//   · 换成做法：填了的组是必选（点单页、吧台默认选第一个），别的做法组原样留在后面。
// 纯规则，不连库：编辑弹窗、菜品表上传与服务端核对共用。

import { parseYuan } from './money';
import { MAX_DISH_METHOD_GROUPS, MAX_DISH_METHOD_LENGTH, MAX_DISH_METHOD_PRICE, MAX_DISH_METHODS, type DishMethodGroup, type DishMethodOption } from './dishes';

/** 两项，固定这个先后（点单时先选温度、再选糖度） */
export const WATER_FIELDS = [
  { key: 'temp', group: '温度' },
  { key: 'sugar', group: '糖度' },
] as const;
export type WaterField = (typeof WATER_FIELDS)[number]['key'];
export const WATER_GROUP: Record<WaterField, string> = { temp: '温度', sugar: '糖度' };
const WATER_GROUP_NAMES: readonly string[] = WATER_FIELDS.map((f) => f.group);
export const isWaterGroup = (name: string): boolean => WATER_GROUP_NAMES.includes(name);

/** 一项最多几种（温度、糖度各自；一道菜的做法一共最多 MAX_DISH_METHODS 种） */
export const MAX_WATER_CHOICES = 10;

/** 常用的几种写法（照店主 2026-12-15 发来的饮品表）：编辑弹窗里点一下填上；店里别的饮品用过的排在前面 */
export const WATER_PRESETS: Record<WaterField, readonly string[]> = {
  temp: ['正常冰/少冰/少少冰/去冰', '冰沙', '冷/热'],
  sugar: ['正常糖/少糖/少少糖/无糖（不推荐）', '无糖'],
};

/** 一种选法：名字与加价（分） */
export interface WaterChoice {
  name: string;
  price: number;
}

/** 隔开几种的写法：「/」（店主的表）、顿号、逗号、分号、竖线；换行与空格另算，见 splitChoices */
const SEPARATORS = /[/／、,，;；|｜]+/;
const PLUS_START = /^[+＋]/;
const PLUS_END = /[+＋]$/;

/**
 * 切成一种一段：「/」「、」这些一定隔开；空格也隔开，只是加号两边的不算（「热 + 2」「热+ ¥2」是一种）。
 * 逐段拼回、不用会回溯的正则（CodeQL：一长串空格时「\s*[+]\s*」要平方的时间）
 */
function splitChoices(text: string): string[] {
  const parts: string[] = [];
  for (const chunk of text.split(SEPARATORS)) {
    const words = chunk.split(/\s+/).filter(Boolean);
    words.forEach((w, i) => {
      if (i > 0 && (PLUS_START.test(w) || PLUS_END.test(words[i - 1]!))) parts[parts.length - 1] += w;
      else parts.push(w);
    });
  }
  return parts;
}

/** 一种的写法：名字，后面可以跟「+2」「＋¥2.5」「+2元」（切好的一段里没有空格） */
const ONE = /^(.+?)(?:[+＋]¥?([0-9０-９]+(?:[.．][0-9０-９]{1,2})?)元?)?$/;
/** 名字里不能留的：冒号（表里分组的写法）与加号 */
const BAD_NAME = /[:：+＋]/;

const yuanText = (cents: number) => (cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2));

/** 一格的标准写法：「正常冰/少冰/热+2」；没有为空 */
export const waterChoicesText = (list: readonly WaterChoice[]): string => list.map((c) => (c.price > 0 ? `${c.name}+${yuanText(c.price)}` : c.name)).join('/');

export type WaterParse = { ok: true; choices: WaterChoice[]; text: string } | { ok: false; message: string };

/**
 * 读一格：「正常冰/少冰/少少冰/去冰」「冷 / 热+2」。空着（或只写「无」「不设」）= 这杯不设这一项。
 * label 是这一项的名字（「温度」「糖度」），写进出错的话里
 */
export function parseWaterChoices(raw: string, label: string): WaterParse {
  const text = raw.trim();
  if (text === '' || ['无', '不设', '没有', '-', '—'].includes(text)) return { ok: true, choices: [], text: '' };
  const choices: WaterChoice[] = [];
  for (const part of splitChoices(text)) {
    const m = ONE.exec(part);
    const name = (m?.[1] ?? part).trim();
    if (!name || BAD_NAME.test(name)) return { ok: false, message: `${label}「${part}」看不懂：几种用「/」隔开，要加价的写「热+2」` };
    if (name.length > MAX_DISH_METHOD_LENGTH) return { ok: false, message: `${label}「${name}」太长了：一种最多 ${MAX_DISH_METHOD_LENGTH} 个字` };
    let price = 0;
    if (m?.[2] !== undefined) {
      const cents = parseYuan(m[2]);
      if (cents === null || cents > MAX_DISH_METHOD_PRICE) return { ok: false, message: `${label}「${part}」的加价不对（最多加 ¥${MAX_DISH_METHOD_PRICE / 100}）` };
      price = cents;
    }
    if (choices.some((c) => c.name === name)) return { ok: false, message: `${label}里「${name}」写了两次` };
    choices.push({ name, price });
  }
  if (choices.length > MAX_WATER_CHOICES) return { ok: false, message: `${label}最多 ${MAX_WATER_CHOICES} 种（写了 ${choices.length} 种）` };
  return { ok: true, choices, text: waterChoicesText(choices) };
}

/** 一杯饮品现在的做法拆开：温度、糖度两项，和别的做法（加了别的做法组的老饮品；原样留着） */
export interface WaterSplit {
  temp: WaterChoice[];
  sugar: WaterChoice[];
  /** 温度、糖度以外的做法与做法组 */
  others: { options: DishMethodOption[]; groups: DishMethodGroup[] };
}

export function splitWater(options: readonly DishMethodOption[], groups: readonly DishMethodGroup[]): WaterSplit {
  const of = (g: string) => options.filter((o) => o.group === g && groups.some((x) => x.name === g)).map((o) => ({ name: o.name, price: o.price }));
  const isWater = (o: DishMethodOption) => isWaterGroup(o.group) && groups.some((x) => x.name === o.group);
  return {
    temp: of(WATER_GROUP.temp),
    sugar: of(WATER_GROUP.sugar),
    // 组名叫温度、糖度却没有这一组的（不该有）当不分组
    others: { options: options.filter((o) => !isWater(o)).map((o) => (isWaterGroup(o.group) ? { ...o, group: '' } : o)), groups: groups.filter((g) => !isWaterGroup(g.name)) },
  };
}

/** 现在的写法（菜品表一格、编辑弹窗一栏） */
export const waterTextOf = (options: readonly DishMethodOption[], groups: readonly DishMethodGroup[]): Record<WaterField, string> => {
  const s = splitWater(options, groups);
  return { temp: waterChoicesText(s.temp), sugar: waterChoicesText(s.sugar) };
};

export type WaterMerge = { ok: true; options: DishMethodOption[]; groups: DishMethodGroup[] } | { ok: false; message: string };

/**
 * 换上新的温度、糖度（没给的那一项照原样），别的做法组原样接在后面。填了的组是必选：点单页、吧台默认选第一个。
 * 一道菜的做法最多 MAX_DISH_METHODS 种、做法组最多 MAX_DISH_METHOD_GROUPS 组，同一个名字只能在一处
 */
export function mergeWater(current: { options: readonly DishMethodOption[]; groups: readonly DishMethodGroup[] }, next: Partial<Record<WaterField, readonly WaterChoice[]>>): WaterMerge {
  const now = splitWater(current.options, current.groups);
  const options: DishMethodOption[] = [];
  const groups: DishMethodGroup[] = [];
  for (const f of WATER_FIELDS) {
    const list = next[f.key] ?? now[f.key];
    if (list.length === 0) continue;
    // 没换的那一项照原来的必选设置（老饮品在通用编辑框里设过「不必选」的不动）；换了的一律必选
    const was = current.groups.find((g) => g.name === f.group);
    groups.push({ name: f.group, required: next[f.key] === undefined && was ? was.required : true });
    options.push(...list.map((c) => ({ name: c.name, group: f.group, price: c.price })));
  }
  options.push(...now.others.options);
  groups.push(...now.others.groups);
  const seen = new Map<string, string>();
  for (const o of options) {
    const where = o.group || '其他做法';
    const dup = seen.get(o.name);
    if (dup !== undefined) return { ok: false, message: dup === where ? `「${o.name}」写了两次` : `「${o.name}」在${dup}和${where}里都有：一种只能写在一处` };
    seen.set(o.name, where);
  }
  if (options.length > MAX_DISH_METHODS) return { ok: false, message: `一杯饮品的温度、糖度和别的做法加起来最多 ${MAX_DISH_METHODS} 种（现在 ${options.length} 种）` };
  if (groups.length > MAX_DISH_METHOD_GROUPS) return { ok: false, message: `做法最多分 ${MAX_DISH_METHOD_GROUPS} 组` };
  return { ok: true, options, groups };
}

/** 编辑弹窗里「常用」那几个：店里别的饮品用过的（用得多的在前），再接上 WATER_PRESETS 里没出现过的；最多 limit 个 */
export function waterPresetsOf(used: readonly string[], field: WaterField, limit = 5): string[] {
  const counts = new Map<string, number>();
  for (const t of used) if (t) counts.set(t, (counts.get(t) ?? 0) + 1);
  const fromShop = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t);
  return [...new Set([...fromShop, ...WATER_PRESETS[field]])].slice(0, limit);
}
