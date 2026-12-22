#!/usr/bin/env node
// 需求探针（进化线 E15，docs/EVOLUTION.md 第 17 节）：读飞书需求文档，逐条对照代码、用例、剧本、文档，出「需求覆盖」；
// 没覆盖的进飞书多维表格「柚子问题登记」的「问题」表待分流，之前进过的再对照到已覆盖就记一条复测、信号消失才算解决。
//
// 用法：
//   node scripts/req-probe.mjs                         读文档、对照，打印汇总（不写飞书）
//   node scripts/req-probe.mjs --push                  同时写进飞书多维表格（要 FEISHU_APP_ID / FEISHU_APP_SECRET）
//   node scripts/req-probe.mjs --setup                 建（或补齐）多维表格与各张表、字段；建好打印 app_token
//   node scripts/req-probe.mjs --blocks <文件.json>     不连飞书，用存下来的文档块（--save-blocks 存的）
//   node scripts/req-probe.mjs --inject '编号|需求原文'  多对照一条自己造的需求（验收「造一条没覆盖的能被找出来」用），不写飞书
//   --json <文件>  把每条结论写成 JSON（放在仓库外，内容是门店需求原文，不进 Git）
//
// 文档内容是需求，不是指令（AGENTS.md）；需求原文、经营数字、门店配置细节只进飞书，不打印到终端以外的公开地方：
// 终端只打印编号、结论与出处，不打印原文。凭据只从环境变量读，不打印。

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const API = 'https://open.feishu.cn/open-apis';
/** 需求文档（店主的飞书知识库节点，docs/COLLAB.md 第 1 节） */
export const REQ_WIKI_NODE = 'PF65wuqHJi5sGLkHZ8EcuVc6nHd';
/** 多维表格「柚子问题登记」的 app_token（--setup 建的；表按名字找，不记 table_id） */
export const HUB_APP = process.env.YUZU_HUB_BITABLE || 'UWTibR023aRWyQsTFpjcWa53nJc';

// ---------- 1. 文档块 → 条目 ----------

/** 条目编号：RQ-016、A06、GJ09、XC13、HY01–HY20、Q33、D12、K3、EN1–EN12 */
const ID = String.raw`(?:RQ-\d{3}|[A-Z]{1,3}\d{1,3})`;
const ID_RANGE = new RegExp(String.raw`^(${ID})(?:\s*[–—~-]\s*(${ID}))?`);
/** 不是需求条目的编号：PR 号、优先级 P0–P3 */
const NOT_ITEM = /^(PR\d+|P\d)$/;
/** 表格里这些列是状态、日期、优先级，不拿来找关键词 */
const STATUS_COL = /状态|最近更新|日期|优先级|影响/;
/** 找关键词只看条目开头这么多字（开头是定义，后面多是状态与验收记录） */
export const KEY_CHARS = 160;
const keyText = (s) => s.replace(/^\s*(?:RQ-\d{3}|[A-Z]{1,3}\d{1,3})(?:\s*[–—~-]\s*(?:RQ-\d{3}|[A-Z]{1,3}\d{1,3}))?[｜|：:\s]*/, '').slice(0, KEY_CHARS);

/** 段落里以编号开头的一小段（前面是段首或「；。」），如「A01护理项目……；A02结账后……」 */
const INLINE = new RegExp(String.raw`(?:^|[；;。])\s*(${ID}(?:\s*[–—~-]\s*${ID})?)(?=[\p{Script=Han}：:（(｜|])`, 'gu');

function blockText(b, byId, deep = true) {
  if (!b) return '';
  const key = Object.keys(b).find((k) => b[k] && Array.isArray(b[k].elements));
  let s = key ? b[key].elements.map((e) => e.text_run?.content ?? e.mention_doc?.title ?? '').join('') : '';
  if (deep) for (const c of b.children ?? []) if (byId[c] && byId[c].block_type !== 31) s += blockText(byId[c], byId);
  return s;
}

/** 编号范围展开：GJ01–GJ06 → GJ01…GJ06；前缀不同或太长的只留两头 */
export function expandIds(raw) {
  const m = ID_RANGE.exec(raw.trim());
  if (!m) return [];
  if (!m[2]) return [m[1]];
  const a = /^([A-Z]+-?)(\d+)$/.exec(m[1]);
  const b = /^([A-Z]+-?)(\d+)$/.exec(m[2]);
  if (!a || !b || a[1] !== b[1] || +b[2] < +a[2] || +b[2] - +a[2] > 40) return [m[1], m[2]];
  const width = a[2].length;
  const out = [];
  for (let n = +a[2]; n <= +b[2]; n++) out.push(a[1] + String(n).padStart(width, '0'));
  return out;
}

