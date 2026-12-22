#!/usr/bin/env node
// 待确认收口（进化线 E12，docs/EVOLUTION.md 第 18 节）：把 docs/PENDING_DECISIONS.md 与开着的 Issue 里等店主定的默认做法
// 汇成一张表，按影响开业的程度排（阻断 / 配置核对 / 影响 / 不影响），写进飞书多维表格「柚子问题登记（进化线）」的「待确认」表。
//
// 用法：
//   node scripts/pending-digest.mjs                        读文档与开着的 Issue，打印汇总（不写飞书）
//   node scripts/pending-digest.mjs --push                 同时写飞书（要 FEISHU_APP_ID / FEISHU_APP_SECRET）
//   node scripts/pending-digest.mjs --issues <文件.json>    不连 GitHub，用存下来的 Issue（--save-issues 存的）
//   --json <文件>  把每一项写成 JSON（放在仓库外：里面有默认做法的原文）
//
// 能每天重跑：同一项按「去重键」只登记一次；原处不再标「待确认」的同步成「已定」；店主在表里改成「已定」、原处还标着的
// 列成「待落地」（开发会话落地后在原处标「已定」）。终端只打印编号、档位、条数与出处，不打印默认做法的原文与经营数字。

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

export const PD_PATH = 'docs/PENDING_DECISIONS.md';
export const TRIAGE_PATH = 'scripts/pending-triage.json';
/** 给配置人员照做的清单：名单 config 里的每一项在里面都有一节 */
export const CONFIG_DOC = 'docs/OPENING_CONFIG.md';
const REPO = 'tiebanyinshi/yuzu-2.0';
/** 飞书「待确认」表里只列阻断、还没定的那个视图（周一给店主的「上线前必须定的决定」） */
export const BLOCK_VIEW = '阻断开业（上线前必须定）';

// ---------- 1. PENDING_DECISIONS.md → 待确认的项 ----------

/** 决定编号：CX81、RF55、TO5、R1.2-b、1.1、4.1–4.3 */
const ID = /^(?:[A-Z][A-Za-z]{0,3}[0-9][0-9A-Za-z.]*(?:-[a-z0-9]+)?|\d+(?:\.\d+)?)(?:\s*[–—~-]\s*[A-Z]{0,4}\d[\d.]*)?$/;
/** 「结果待确认」是前端的一种状态、「待确认的单据」是单据状态，都不是等店主定 */
const NOT_PENDING = /结果待确认|待确认(?=的|提示|记录|收货|报销|单)/g;
/** 一格里的「待确认」：开头、括号或顿号后、「默认……待确认」「标『待确认』」 */
const PENDING_IN_CELL = /^待确认|[（(，,、；;]\s*待确认|默认[^|，。；]{0,8}待确认|(?<!不再显示)标「待确认」|待确认[）)]|[等待]店主(?:定|确认|拍板|给)|店主还没定/;

const cellsOf = (line) =>
  line
    .replace(/^\s*\|/, '')
    .replace(/\|\s*$/, '')
    .split(/(?<!\\)\|/)
    .map((s) => s.trim());
