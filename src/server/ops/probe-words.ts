// 探针的纯判断（进化线 E18，docs/EVOLUTION.md「探针」一节）：词表、名字带单价、来回修改、同名只差后缀、「其他」手填的常见词。
// 不连数据库，单测在 tests/probe-unit.test.ts。词表只放这一处，要加词改这里。

/** 把规则塞进名字、备注、自定义字段的绕路写法：名字或备注里出现这些词就报（店主 2026-12-11 JH2「绕路写法」） */
export const WORKAROUND_WORDS = ['临时', '手动', '手工', '备用', '测试', '勿用', '别用', '不要用', '停用', '作废', '旧版', '暂用', '先用', '待定', '待删', '复制'] as const;
/** 「按…算」「按…收」「按…计」这类把计价规则写进名字的 */
const RULE_IN_NAME = /按.{1,8}?(算|收|计|结|扣|折)/u;
/**
 * 品名里本来就有的词（去噪三，2026-12-21 #441 感知记录）：物料、菜品的名字里「手工」是品名（手工皂、手工水饺），不是「手工改价」那种绕路。
 * 只在调用方说是品名（productName）时去掉，且只去名字：备注里写「手工」照报。哪些表算品名由调用方定（probe-report.ts 的 PRODUCT_NAME_TABLES）。
 */
export const PRODUCT_NAME_OK_WORDS: readonly string[] = ['手工'];

/** 名字或备注命中的绕路词（没有返回空数组）；「按…算」记成「按…算」一项。productName：这是物料、菜品的品名，品名词不报 */
export function workaroundHits(text: string | null | undefined, opts: { productName?: boolean } = {}): string[] {
  if (!text) return [];
  const hits: string[] = WORKAROUND_WORDS.filter((w) => text.includes(w) && !(opts.productName && PRODUCT_NAME_OK_WORDS.includes(w)));
  const rule = RULE_IN_NAME.exec(text);
  if (rule) hits.push(`按…${rule[1]}`);
  return hits;
}

/**
 * 名字里写着单价（「牛肉 38元」「门票¥10」「拖鞋（5块）」）：把价格塞进名字，改价得改名、和价格表对不上，记成绕路写法「名字带单价」。
 * 只看名字（备注里写「加收 10 元」是正常说明）；「10元代金券」「100元储值卡」这类面额不算；充值方案、券、权益的名字本来就写面额，
 * 由调用方跳过（probe-report.ts 的 PRICE_NAME_OK）。这类名字不进「同名只差后缀」（2026-12-21 去噪二：demo 成本项把单价写进名字，各是各的）。
 * 「块」也是量词（去噪三，2026-12-21 #441 感知记录：物料「香皂 3块/件」被当成单价）：后面跟「/件」「每箱」「装」「一包」这类规格的不算；
 * 「元」「块钱」照报（「5元/件」是单价）。
 */
const PRICE_IN_NAME = /[¥￥]\s*\d|\d\s*(元|块钱|rmb|块(?!\s*(?:[/每装]|一\s*[件包箱盒袋提板条盘份])))(?![\p{Script=Han}]*(券|卡|码))/iu;
export const PRICE_WORD = '名字带单价';
export function priceInName(name: string | null | undefined): boolean {
  return !!name && PRICE_IN_NAME.test(name.normalize('NFKC'));
}

/**
 * 复制痕迹（去噪二，2026-12-21 #441 感知记录）。
 * 「X」与「X（说明）」——产地、形态、餐段、包装、规格、颜色——是不同的东西，不报；只有名字末尾带复制痕迹、或去掉空格并统一全半角后完全一样的才算重复。
 * - 强痕迹：副本、拷贝、复制、copy、带括号的编号「(1)」「（2）」。两个名字去掉强痕迹后一样就报，原名删了也报（「自助餐(1) / 自助餐(2)」）。
 * - 弱痕迹：「-2」「_2」「 2」「2」这样的末尾编号，新、旧、新版、旧版、备用、临时、测试（可带括号）。要原名也在才报：「自助餐 / 自助餐2」报，
 *   「包厢1 / 包厢2」「大厅-3 / 大厅-4」是正常编号，不报。
 */
const STRONG_MARK = /(?:[\s\-_·.#]*(?:副本|拷贝|复制|copy)(?:\s*\d{1,3})?|\s*[([【]\s*(?:副本|拷贝|复制|copy)?\s*\d{0,3}\s*[)\]】])$/iu;
const WEAK_MARK = /(?:[\s\-_·.#]*(?:新|旧|新版|旧版|备用|临时|测试)|\s*[([【]\s*(?:新|旧|新版|旧版|备用|临时|测试)\s*[)\]】]|[\s\-_·.#]*\d{1,3})$/iu;

/** 比较用的写法：全半角统一（NFKC）、去掉所有空白、字母小写。「自助 餐」「自助餐」「ＡＢ套餐」「ab套餐」各自是同一个 */
export function nameKey(name: string): string {
  return name.normalize('NFKC').replace(/\s+/gu, '').toLowerCase();
}

/** 去掉末尾的复制痕迹后的底名（比较用写法），以及去掉的是不是强痕迹 */
export function nameBase(name: string): { base: string; strong: boolean; marked: boolean } {
  let s = name.normalize('NFKC').trim();
  let strong = false;
  let marked = false;
  for (let i = 0; i < 4; i++) {
    const sm = STRONG_MARK.exec(s);
    const m = sm ?? WEAK_MARK.exec(s);
    if (!m || m.index === 0) break;
    if (sm) strong = true;
    marked = true;
    s = s.slice(0, m.index).trim();
  }
  return { base: nameKey(s), strong, marked };
}

/**
 * 同名只差后缀：同一个底名下有两个以上不同的名字，并且（有人带强痕迹，或原名本身也在）才算一组。
 * 原名也在：组里有名字的比较用写法就等于底名（没带痕迹的「X」，或只差空格、全半角的「X」「Ｘ」）。名字带单价的不算。
 */
export function similarNameGroups(names: readonly string[]): string[][] {
  const groups = new Map<string, { names: Set<string>; strong: boolean; original: boolean }>();
  for (const n of names) {
    const trimmed = n.trim();
    if (!trimmed || priceInName(trimmed)) continue;
    const { base, strong, marked } = nameBase(trimmed);
    if ([...base].length < 2) continue;
    const g = groups.get(base) ?? { names: new Set<string>(), strong: false, original: false };
    g.names.add(trimmed);
    if (strong) g.strong = true;
    if (!marked) g.original = true;
    groups.set(base, g);
  }
  return [...groups.values()].filter((g) => g.names.size >= 2 && (g.strong || g.original)).map((g) => [...g.names].sort());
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
 * 编辑过程里的整份保存（去噪三，2026-12-21 #441 感知记录）：电子菜单工作台「保存版面」把一个分类的整份页面存一次，
 * 排菜时一页页摆、一次次存，是编辑过程不是改主意。审计 summary 写「…的版面：…」的不进「来回修改」（configChangesOf 跳过）。
 */
export function isLayoutSave(detail: unknown): boolean {
  if (!detail || typeof detail !== 'object') return false;
  const summary = (detail as Record<string, unknown>).summary;
  return typeof summary === 'string' && /的版面\s*[:：]/u.test(summary);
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