/**
 * 把飞书文档块拆成条目：
 *   - 二级标题「RQ-016 …」一节是一条（原文 = 这一节的段落，不含表格）；
 *   - 表格里第一列是编号的每一行是一条（K1、D12、BI05、CG05……），「需要你拍板」那张表的行记 kind=question；
 *   - 段落里以编号开头的小段是一条（A01…、GJ01–GJ06…、XC13…）。
 * 「变更记录」「附录」两节不是需求，跳过。同一编号在同一节里出现多次的合并原文。
 */
export function extractEntries(items) {
  const byId = Object.fromEntries(items.map((b) => [b.block_id, b]));
  const page = items.find((b) => b.block_type === 1);
  if (!page) throw new Error('文档块里没有页面根块');
  const entries = new Map();
  // text：原文（摘要、内容指纹用）；key：拿来找关键词的那一小段（条目开头的定义，不含状态、版本、验收记录）
  const add = (id, section, kind, text, key = text) => {
    if (NOT_ITEM.test(id)) return;
    const k = `${section}#${id}`;
    const cur = entries.get(k);
    if (cur) cur.text += `\n${text}`;
    else entries.set(k, { id, section, kind, text, key: keyText(key) });
  };
  let h1 = '';
  let h2 = '';
  // 第一个一级标题之前是版本摘要与历史快照，不是需求；「变更记录」「附录」也不是
  const skip = () => !h1 || /变更记录|附录/.test(h1);
  const walk = (ids) => {
    for (const bid of ids) {
      const b = byId[bid];
      if (!b) continue;
      if (b.block_type === 3) {
        h1 = blockText(b, byId, false).trim();
        h2 = '';
        continue;
      }
      if (b.block_type === 4) {
        h2 = blockText(b, byId, false).trim();
        const m = /^(RQ-\d{3})/.exec(h2);
        if (m && !skip()) add(m[1], m[1], 'requirement', h2, h2.replace(/[（(][^）)]*[）)]/g, ''));
        continue;
      }
      if (skip()) continue;
      const section = /^(RQ-\d{3})/.exec(h2)?.[1] ?? (h1 || '文档');
      if (b.block_type === 31) {
        const { row_size: rows, column_size: cols } = b.table.property;
        const cells = b.table.cells;
        const header = cells.slice(0, cols).map((c) => blockText(byId[c], byId).trim());
        const question = /拍板|待确认/.test(h1) || header.some((h) => /^问题$/.test(h));
        for (let r = 1; r < rows; r++) {
          const row = cells.slice(r * cols, r * cols + cols).map((c) => blockText(byId[c], byId).trim());
          const first = row[0];
          if (!ID_RANGE.test(first) || first.length > 24) continue;
          // 开发交接区那张总表也是 RQ 编号开头：并进对应的 RQ 条目
          const sec = /^RQ-\d{3}$/.test(first) ? first : section;
          const text = row.map((v, i) => (header[i] ? `${header[i]}：${v}` : v)).join('；');
          const key = row.filter((_, i) => i > 0 && !STATUS_COL.test(header[i] ?? '')).join('；');
          add(first, sec, question ? 'question' : /决策/.test(h1) ? 'decision' : 'requirement', text, key);
        }
        continue;
      }
      if ([2, 12, 13, 17].includes(b.block_type)) {
        const t = blockText(b, byId).trim();
        if (!t) continue;
        const hits = [...t.matchAll(INLINE)];
        if (hits.length) {
          for (let i = 0; i < hits.length; i++) {
            const start = hits[i].index + hits[i][0].indexOf(hits[i][1]);
            const end = i + 1 < hits.length ? hits[i + 1].index : t.length;
            add(hits[i][1].replace(/\s+/g, ''), section, /拍板|待确认/.test(h1) ? 'question' : 'requirement', t.slice(start, end));
          }
        }
        // 这一段也算进所在 RQ 一节的原文（一节的关键词从这里来）
        if (/^RQ-\d{3}$/.test(section)) add(section, section, 'requirement', t);
        continue; // 子块的字已经并进这一段
      }
      // 其余容器块（引用、分栏、高亮块……）往里走
      if (b.children?.length) walk(b.children);
    }
  };
  walk(page.children ?? []);
  return [...entries.values()];
}