const isSep = (cells) => cells.every((c) => /^:?-{2,}:?$/.test(c));
const clean = (s) => s.replace(/\*\*/g, '').replace(/`/g, '').replace(/\s+/g, ' ').trim();

/**
 * 拆出原处带编号的每一行，标上是不是「待确认」：
 *   - 表格里第一列是编号的一行：表头写着「默认做法（待确认）」这一类的整张表都算（行里写了「已定」的除外）；
 *     或某一格以「待确认」开头、最后一格（状态、落地）写着待确认、写成「（默认，待确认）」「等店主定」这一类；
 *   - 列表里以编号开头的一条（「- R1.2-b：……待确认」）。
 * 只是讲道理的段落不算一项（没有编号，追不到原处）。section 是最近的二、三、四级标题。
 */
export function parseDoc(text) {
  const lines = text.split('\n');
  const out = [];
  let section = '';
  let header = [];
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const h = /^(#{2,4})\s+(.*)$/.exec(raw);
    if (h) {
      section = clean(h[2]);
      header = [];
      continue;
    }
    if (/^\s*\|/.test(raw)) {
      const cells = cellsOf(raw);
      if (isSep(cells)) continue;
      const prev = lines[i - 1] ?? '';
      const next = lines[i + 1] ?? '';
      if (!/^\s*\|/.test(prev) && /^\s*\|/.test(next) && isSep(cellsOf(next))) {
        header = cells.map(clean);
        continue;
      }
      const id = clean(cells[0] ?? '').replace(/\s*[✱*]+$/, '');
      if (!ID.test(id)) continue;
      const scrubbed = cells.map((c) => c.replace(NOT_PENDING, ''));
      const last = scrubbed.at(-1) ?? '';
      const headerPending = header.slice(1).some((c) => /待确认/.test(c.replace(NOT_PENDING, ''))) && !scrubbed.slice(1).some((c) => /已定(?!标)/.test(c));
      const pending = headerPending || scrubbed.slice(1).some((c) => PENDING_IN_CELL.test(c)) || /(?<!「)待确认(?!」)/.test(last);
      const lastHead = header.at(-1) ?? '';
      const statusHead = /状态|落地|结论|定了没/.test(lastHead) || (/确认/.test(lastHead) && !/默认|做法|推荐|规则/.test(lastHead));
      const statusCol = cells.length > 2 && (statusHead || (clean(cells.at(-1)).length <= 40 && /^待确认|已定|已确认|店主/.test(clean(cells.at(-1)))));
      const body = cells.slice(1, statusCol ? -1 : undefined).map(clean);
      out.push({ id, section, line: i + 1, title: body[0] ?? '', recommend: body.slice(1).join('；') || body[0] || '', status: statusCol ? clean(cells.at(-1)) : '待确认', pending });
      continue;
    }
    const li = /^\s*[-*]\s+(?:\*\*)?([A-Z][A-Za-z]{0,3}[0-9][0-9A-Za-z.]*(?:-[a-z0-9]+)?)(?:\*\*)?\s*[：:]\s*(.*)$/.exec(raw);
    if (li) {
      const rest = clean(li[2]);
      out.push({
        id: li[1],
        section,
        line: i + 1,
        title: rest.split(/[：:；。]/)[0],
        recommend: rest,
        status: '待确认',
        pending: PENDING_IN_CELL.test(li[2].replace(NOT_PENDING, '')) || /待确认/.test(li[2].replace(NOT_PENDING, '')),
      });
    }
  }
  // 同一编号出现在几节（历史上撞过号的前缀）：去重键带上节名，不让两项互相覆盖
  const count = {};
  for (const it of out) count[it.id] = (count[it.id] ?? 0) + 1;
  const used = {};
  for (const it of out) {
    const base = count[it.id] > 1 ? `PD#${it.id}#${it.section}` : `PD#${it.id}`;
    // 同一节里同一编号又出现（两张表各一行）：按出现的先后带上第几次
    used[base] = (used[base] ?? 0) + 1;
    it.key = used[base] > 1 ? `${base}#${used[base]}` : base;
  }
  return out;
}

/** 原处标着「待确认」的项 */
export const parsePending = (text) => parseDoc(text).filter((r) => r.pending);

/** 原处每个编号的第一行（不论待确认没有）：判断「原处已定」、给 Issue 里点名的找原文 */
export function idsInDoc(text) {
  const ids = new Map();
  for (const r of parseDoc(text)) if (!ids.has(r.id)) ids.set(r.id, r);
  return ids;
}

// ---------- 2. 开着的 Issue ----------

const ISSUE_WAITING = /待店主|等店主|待确认|店主定|店主确认/;
const ID_IN_TEXT = /\b([A-Z]{1,4}\d{1,3})(?:\s*[–—~-]\s*([A-Z]{1,4})?(\d{1,3}))?\b/g;

