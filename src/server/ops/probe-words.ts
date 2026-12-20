// 探针的纯判断（进化线 E18，docs/EVOLUTION.md「探针」一节）：词表、来回修改、同名只差后缀、「其他」手填的常见词。
// 不连数据库，单测在 tests/probe-unit.test.ts。词表只放这一处，要加词改这里。

/** 把规则塞进名字、备注、自定义字段的绕路写法：名字或备注里出现这些词就报（店主 2026-12-11 JH2「绕路写法」） */
export const WORKAROUND_WORDS = ['临时', '手动', '手工', '备用', '测试', '勿用', '别用', '不要用', '停用', '作废', '旧版', '暂用', '先用', '待定', '待删', '复制'] as const;
/** 「按…算」「按…收」「按…计」这类把计价规则写进名字的 */
const RULE_IN_NAME = /按.{1,8}?(算|收|计|结|扣|折)/u;

/** 名字或备注命中的绕路词（没有返回空数组）；「按…算」记成「按…算」一项 */
export function workaroundHits(text: string | null | undefined): string[] {
  if (!text) return [];
  const hits: string[] = WORKAROUND_WORDS.filter((w) => text.includes(w));
  const rule = RULE_IN_NAME.exec(text);
  if (rule) hits.push(`按…${rule[1]}`);
  return hits;
}

/**
 * 规格、颜色、尺寸这类后缀：这是同一样东西的不同款（「记号笔（红）/（黑）」「T 恤 L / XL」「可乐（330ml）/（500ml）」），
 * 不是重复建的档，「同名只差后缀」不把它们归一组（2026-12-20 正式服一直顶在 40 组上限，大半是这一类，真正复制出来的被淹没）。
 * 括号里用「/」「、」、空格隔开的几段（「（红/L）」「（500ml×24瓶）」）每一段都是规格才算。
 */
const COLOR = /^(深|浅|亮|暗|哑光|磨砂|玫|酒|天|藏|宝|墨|奶|雾)?(红|黑|白|蓝|绿|黄|紫|粉|灰|橙|棕|褐|金|银|咖啡?|米|青|彩|透明|原木|卡其|杏|驼|本)色?$/u;
const SIZE =
  /^((x{0,3}|[2-5]x)[sml]|xxs|均码|大|中|小|特大|超大|加大|加长|标准|迷你|[大中小特超]号|[大中小]份|[大中小]杯|超大杯|[大中小]碗|[大中小]盘|单人|双人|半份|整份|例牌|长款|短款|长袖|短袖|男款|女款|童款|男|女|儿童|成人)$/iu;
const SPEC =
  /^\d+(\.\d+)?([*×x/]\d+(\.\d+)?)*\s*(ml|l|g|kg|cm|mm|m|p|w|v|mah|毫升|升|克|千克|公斤|斤|两|厘米|毫米|米|寸|英寸|码|号|片|包|袋|瓶|罐|听|盒|箱|支|个|只|条|张|双|对|卷|抽|粒|颗|枚|件|套|人份|人|位|份|装|入|斤装|分钟|小时|度)([*×x/]\d+\s*[\p{Script=Han}a-z]*)*$/iu;
export function isVariantSuffix(text: string): boolean {
  const parts = text
    .normalize('NFKC')
    .trim()
    .split(/[\s/、,，+·|]+/u)
    .filter(Boolean);
  return parts.length > 0 && parts.every((p) => COLOR.test(p) || SIZE.test(p) || SPEC.test(p));
}

/**
 * 同名只差后缀：去掉末尾的数字、括号、「副本」「新」「(2)」「-B」这类再比；同一个底名下有两个以上不同的名字就算一组。
 * 末尾是规格、颜色、尺寸（isVariantSuffix）的不去掉：那是不同款，不算重复。
 */