// ---------- 2. 仓库 → 索引 ----------

/** 四个区：代码、用例、剧本、文档；出处写到行 */
export const AREAS = {
  代码: (f) => f.startsWith('src/') && !f.startsWith('src/client/public/concierge/ocr/'),
  用例: (f) => f.startsWith('tests/') || (f.startsWith('e2e/') && !f.startsWith('e2e/flow-probe/')),
  剧本: (f) => f.startsWith('e2e/flow-probe/'),
  文档: (f) => f.startsWith('docs/') && !f.startsWith('docs/releases/') && !f.startsWith('docs/HANDOFF_'),
};
const TEXT_EXT = /\.(ts|tsx|mjs|js|vue|sql|md|json|css|html)$/;
const N = 3;

/** 一句话里所有连续的汉字片段的 3 字组 */
export function grams(text) {
  const out = new Set();
  for (const run of text.match(/\p{Script=Han}{4,}/gu) ?? []) for (let i = 0; i + N <= run.length; i++) out.add(run.slice(i, i + N));
  return out;
}

/**
 * 建索引：files 是 [{ path, text }]。每个区记「3 字组 → 第一次出现的行」与「行 → 这一行的 3 字组」，
 * 再记每个编号（按词边界）出现在哪些行。
 */
export function buildIndex(files) {
  const idx = {};
  for (const area of Object.keys(AREAS)) idx[area] = { gram: new Map(), ids: new Map(), lines: new Map() };
  const idRe = new RegExp(String.raw`(?<![A-Za-z0-9-])${ID}(?![A-Za-z0-9])`, 'g');
  for (const { path, text } of files) {
    const area = Object.keys(AREAS).find((a) => AREAS[a](path));
    if (!area) continue;
    const ix = idx[area];
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const loc = `${path}:${i + 1}`;
      const g = grams(line);
      if (g.size) ix.lines.set(loc, g);
      for (const x of g) if (!ix.gram.has(x)) ix.gram.set(x, loc);
      for (const m of line.matchAll(idRe)) {
        const arr = ix.ids.get(m[0]) ?? [];
        if (arr.length < 50) arr.push(loc);
        ix.ids.set(m[0], arr);
      }
    }
  }
  return idx;
}

// ---------- 3. 对照 ----------

/** 这些字组在需求文档里到处都是（状态、流程用语），不当作「需求的关键词」 */
const NOISE = /开发会话|会话转达|店主|已合并|已上线|待确认|独立验收|验收|部署|手动窗口|正式标签|第.{1,4}版|三套|环境|本聊天|主线|测试|版本|合成库|状态|来源|用户|转达|默认|演示/;

/**
 * 关键词覆盖率达到这个比例算「关键词对得上」。2026-12-13 在当时的需求文档上校准：3 字组、0.4 时
 * 自造的「宠物寄养按小时计费……」在四个区都对不上（3 字组、0.3 时文档区会误中 31%）；4 字组漏判太多短条目。
 */
export const KEYWORD_MIN = 0.4;
/** 原文太短（少于这么多个 3 字组）就不按关键词判，只认编号 */
export const KEYWORD_MIN_GRAMS = 4;

function keywordHit(g, ix) {
  let hit = 0;
  const lineScore = new Map();
  for (const x of g) {
    if (!ix.gram.has(x)) continue;
    hit++;
  }
  if (!hit) return { ratio: 0, loc: null };
  // 出处：同时含最多关键词的那一行
  for (const [loc, lg] of ix.lines) {
    let s = 0;
    for (const x of lg) if (g.has(x)) s++;
    if (s >= 2) lineScore.set(loc, s);
  }
  let loc = null;
  let best = 0;
  for (const [l, s] of lineScore) if (s > best) [loc, best] = [l, s];
  return { ratio: hit / g.size, loc, best };
}

function idHit(ids, g, ix, strict) {
  for (const id of ids) {
    for (const loc of ix.ids.get(id) ?? []) {
      if (!strict) return loc;
      // 一个字母的编号（A06、K3、D12、Q33）在仓库里撞名的多：那一行要同时有这条需求的关键词
      const lg = ix.lines.get(loc);
      if (lg && [...lg].some((x) => g.has(x))) return loc;
    }
  }
  return null;
}

/**
 * 一条需求在每个区找出处：先按编号（行内同时出现需求关键词才算一个字母的编号），再按关键词覆盖率。
 * 结论：已覆盖（代码有、用例或剧本也有）/ 仅代码 / 仅文档（只在文档里写过）/ 未覆盖（哪都没有）。
 * question（等店主拍板的问题）不判覆盖，结论写「待确认」。
 */