/** 标题里的编号与范围：「TO5–TO14」「CX83–CX86」「RF52–RF54」「(LC3 / LC6)」 */
export function idsInTitle(title) {
  const out = [];
  for (const m of title.matchAll(ID_IN_TEXT)) {
    const [, a, bp, bn] = m;
    if (/^(PR|P|E|V)\d/.test(a) && !bn) continue; // PR 号、P0–P3、进化线的 E 编号、版本号不是决定
    if (!bn) {
      out.push(a);
      continue;
    }
    const pa = /^([A-Z]+)(\d+)$/.exec(a);
    if (!pa || (bp && bp !== pa[1]) || +bn < +pa[2] || +bn - +pa[2] > 30) {
      out.push(a, (bp ?? pa?.[1] ?? '') + bn);
      continue;
    }
    for (let n = +pa[2]; n <= +bn; n++) out.push(pa[1] + String(n).padStart(pa[2].length, '0'));
  }
  return [...new Set(out)];
}

/**
 * 开着、等店主定的 Issue（标题或正文写着待店主、待确认……）：
 *   - 标题里的编号在 PENDING_DECISIONS 里是待确认的 → 给那一项补上 Issue 出处；
 *   - 标题里的编号原处找不到 → 以 Issue 为出处登记一项（Issue#号#编号）；
 *   - 标题里的编号原处有、已经不标待确认 → 记进 stale（Issue 还挂着、原处已定）；
 *   - 标题写着等店主定、没有编号 → 以整个 Issue 登记一项。
 */
export function mergeIssues(items, issues, docIds) {
  const byId = new Map();
  for (const it of items) if (!byId.has(it.id)) byId.set(it.id, it);
  const extra = [];
  const stale = [];
  for (const is of [...issues].sort((a, b) => a.number - b.number)) {
    const text = `${is.title}\n${is.body ?? ''}`;
    if (!ISSUE_WAITING.test(text) || is.pull_request) continue;
    if (/^迁移号登记|验证记分卡|台账/.test(is.title.replace(/^【[^】]*】/, ''))) continue;
    const ref = { number: is.number, url: is.html_url ?? `https://github.com/${REPO}/issues/${is.number}` };
    const ids = idsInTitle(is.title);
    let linked = 0;
    for (const id of ids) {
      const it = byId.get(id);
      if (it) {
        (it.issues ??= []).push(ref);
        linked++;
      } else if (docIds.has(id)) {
        // 原处没标待确认、Issue 还说等店主定：照样列进来（以 Issue 为准），另记一笔，提醒原处补标或关 Issue
        const row = docIds.get(id);
        const it2 = { ...row, status: `原处未标待确认，Issue #${is.number} 写着等店主定`, issues: [ref] };
        byId.set(id, it2);
        extra.push(it2);
        stale.push({ id, issue: is.number });
        linked++;
      } else {
        extra.push({
          id,
          key: `Issue#${is.number}#${id}`,
          section: `Issue #${is.number}`,
          line: 0,
          title: is.title.replace(/^【[^】]*】/, '').slice(0, 120),
          recommend: '见 Issue 正文（原处还没登记这一条的默认做法）',
          status: '待确认',
          issues: [ref],
        });
        linked++;
      }
    }
    if (!linked && ISSUE_WAITING.test(is.title))
      extra.push({
        id: `#${is.number}`,
        key: `Issue#${is.number}`,
        section: `Issue #${is.number}`,
        line: 0,
        title: is.title.replace(/^【[^】]*】/, '').slice(0, 120),
        recommend: '见 Issue 正文',
        status: '待确认',
        issues: [ref],
      });
  }
  return { items: [...items, ...extra], stale };
}

// ---------- 3. 影响开业的程度 ----------