export function nameBase(name: string): string {
  let s = name.normalize('NFKC').trim();
  for (let i = 0; i < 4; i++) {
    const bracket = /\s*[(（[【]([^)）\]】]{0,12})[)）\]】]\s*$/u.exec(s);
    const letter = /[\s\-_·.#]*([a-z])\s*$/iu.exec(s);
    let next = s;
    if (bracket) {
      if (!isVariantSuffix(bracket[1]!)) next = s.slice(0, bracket.index);
    } else if (letter && SIZE.test(letter[1]!)) {
      // 「T恤 L」「T恤-M」：单个字母 S / M / L 是尺码，不去
    } else {
      next = s.replace(/[\s\-_·.#]*(副本|拷贝|复制|copy|新|旧|新版|旧版|备用|临时|测试)\s*$/iu, '').replace(/[\s\-_·.#]*(\d{1,3}|[a-z])\s*$/iu, '');
    }
    next = next.trim();
    if (next === s) break;
    s = next;
  }
  return s.toLowerCase();
}

export function similarNameGroups(names: readonly string[]): string[][] {
  const groups = new Map<string, Set<string>>();
  for (const n of names) {
    const trimmed = n.trim();
    if (!trimmed) continue;
    const base = nameBase(trimmed);
    if ([...base].length < 2) continue;
    if (!groups.has(base)) groups.set(base, new Set());
    groups.get(base)!.add(trimmed);
  }
  return [...groups.values()].filter((g) => g.size >= 2).map((g) => [...g].sort());
}

export interface ConfigChange {
  action: string;
  /** 改的是哪一项（target_type + target_id；没有就用动作名） */
  target: string;
  at: Date;
  /** 排序类保存（整份顺序存一次，如分区 ↑/↓）：短时间里连着的几次在 flipFlops 里只算一次 */
  sort?: boolean;
}

/**
 * 排序类保存连着几次算一次的间隔：和同一项上一次排序保存相隔不超过这么久，算同一次调整。
 * 判断依据：分区、项目分类这类页面每点一次 ↑/↓ 就把整份顺序存一次（ZonesCard.tsx 的 move），挪一项五格就是五条审计，
 * 一次调整里两下点击隔几秒；配置人员真改主意再回来重排，通常隔得远得多。10 分钟够把一次调整收拢、又不至于把分开的两次并掉。
 */
export const SORT_MERGE_MS = 10 * 60_000;

/** 排序类保存认法：审计 detail 的 summary 写成「分区排序：…」「项目分类排先后：…」「调整…的先后：…」，或 change 带 order */
export function isSortSave(detail: unknown): boolean {
  if (!detail || typeof detail !== 'object') return false;
  const d = detail as Record<string, unknown>;
  if (typeof d.change === 'string' && /order|sort/i.test(d.change)) return true;
  return typeof d.summary === 'string' && /(排序|排先后|先后|顺序)\s*[:：]/u.test(d.summary);
}

/**
 * 来回修改：同一项在窗口里改了 minTimes 次以上（默认 7 天、3 次）；按次数从多到少。
 * 排序类保存（sort）和同一项上一次排序保存相隔不超过 SORT_MERGE_MS 的不另算一次（连着点 ↑/↓ 是一次调整）。
 */
export function flipFlops(changes: readonly ConfigChange[], now: Date, opts: { days?: number; minTimes?: number } = {}): { action: string; target: string; times: number; last: string }[] {
  const days = opts.days ?? 7;
  const min = opts.minTimes ?? 3;
  const since = now.getTime() - days * 86_400_000;
  const byKey = new Map<string, { action: string; target: string; times: number; last: Date; lastSort: number | null }>();
  for (const c of [...changes].sort((x, y) => x.at.getTime() - y.at.getTime())) {
    if (c.at.getTime() < since) continue;
    const key = `${c.action}\u0000${c.target}`;
    const t = c.at.getTime();
    const cur = byKey.get(key);
    if (cur) {
      const merged = c.sort && cur.lastSort !== null && t - cur.lastSort <= SORT_MERGE_MS;
      if (!merged) cur.times += 1;
      cur.lastSort = c.sort ? t : null;
      if (c.at > cur.last) cur.last = c.at;
    } else byKey.set(key, { action: c.action, target: c.target, times: 1, last: c.at, lastSort: c.sort ? t : null });
  }
  return [...byKey.values()]
    .filter((x) => x.times >= min)
    .sort((a, b) => b.times - a.times || a.target.localeCompare(b.target))
    .map((x) => ({ action: x.action, target: x.target, times: x.times, last: x.last.toISOString() }));
}

/** 原因是不是选了「其他」再手填：「其他：……」「其他 ……」「其它-……」；返回手填的那段（没手填的返回空字符串，不是「其他」返回 null） */
export function otherNote(reason: string | null | undefined): string | null {
  if (!reason) return null;
  const m = /^\s*(其他|其它|other)\s*[:：\-—,，、\s]?\s*(.*)$/isu.exec(reason);
  return m ? m[2]!.trim() : null;
}

const STOP = new Set(['的', '了', '是', '在', '和', '就', '也', '都', '要', '不', '有', '没有', '这个', '那个', '一下', '客人', '顾客', '因为', '所以', '然后', '已经', '现在', '需要']);

/** 手填备注的常见词（按词频，前 n 个）：中文按词切（Intl.Segmenter），一个字的、纯数字的、打码留下的「*」不算 */
export function topWords(texts: readonly string[], n = 10): { word: string; times: number }[] {
  const seg = new Intl.Segmenter('zh', { granularity: 'word' });
  const counts = new Map<string, number>();
  for (const t of texts) {
    const seen = new Set<string>();
    for (const s of seg.segment(t)) {
      if (!s.isWordLike) continue;
      const w = s.segment.trim().toLowerCase();
      if ([...w].length < 2 || /^\d+$/.test(w) || w.includes('*') || STOP.has(w)) continue;
      // 一条备注里同一个词只算一次：看的是「几条备注提到」
      if (seen.has(w)) continue;
      seen.add(w);
      counts.set(w, (counts.get(w) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, n)
    .map(([word, times]) => ({ word, times }));
}