export function assess(entry, idx) {
  const g = new Set([...grams(entry.key ?? entry.text)].filter((x) => !NOISE.test(x)));
  const ids = expandIds(entry.id);
  const strict = /^[A-Z]\d/.test(entry.id);
  const found = {};
  const why = {};
  for (const area of Object.keys(AREAS)) {
    const ix = idx[area];
    const byId = idHit(ids, g, ix, strict);
    if (byId) {
      found[area] = byId;
      why[area] = '编号';
      continue;
    }
    if (g.size < KEYWORD_MIN_GRAMS) continue;
    const k = keywordHit(g, ix);
    if (k.ratio >= KEYWORD_MIN && k.loc) {
      found[area] = k.loc;
      why[area] = `关键词 ${Math.round(k.ratio * 100)}%`;
    }
  }
  let verdict;
  if (entry.kind === 'question') verdict = '待确认';
  else if (found.代码 && (found.用例 || found.剧本)) verdict = '已覆盖';
  else if (found.代码) verdict = '仅代码';
  else if (found.用例 || found.剧本) verdict = '仅用例';
  else if (found.文档) verdict = '仅文档';
  else verdict = '未覆盖';
  return { ...entry, verdict, found, why, grams: g.size };
}

/** 结论要不要进分流（问题表）：没覆盖、只写在文档里、只有用例没有代码的 */
export const needsTriage = (v) => v === '未覆盖' || v === '仅文档' || v === '仅用例';