/** 后台、办公、品牌、工程类：开业当天不用它也能营业 */
const BACK =
  /ERP|采购|供应商|供应链|库存|入库|盘点|集采|OA|审批|考勤|学堂|饭堂|食堂|工作台|电子菜单|品牌|设计师|巡场|进化|skill|CI|治理|小程序|WCP|官网|门户|报销|预算|发票台账|合同|付款流|成本卡|商城|人脸|底图|平面图|榜单|改名|四个板块|账号与组织|业财法|员工办公|验证体系|工程|合并列车|字体|空间台账|台账/;
/** 收多少钱、钱怎么记：开业当天每一单都碰到 */
const MONEY =
  /收银|结账|买单|收款|储值|充值|门票|票种|浴票|畅玩|服务费|预付|押金|房费|团队|团购|挂账|退款|反结账|交班|优惠|抵扣|折扣|免单|外出|港元|会员卡|消费密码|小票|赠金|计费|跳档|价格|定价|收费|扣款|退储值|找零/;
/** 一线营业动作：发牌、派钟、点单出品、客房 */
const FLOOR = /发牌|手牌|柜|派钟|上牌|技师|钟房|点单|出品|厨房|打印|客房|入住|退房|房态|餐饮|餐厅|水吧|包房|按摩|自助餐|前台|权限|岗位/;

/**
 * 档位：
 *   - 阻断：`scripts/pending-triage.json` 的 blockers 里点名的（人读过、判定开业前必须定：规则写死、后台改不了，默认做法一旦不对，开业第一天起每一单的钱就记错或收错，事后补不回来）；
 *   - 配置核对：名单的 config 里点名、又不在 blockers 里的：后台现在就能配，归配置人员照 docs/OPENING_CONFIG.md 核对，不问店主；
 *     两边都有的（一半写死、一半能配）按阻断排，依据里另写去哪一页核对；
 *   - 影响：其余碰到收钱或一线营业动作的（照推荐先营业、错了能改）；
 *   - 不影响：后台、办公、品牌、工程类。
 * 节名优先：节名是后台类的，正文提到钱也不升档（例如采购单的金额）。
 * 碰钱又不在阻断名单里的，依据里写「碰钱，未列阻断」，方便感知会话复核要不要补进名单。
 */
export function classify(it, triage) {
  const b = triage.blockers?.[it.key] ?? triage.blockers?.[it.id];
  const c = triage.config?.[it.key] ?? triage.config?.[it.id];
  const todo = c && `配置人员核对（${CONFIG_DOC}）：${c.page}，${c.check}`;
  if (b) return { impact: '阻断', why: c ? `${b}；能配的部分归${todo}` : b };
  if (c) return { impact: '配置核对', why: todo };
  const nb = triage.notBlockers?.[it.key] ?? triage.notBlockers?.[it.id];
  const sec = it.section;
  const body = `${it.title} ${it.recommend}`;
  if (BACK.test(sec) && !MONEY.test(sec) && !FLOOR.test(sec)) return { impact: '不影响', why: '后台、办公、品牌或工程类' };
  if (MONEY.test(sec) || MONEY.test(body)) return { impact: '影响', why: nb ?? '碰钱，未列阻断：照推荐先营业，错了能改' };
  if (FLOOR.test(sec) || FLOOR.test(body)) return { impact: '影响', why: nb ?? '一线营业动作，照推荐先营业' };
  return { impact: '不影响', why: '不碰钱、不碰一线营业动作' };
}

const TIER = { 阻断: 0, 配置核对: 1, 影响: 2, 不影响: 3 };

