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

/** 同名只差后缀：去掉末尾的数字、括号、「副本」「新」「(2)」「-B」这类再比；同一个底名下有两个以上不同的名字就算一组 */
export function nameBase(name: string): string {
  let s = name.normalize('NFKC').trim();
  for (let i = 0; i < 4; i++) {
    const next = s
      .replace(/\s*[(（[【][^)）\]】]{0,12}[)）\]】]\s*$/u, '')
      .replace(/[\s\-_·.#]*(副本|拷贝|复制|copy|新|旧|新版|旧版|备用|临时|测试)\s*$/iu, '')
      .replace(/[\s\-_·.#]*(\d{1,3}|[a-z])\s*$/iu, '')
      .trim();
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
}

/** 来回修改：同一项在窗口里改了 minTimes 次以上（默认 7 天、3 次）；按次数从多到少 */
export function flipFlops(changes: readonly ConfigChange[], now: Date, opts: { days?: number; minTimes?: number } = {}): { action: string; target: string; times: number; last: string }[] {
  const days = opts.days ?? 7;
  const min = opts.minTimes ?? 3;
  const since = now.getTime() - days * 86_400_000;
  const byKey = new Map<string, { action: string; target: string; times: number; last: Date }>();
  for (const c of changes) {
    if (c.at.getTime() < since) continue;
    const key = `${c.action}\u0000${c.target}`;
    const cur = byKey.get(key);
    if (cur) {
      cur.times += 1;
      if (c.at > cur.last) cur.last = c.at;
    } else byKey.set(key, { action: c.action, target: c.target, times: 1, last: c.at });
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