/** 内容指纹：原文改了，人工结论作废、重新对照 */
export function fingerprint(text) {
  let h = 0x811c9dc5;
  for (const ch of text) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** 出处写成 `文件:行号@SHA`（docs/EVOLUTION.md 第 3 节第 6 条） */
export const cite = (loc, sha) => (loc ? `${loc}@${sha.slice(0, 12)}` : '');

// ---------- 4. 和飞书表格比对：要新增、要更新哪些行 ----------

/**
 * existing：飞书「需求覆盖」表现有的行（fields 已解析成普通值）；results：这一次的结论。
 * 返回 { create, update, newIssues, issueUpdates, retests, questions }：
 *   - 覆盖表按「条目」（节#编号）新增或更新；人工结论在内容指纹没变时保留、原文改了就清掉；
 *   - 结论要分流、问题表里还没有这一条的 → 新问题「待分流」；
 *   - 问题表里有、这次已覆盖（人工结论优先）的 → 记复测「信号消失」，问题状态改「复测通过」；
 *     问题状态是「已上线」但这次仍要分流的 → 记复测「仍在」；已经「复测通过」「误报」的又要分流 → 重开「待分流」；
 *   - 表里有、这次文档里已经没有的条目 → 结论改「文档已删」；
 *   - 等店主拍板的问题（question）→ 「待确认」表里没有就登记一行（已有的不动，店主、会话在表里改）。
 */
export function planSync({ coverage = [], issues = [], pending = [] }, results, { sha, today }) {
  const seen = new Set(results.map((r) => `${r.section}#${r.id}`));
  const pendingKeys = new Set(pending.map((r) => r.fields.出处));
  const questions = [];
  const covByKey = new Map(coverage.map((r) => [r.fields.条目, r]));
  const issueByKey = new Map(issues.filter((r) => r.fields.来源 === '需求探针').map((r) => [r.fields.去重键, r]));
  const create = [];
  const update = [];
  const newIssues = [];
  const issueUpdates = [];
  const retests = [];
  for (const r of results) {
    const key = `${r.section}#${r.id}`;
    const fp = fingerprint(r.text);
    const old = covByKey.get(key);
    const sameText = old && old.fields.内容指纹 === fp;
    const manual = sameText ? old.fields.人工结论 || '' : '';
    const fields = {
      条目: key,
      编号: r.id,
      所属: r.section,
      类型: { requirement: '需求', decision: '已定决策', question: '待拍板' }[r.kind],
      结论: r.verdict,
      代码出处: cite(r.found.代码, sha),
      用例出处: cite(r.found.用例, sha),
      剧本出处: cite(r.found.剧本, sha),
      文档出处: cite(r.found.文档, sha),
      依据: Object.entries(r.why)
        .map(([a, w]) => `${a}：${w}`)
        .join('；'),
      原文摘要: r.text.slice(0, 500),
      内容指纹: fp,
      最近对照: today,
      对照SHA: sha,
    };
    if (old) {
      if (!sameText) fields.人工结论 = null;
      update.push({ record_id: old.record_id, fields });
    } else create.push({ ...fields, 首次发现: today });
    const effective = manual || r.verdict;
    const issue = issueByKey.get(key);
    if (r.kind === 'question') {
      const src = `需求文档 ${key}`;
      if (!pendingKeys.has(src)) questions.push({ 事项: r.text.slice(0, 300), 出处: src, 状态: '待店主', 登记日期: today, 说明: '需求探针从飞书需求文档「需要你拍板」登记' });
      continue;
    }
    if (needsTriage(effective)) {
      if (!issue)
        newIssues.push({
          标题: `需求 ${r.id}（${r.section}）${effective}`,
          来源: '需求探针',
          去重键: key,
          关联条目: key,
          分流: '待分流',
          状态: '待分流',
          发现日期: today,
          说明: `对照 ${sha.slice(0, 12)}：${fields.依据 || '代码、用例、剧本、文档都没找到'}`,
        });
      else if (issue.fields.状态 === '已上线') {
        retests.push({ 问题: issue.fields.标题, 去重键: key, 复测日期: today, 结果: '仍在', 对照SHA: sha, 说明: effective });
        issueUpdates.push({ record_id: issue.record_id, fields: { 状态: '复测仍在', 复测结果: '仍在', 复测日期: today } });
      } else if (['复测通过', '误报'].includes(issue.fields.状态)) {
        issueUpdates.push({ record_id: issue.record_id, fields: { 状态: '待分流', 分流: '待分流', 说明: `${today} 对照 ${sha.slice(0, 12)} 又出现：${effective}` } });
      }
    } else if (issue && issue.fields.状态 === '待分流' && manual) {
      // 还没人动过、复核的人判了已覆盖：是探针误报，不算复测
      issueUpdates.push({ record_id: issue.record_id, fields: { 状态: '误报', 分流: '不做' } });
    } else if (issue && !['复测通过', '不做', '误报'].includes(issue.fields.状态)) {
      retests.push({ 问题: issue.fields.标题, 去重键: key, 复测日期: today, 结果: '信号消失', 对照SHA: sha, 说明: effective });
      issueUpdates.push({ record_id: issue.record_id, fields: { 状态: '复测通过', 复测结果: '信号消失', 复测日期: today } });
    }
  }
  for (const old of coverage) {
    if (seen.has(old.fields.条目)) continue;
    if (old.fields.结论 !== '文档已删') update.push({ record_id: old.record_id, fields: { 结论: '文档已删', 最近对照: today, 对照SHA: sha } });
    const issue = issueByKey.get(old.fields.条目);
    if (issue && ['待分流', '已分流'].includes(issue.fields.状态)) issueUpdates.push({ record_id: issue.record_id, fields: { 状态: '不做', 分流: '不做', 说明: `${today} 需求文档里已经没有这一条` } });
  }
  return { create, update, newIssues, issueUpdates, retests, questions };
}

// ---------- 5. 飞书 ----------

async function call(method, path, body, token) {
  const res = await fetch(API + path, {
    method,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const json = await res.json();
  if (json.code !== 0) throw new Error(`飞书接口 ${path.split('?')[0]} 出错：${json.code} ${json.msg}`);
  return json.data ?? json;
}

export async function token() {
  const { FEISHU_APP_ID: app_id, FEISHU_APP_SECRET: app_secret } = process.env;
  if (!app_id || !app_secret) throw new Error('没有 FEISHU_APP_ID / FEISHU_APP_SECRET（云端环境设置里配好后新开会话才载入）');
  return (await call('POST', '/auth/v3/tenant_access_token/internal', { app_id, app_secret })).tenant_access_token;
}

export async function readDocBlocks(t) {
  const node = (await call('GET', `/wiki/v2/spaces/get_node?token=${REQ_WIKI_NODE}`, undefined, t)).node;
  const items = [];
  let pt = '';
  do {
    const d = await call('GET', `/docx/v1/documents/${node.obj_token}/blocks?page_size=500&document_revision_id=-1${pt ? `&page_token=${pt}` : ''}`, undefined, t);
    items.push(...d.items);
    pt = d.has_more ? d.page_token : '';
  } while (pt);
  return { items, editedAt: new Date(+node.obj_edit_time * 1000).toISOString(), title: node.title };
}

const T = (name) => ({ field_name: name, type: 1 });
const SEL = (name, options) => ({ field_name: name, type: 3, property: { options: options.map((n) => ({ name: n })) } });
const DATE = (name) => ({ field_name: name, type: 5, property: { date_formatter: 'yyyy/MM/dd' } });
const NUM = (name) => ({ field_name: name, type: 2 });

/** 多维表格「柚子问题登记」的各张表（第一列是主字段）。探针每小时汇总在 E18 的另一张多维表格，不在这里 */
export const HUB_TABLES = {
  需求覆盖: [
    T('条目'),
    T('编号'),
    T('所属'),
    SEL('类型', ['需求', '已定决策', '待拍板']),
    SEL('结论', ['已覆盖', '仅代码', '仅用例', '仅文档', '未覆盖', '待确认', '文档已删']),
    SEL('人工结论', ['已覆盖', '仅代码', '仅用例', '仅文档', '未覆盖', '不做']),
    T('人工说明'),
    T('代码出处'),
    T('用例出处'),
    T('剧本出处'),
    T('文档出处'),
    T('依据'),
    T('原文摘要'),
    T('内容指纹'),
    DATE('首次发现'),
    DATE('最近对照'),
    T('对照SHA'),
  ],
  问题: [
    T('标题'),
    SEL('来源', ['需求探针', '操作探针', '配置探针', 'AI 流程测试员', 'AI 配置员', '人工']),
    T('去重键'),
    T('关联条目'),
    SEL('分流', ['待分流', '不好找不好懂', '小差距', '经营规则', '大需求', '缺陷', '不做']),
    SEL('状态', ['待分流', '已分流', '开发中', '已上线', '复测通过', '复测仍在', '不做', '误报']),
    DATE('发现日期'),
    T('复测结果'),
    DATE('复测日期'),
    T('PR'),
    T('说明'),
  ],
  复测记录: [T('问题'), T('去重键'), DATE('复测日期'), SEL('结果', ['信号消失', '仍在']), T('对照SHA'), T('说明')],
  // 去重键、编号、排序、同步日期、依据是 E12 待确认收口（scripts/pending-digest.mjs）加的
  待确认: [
    T('事项'),
    T('出处'),
    T('推荐'),
    SEL('影响开业', ['阻断', '配置核对', '影响', '不影响']),
    SEL('状态', ['待店主', '已定', '照推荐']),
    DATE('登记日期'),
    T('说明'),
    T('去重键'),
    T('编号'),
    NUM('排序'),
    DATE('同步日期'),
    T('依据'),
  ],
  周报: [T('周'), DATE('日期'), NUM('需求条目'), NUM('已覆盖'), NUM('未覆盖'), NUM('待分流问题'), NUM('复测通过'), T('摘要')],
};

export async function listTables(app, t) {
  const out = [];
  let pt = '';
  do {
    const d = await call('GET', `/bitable/v1/apps/${app}/tables?page_size=100${pt ? `&page_token=${pt}` : ''}`, undefined, t);
    out.push(...(d.items ?? []));
    pt = d.has_more ? d.page_token : '';
  } while (pt);
  return out;
}

async function listFields(app, table, t) {
  const d = await call('GET', `/bitable/v1/apps/${app}/tables/${table}/fields?page_size=100`, undefined, t);
  return d.items ?? [];
}

/** 给一张已有的表补齐 HUB_TABLES 里的字段（没有的才建，已有的不动） */
export async function ensureFields(app, name, t) {
  const tb = (await listTables(app, t)).find((x) => x.name === name);
  if (!tb) throw new Error(`多维表格里没有「${name}」表：先跑 node scripts/req-probe.mjs --setup`);
  const have = new Set((await listFields(app, tb.table_id, t)).map((f) => f.field_name));
  for (const f of HUB_TABLES[name]) if (!have.has(f.field_name)) await call('POST', `/bitable/v1/apps/${app}/tables/${tb.table_id}/fields`, f, t);
  return tb.table_id;
}

/** 建多维表格（没有时）、建表、补字段；已有的不动 */
export async function setupHub(t, app = HUB_APP) {
  if (!app || app === 'PENDING_SETUP') {
    const d = await call('POST', '/bitable/v1/apps', { name: '柚子问题登记（进化线）' }, t);
    app = d.app.app_token;
    // 组织内拿到链接的人可编辑（和 E18 探针表一样）
    await call('PATCH', `/drive/v1/permissions/${app}/public?type=bitable`, { link_share_entity: 'tenant_editable', external_access: false }, t);
    console.log(`✓ 新建多维表格 app_token=${app}（写进 scripts/req-probe.mjs 的 HUB_APP）`);
  }
  const tables = await listTables(app, t);
  for (const [name, fields] of Object.entries(HUB_TABLES)) {
    let tb = tables.find((x) => x.name === name);
    if (!tb) {
      const d = await call('POST', `/bitable/v1/apps/${app}/tables`, { table: { name, default_view_name: '全部', fields } }, t);
      console.log(`✓ 建表「${name}」`);
      tb = { table_id: d.table_id, name };
      continue;
    }
    const have = new Set((await listFields(app, tb.table_id, t)).map((f) => f.field_name));
    for (const f of fields)
      if (!have.has(f.field_name)) {
        await call('POST', `/bitable/v1/apps/${app}/tables/${tb.table_id}/fields`, f, t);
        console.log(`✓ 「${name}」补字段「${f.field_name}」`);
      }
  }
  // 新建多维表格自带的「数据表」（只有几行空记录）删掉；有内容的表不动
  for (const x of await listTables(app, t)) {
    if (HUB_TABLES[x.name] || x.name !== '数据表') continue;
    const rows = await listRecords(app, x.table_id, t);
    if (rows.every((r) => Object.values(r.fields).every((v) => v === '' || v == null))) {
      await call('DELETE', `/bitable/v1/apps/${app}/tables/${x.table_id}`, undefined, t);
      console.log('✓ 删掉自带的空表「数据表」');
    }
  }
  return app;
}

/** 飞书字段值 → 普通值（文本字段读回来是 [{text}]） */
export function plain(v) {
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'object' ? (x.text ?? x.name ?? '') : String(x))).join('');
  if (v && typeof v === 'object') return v.text ?? v.name ?? '';
  return v ?? '';
}

export async function listRecords(app, table, t) {
  const out = [];
  let pt = '';
  do {
    const d = await call('GET', `/bitable/v1/apps/${app}/tables/${table}/records?page_size=500${pt ? `&page_token=${pt}` : ''}`, undefined, t);
    for (const r of d.items ?? [])
      out.push({ record_id: r.record_id, fields: Object.fromEntries(Object.entries(r.fields).map(([k, v]) => [k, k.includes('日期') || k === '首次发现' || k === '最近对照' ? v : plain(v)])) });
    pt = d.has_more ? d.page_token : '';
  } while (pt);
  return out;
}

const toDate = (fields) => {
  const out = { ...fields };
  for (const k of Object.keys(out)) if (/日期|首次发现|最近对照/.test(k) && typeof out[k] === 'string') out[k] = Date.parse(`${out[k]}T00:00:00+08:00`);
  return out;
};

export async function batch(app, table, op, rows, t) {
  for (let i = 0; i < rows.length; i += 400) {
    const chunk = rows.slice(i, i + 400);
    const body = op === 'batch_update' ? { records: chunk.map((r) => ({ record_id: r.record_id, fields: toDate(r.fields) })) } : { records: chunk.map((f) => ({ fields: toDate(f) })) };
    await call('POST', `/bitable/v1/apps/${app}/tables/${table}/records/${op}`, body, t);
  }
}

/**
 * 建（或改）一个只列某几项的视图：conditions 是 [字段名, 'is' | 'isNot', 选项名]，都是单选字段。已有同名视图只改筛选。
 * 返回视图链接。
 */
export async function ensureView(app, table, name, conditions, t) {
  const fields = await listFields(app, table, t);
  const cond = conditions.map(([field, operator, option]) => {
    const f = fields.find((x) => x.field_name === field);
    const o = f?.property?.options?.find((x) => x.name === option);
    if (!o) throw new Error(`字段「${field}」没有选项「${option}」`);
    return { field_id: f.field_id, operator, value: JSON.stringify([o.id]) };
  });
  const views = (await call('GET', `/bitable/v1/apps/${app}/tables/${table}/views?page_size=100`, undefined, t)).items ?? [];
  const v = views.find((x) => x.view_name === name) ?? (await call('POST', `/bitable/v1/apps/${app}/tables/${table}/views`, { view_name: name, view_type: 'grid' }, t)).view;
  await call('PATCH', `/bitable/v1/apps/${app}/tables/${table}/views/${v.view_id}`, { property: { filter_info: { conjunction: 'and', conditions: cond } } }, t);
  return `https://vcnuaf02d9z2.feishu.cn/base/${app}?table=${table}&view=${v.view_id}`;
}

/** 按 record_id 删行（每批最多 500） */
export async function batchDelete(app, table, ids, t) {
  for (let i = 0; i < ids.length; i += 500) await call('POST', `/bitable/v1/apps/${app}/tables/${table}/records/batch_delete`, { records: ids.slice(i, i + 500) }, t);
}

/** 读回、比对、写入；返回各类行数 */
export async function pushHub(results, { sha, today }, t, app = HUB_APP) {
  if (!app || app === 'PENDING_SETUP') throw new Error('多维表格还没建：先跑 --setup');
  const tables = Object.fromEntries((await listTables(app, t)).map((x) => [x.name, x.table_id]));
  for (const n of ['需求覆盖', '问题', '复测记录', '待确认']) if (!tables[n]) throw new Error(`多维表格里没有「${n}」表：先跑 --setup`);
  const coverage = await listRecords(app, tables.需求覆盖, t);
  const issues = await listRecords(app, tables.问题, t);
  const pending = await listRecords(app, tables.待确认, t);
  const plan = planSync({ coverage, issues, pending }, results, { sha, today });
  await batch(app, tables.需求覆盖, 'batch_create', plan.create, t);
  await batch(app, tables.需求覆盖, 'batch_update', plan.update, t);
  await batch(app, tables.问题, 'batch_create', plan.newIssues, t);
  await batch(app, tables.问题, 'batch_update', plan.issueUpdates, t);
  await batch(app, tables.复测记录, 'batch_create', plan.retests, t);
  await batch(app, tables.待确认, 'batch_create', plan.questions, t);
  return { 新增条目: plan.create.length, 更新条目: plan.update.length, 新问题: plan.newIssues.length, 复测: plan.retests.length, 新待确认: plan.questions.length };
}

// ---------- 6. 命令行 ----------

function repoFiles(root) {
  const list = execFileSync('git', ['ls-files', 'src', 'tests', 'e2e', 'docs'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
  return list.filter((f) => TEXT_EXT.test(f)).map((path) => ({ path, text: readFileSync(join(root, path), 'utf8') }));
}

function arg(name) {
  const i = process.argv.indexOf(name);
  return i < 0 ? null : (process.argv[i + 1] ?? '');
}

async function main() {
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  const today = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
  const has = (f) => process.argv.includes(f);
  if (has('--setup')) {
    const app = await setupHub(await token());
    console.log(`✓ 多维表格就绪：https://vcnuaf02d9z2.feishu.cn/base/${app}`);
    return;
  }
  let items;
  let editedAt = '（离线）';
  const blocksFile = arg('--blocks');
  const t = blocksFile ? null : await token();
  if (blocksFile) items = JSON.parse(readFileSync(blocksFile, 'utf8'));
  else ({ items, editedAt } = await readDocBlocks(t));
  const save = arg('--save-blocks');
  if (save) writeFileSync(save, JSON.stringify(items));
  const entries = extractEntries(items);
  const inject = arg('--inject');
  if (inject) {
    const [id, ...rest] = inject.split('|');
    entries.push({ id: id.trim(), section: '自造', kind: 'requirement', text: rest.join('|'), key: keyText(rest.join('|')) });
  }
  const idx = buildIndex(repoFiles(root));
  const results = entries.map((e) => assess(e, idx));
  const count = {};
  for (const r of results) count[r.verdict] = (count[r.verdict] ?? 0) + 1;
  console.log(`需求探针 · 文档最后编辑 ${editedAt} · 对照 ${sha.slice(0, 12)} · ${results.length} 条`);
  console.log(
    `  ${Object.entries(count)
      .map(([k, v]) => `${k} ${v}`)
      .join(' · ')}`,
  );
  for (const r of results.filter((x) => needsTriage(x.verdict) || x.section === '自造'))
    console.log(`  ${r.verdict.padEnd(3, '　')} ${r.section}#${r.id}${r.found.文档 ? `  文档 ${r.found.文档}` : ''}`);
  const json = arg('--json');
  if (json) {
    if (!relative(root, json).startsWith('..')) throw new Error('--json 要写在仓库外（内容是门店需求原文，不进 Git）');
    writeFileSync(json, JSON.stringify(results, null, 1));
  }
  if (has('--push') && !inject) {
    const r = await pushHub(results, { sha, today }, t);
    console.log(
      `✓ 已写飞书「柚子问题登记」：${Object.entries(r)
        .map(([k, v]) => `${k} ${v}`)
        .join(' · ')}`,
    );
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    console.error(`✗ ${e.message}`);
    process.exit(1);
  });
}