/** 排序：档位 → 碰钱在前 → 有 Issue 挂着在前 → 原处行号（越往后越新）倒序；同一份输入结果一定相同 */
export function rank(items, triage) {
  const rows = items.map((it) => ({ ...it, ...classify(it, triage), money: MONEY.test(`${it.section} ${it.title} ${it.recommend}`) }));
  rows.sort((a, b) => TIER[a.impact] - TIER[b.impact] || b.money - a.money || !!b.issues - !!a.issues || b.line - a.line || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  rows.forEach((r, i) => (r.order = i + 1));
  return rows;
}

// ---------- 4. 和飞书「待确认」表比对 ----------

export const cite = (it, sha) => [it.line ? `${PD_PATH}:${it.line}@${sha.slice(0, 12)}` : '', ...(it.issues ?? []).map((x) => `#${x.number} ${x.url}`)].filter(Boolean).join('；');

/**
 * existing：飞书「待确认」表的行（fields 已解析成普通值）。「说明」留给店主与会话写答复，本命令从不写它
 * （每天重跑会把人写的答复盖掉）；机器写的节名、档位理由、同步结论都在「依据」。本命令只管「去重键」以 PD#、Issue# 开头的行；需求探针登记的
 * （出处「需求文档 …」）只在「影响开业」空着时按同一规则补上档位。返回 { create, update, toLand, decided }：
 *   - 新的项 → 新增（状态「待店主」）；
 *   - 已有的项 → 更新出处、推荐、档位、排序（状态不动：店主、会话在表里改）；
 *   - 表里有、原处已经不标待确认 → 状态改「已定」，依据写原处已标；
 *   - 表里店主改成「已定」、原处还标着待确认 → toLand（开发会话落地，在原处标「已定」）；
 *   - 同一去重键有几行 → 留最早那一行，其余 remove。
 */
export function planPending(existing, ranked, { sha, today, docIds }) {
  // 同一去重键有几行（两个会话同时推、或早先的版本撞过键）：留最早登记的那一行（record_id 最小），其余删掉
  const mine = new Map();
  const remove = [];
  const ours = existing.filter((r) => /^(PD|Issue)#/.test(r.fields.去重键 ?? '')).sort((a, b) => (a.record_id < b.record_id ? -1 : 1));
  for (const r of ours) {
    if (mine.has(r.fields.去重键)) remove.push(r.record_id);
    else mine.set(r.fields.去重键, r);
  }
  const seen = new Set();
  const create = [];
  const update = [];
  const toLand = [];
  const decided = [];
  for (const r of ranked) {
    if (seen.has(r.key)) throw new Error(`去重键重复：${r.key}（parseDoc 的去重键规则漏了一种写法）`);
    seen.add(r.key);
    const fields = {
      事项: `${r.id}｜${r.title}`.slice(0, 300),
      编号: r.id,
      出处: cite(r, sha),
      推荐: r.recommend.slice(0, 800),
      影响开业: r.impact,
      排序: r.order,
      依据: `${r.section.slice(0, 80)}｜${r.why}${r.status && r.status !== '待确认' ? `｜原处状态：${r.status.slice(0, 80)}` : ''}`,
      同步日期: today,
    };
    const old = mine.get(r.key);
    if (!old) {
      create.push({ ...fields, 去重键: r.key, 状态: '待店主', 登记日期: today });
      continue;
    }
    if (old.fields.状态 === '已定') toLand.push({ key: r.key, id: r.id, at: cite(r, sha) });
    const changed = Object.entries(fields).some(([k, v]) => k !== '同步日期' && String(old.fields[k] ?? '') !== String(v));
    if (changed) update.push({ record_id: old.record_id, fields });
  }
  for (const [key, old] of mine) {
    if (seen.has(key) || old.fields.状态 === '已定') continue;
    const id = old.fields.编号 ?? '';
    const why = key.startsWith('PD#') && docIds.has(id) ? '原处已不再标待确认（已定）' : key.startsWith('PD#') ? '原处已经没有这一条' : 'Issue 已关或不再等店主定';
    decided.push(key);
    update.push({ record_id: old.record_id, fields: { 状态: '已定', 依据: `${today} ${why}`, 同步日期: today } });
  }
  return { create, update, toLand, decided, remove };
}

/**
 * 需求探针登记的拍板问题（出处「需求文档 …」）：
 *   - 「影响开业」空着的按同一规则补上（人改过的不动）；
 *   - 状态还是「待店主」、原文自己写着已定 / 已忽略 / 已关闭 / 已落地的 → 「已定」；写着「不阻塞：按默认」的 → 「照推荐」。
 */
export function planProbeRows(existing, triage) {
  const out = [];
  for (const r of existing) {
    if (/^(PD|Issue)#/.test(r.fields.去重键 ?? '')) continue;
    const text = String(r.fields.事项 ?? '');
    const fields = {};
    if (!r.fields.影响开业) {
      const m = /#([^#]+)$/.exec(r.fields.出处 ?? '');
      fields.影响开业 = classify({ id: m?.[1] ?? '', key: r.fields.出处 ?? '', section: '需求文档', title: text, recommend: '' }, triage).impact;
    }
    if (r.fields.状态 === '待店主') {
      const status = /状态：([^；]*)$/.exec(text)?.[1] ?? text;
      if (/^(已定|已忽略|已关闭|已闭|已落地)|转「已定」/.test(status)) fields.状态 = '已定';
      else if (status.startsWith('不阻塞')) fields.状态 = '照推荐';
    }
    if (Object.keys(fields).length) out.push({ record_id: r.record_id, fields });
  }
  return out;
}

// ---------- 5. 命令行 ----------

function arg(name) {
  const i = process.argv.indexOf(name);
  return i < 0 ? null : (process.argv[i + 1] ?? '');
}

function fetchIssues() {
  const out = [];
  for (let page = 1; page < 20; page++) {
    const raw = execFileSync('gh', ['api', `repos/${REPO}/issues?state=open&per_page=100&page=${page}`], { encoding: 'utf8', maxBuffer: 64 << 20 });
    const got = JSON.parse(raw);
    out.push(...got.filter((x) => !x.pull_request).map(({ number, title, body, html_url }) => ({ number, title, body, html_url })));
    if (got.length < 100) break;
  }
  return out;
}

/** 读文档与 Issue、排好序；同一份输入结果一定相同 */
export function digest({ docText, issues, triage }) {
  const docIds = idsInDoc(docText);
  const { items, stale } = mergeIssues(parsePending(docText), issues, docIds);
  const ranked = rank(items, triage);
  const known = new Set(ranked.flatMap((r) => [r.key, r.id]));
  const missing = Object.keys(triage.blockers ?? {}).filter((k) => !k.startsWith('需求文档') && !known.has(k));
  return { ranked, stale, docIds, missingBlockers: missing, ...configChecks(triage, docIds) };
}

/** 名单里的编号去掉「需求文档 …#」那一截，只留 Q33 */
const shortId = (k) => k.replace(/^.*#/, '');

/**
 * 「开业前配置核对」：名单 config 里的每一项，不论原处定了没有都列（做法定了，后台没配照样收错）。
 * missingConfig 是原处已经找不到的编号（改了编号或删了），要改名单；需求文档那几条不在 PENDING_DECISIONS 里，不查
 */
export function configChecks(triage, docIds) {
  const config = Object.entries(triage.config ?? {}).map(([key, c]) => ({ id: shortId(key), page: c.page, check: c.check, alsoBlocker: key in (triage.blockers ?? {}) }));
  const missingConfig = Object.keys(triage.config ?? {}).filter((k) => !k.startsWith('需求文档') && !docIds.has(k));
  return { config, missingConfig };
}

async function main() {
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  const today = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
  const docText = readFileSync(join(root, PD_PATH), 'utf8');
  const triage = JSON.parse(readFileSync(join(root, TRIAGE_PATH), 'utf8'));
  const issuesFile = arg('--issues');
  const issues = issuesFile ? JSON.parse(readFileSync(issuesFile, 'utf8')) : fetchIssues();
  const save = arg('--save-issues');
  if (save) writeFileSync(save, JSON.stringify(issues));
  const { ranked, stale, docIds, missingBlockers, config, missingConfig } = digest({ docText, issues, triage });
  const n = { 阻断: 0, 配置核对: 0, 影响: 0, 不影响: 0 };
  for (const r of ranked) n[r.impact]++;
  console.log(`待确认收口 · 对照 ${sha.slice(0, 12)} · ${ranked.length} 项（阻断 ${n.阻断} · 配置核对 ${n.配置核对} · 影响 ${n.影响} · 不影响 ${n.不影响}）· Issue ${issues.length} 个`);
  console.log('阻断开业（规则写死、后台改不了，要店主定）：');
  for (const r of ranked.filter((x) => x.impact === '阻断')) console.log(`  ${String(r.order).padStart(3)}. ${r.id.padEnd(8)} ${cite(r, sha)}`);
  // 需求文档里的拍板问题不在 PENDING_DECISIONS，排不进上面的序号，照名单单列
  for (const k of Object.keys(triage.blockers ?? {}).filter((x) => x.startsWith('需求文档'))) console.log(`    -  ${shortId(k).padEnd(8)} 飞书需求文档「需要你拍板」`);
  console.log(`开业前配置核对（后台能配，归配置人员，不问店主；照 ${CONFIG_DOC}）：`);
  for (const c of config) console.log(`       ${c.id.padEnd(8)} ${c.page}：${c.check}${c.alsoBlocker ? '（算法那一半在上面）' : ''}`);
  if (missingConfig.length) console.log(`！配置核对名单里这几项原处找不到了，改 ${TRIAGE_PATH}：${missingConfig.join(' ')}`);
  if (stale.length) console.log(`Issue 还挂着、原处已不标待确认：${stale.map((s) => `${s.id}(#${s.issue})`).join(' ')}`);
  if (missingBlockers.length) console.log(`！阻断名单里这几项原处已经不是待确认（已定或改了编号），从 ${TRIAGE_PATH} 删掉：${missingBlockers.join(' ')}`);
  const json = arg('--json');
  if (json) {
    if (!relative(root, json).startsWith('..')) throw new Error('--json 要写在仓库外（内容有默认做法的原文）');
    writeFileSync(json, JSON.stringify(ranked, null, 1));
  }
  if (process.argv.includes('--push')) {
    const hub = await import('./req-probe.mjs');
    const t = await hub.token();
    const app = hub.HUB_APP;
    await hub.ensureFields(app, '待确认', t);
    const tables = Object.fromEntries((await hub.listTables(app, t)).map((x) => [x.name, x.table_id]));
    const existing = await hub.listRecords(app, tables.待确认, t);
    const plan = planPending(existing, ranked, { sha, today, docIds });
    const probe = planProbeRows(existing, triage);
    await hub.batch(app, tables.待确认, 'batch_create', plan.create, t);
    await hub.batch(app, tables.待确认, 'batch_update', [...plan.update, ...probe], t);
    await hub.batchDelete(app, tables.待确认, plan.remove, t);
    console.log(
      `✓ 已写飞书「柚子问题登记 · 待确认」：新增 ${plan.create.length} · 更新 ${plan.update.length} · 原处已定 ${plan.decided.length} · 删重复行 ${plan.remove.length} · 需求文档补档位 ${probe.length}`,
    );
    if (plan.toLand.length) console.log(`待落地（店主在表里定了、原处还标待确认）：${plan.toLand.map((x) => `${x.id} ${x.at}`).join('；')}`);
    const blockView = await hub.ensureView(
      app,
      tables.待确认,
      BLOCK_VIEW,
      [
        ['影响开业', 'is', '阻断'],
        ['状态', 'isNot', '已定'],
      ],
      t,
    );
    console.log(`  表格：https://vcnuaf02d9z2.feishu.cn/base/${app}?table=${tables.待确认}`);
    console.log(`  「${BLOCK_VIEW}」视图（给店主的清单）：${blockView}`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    console.error(`✗ ${e.message}`);
    process.exit(1);
  });
}
