// AI 配置员（进化线 E17，docs/EVOLUTION.md 第 19 节）的纯逻辑与命令行：
//   - 业务描述（配置清单，e2e/flow-probe/brief.json 或仓库外的一份）的格式核对；
//   - 找入口时给页面上的链接、页签打分排先后（只按界面上写着的字，不记路径）；
//   - 一次跑的结果压成「签名」，两次跑逐项比（同一份描述连跑两次要一致到可比，藏掉一个入口要报出来）；
//   - 结果和飞书「柚子问题登记（进化线）」的「问题」表比对：新问题、复测「信号消失 / 仍在」、重开。
// 浏览器那一半在 e2e/flow-probe/agent.ts、agent-run.ts（判定的防退化 agent.spec.ts，合成页面）；这里不连浏览器、不要数据库，用例 tests/config-agent.test.ts（秒级）。
//
//   node scripts/config-agent.mjs --compare <上次 report.json> <这次 report.json>   # 逐项比，不一样退出码 1
//   node scripts/config-agent.mjs --push <report.json>                             # 写进飞书「问题」表（来源「AI 配置员」）
import { readFileSync } from 'node:fs';

export const SOURCE = 'AI 配置员';
/**
 * 找到入口前看了超过这么多页，就算「不好找」。2026-12-14 在演示库上的基线：多数 13–17 页（前台有同名的「餐饮」「客房」页，
 * 会先点进去），所以门槛放在 20：报的是「比现在更难找了」，不是现状（现状的页数本来就记在签名里，两次一比就看得出变化）
 */
export const HARD_VISITS = 20;
/** 每一项最多看多少页；看完还没找到就是「找不到入口」 */
export const MAX_VISITS = 40;
export const OUTCOMES = ['配好了', '找不到入口', '表单缺项', '保存不了', '保存后看不到', '前置没配好', '出错'];

const ID = /^[A-Z][0-9]{2}[a-z]?$/;

/** 核对业务描述；返回问题列表（空的就是对的） */
export function validateBrief(brief) {
  const out = [];
  if (!brief || typeof brief !== 'object') return ['业务描述不是一个对象'];
  if (!brief.role) out.push('缺 role（用哪个演示账号配，docs/EVALUATION.md 第 2 节）');
  if (!Array.isArray(brief.tasks) || !brief.tasks.length) return [...out, '缺 tasks（要配的东西，至少一项）'];
  const seen = new Set();
  for (const t of brief.tasks) {
    const at = t?.id ?? '(没编号)';
    if (!ID.test(t?.id ?? '')) out.push(`${at}：编号要像 C01、C08a`);
    if (seen.has(t.id)) out.push(`${at}：编号重复`);
    seen.add(t.id);
    if (!t.title) out.push(`${at}：缺 title（业务上要配成什么样，一句话）`);
    if (!t.source) out.push(`${at}：缺 source（出自哪份文档、哪一节或飞书哪一条）`);
    if (!Array.isArray(t.keywords) || !t.keywords.length) out.push(`${at}：缺 keywords（照业务描述，新人会找哪几个词）`);
    for (const n of t.needs ?? []) if (!seen.has(n)) out.push(`${at}：needs 里的 ${n} 不在它前面`);
    const kind = t.kind ?? 'create';
    if (kind === 'create') {
      if (!t.create) out.push(`${at}：缺 create（新建按钮上会写的字，正则）`);
      if (!Array.isArray(t.fields) || !t.fields.length) out.push(`${at}：缺 fields（要填的项）`);
      for (const f of t.fields ?? []) {
        if (!f.label && !f.choose) out.push(`${at}：有一项既没有 label 也没有 choose`);
        if (f.label && f.value === undefined && f.option === undefined) out.push(`${at}：「${f.label}」缺 value 或 option`);
      }
      if (!t.expect) out.push(`${at}：缺 expect（保存后列表里要看得到的字）`);
    } else if (kind === 'switch') {
      if (!t.switch || !t.option) out.push(`${at}：开关类要写 switch（开关名）与 option（要选哪一项）`);
    } else out.push(`${at}：kind 只能是 create 或 switch`);
    for (const k of ['create', 'save'])
      if (t[k])
        try {
          new RegExp(t[k]);
        } catch {
          out.push(`${at}：${k} 不是合法的正则`);
        }
  }
  return out;
}

/** {RUN} 换成这一次的后缀（同一个库连跑两次不撞名） */
export const fill = (s, run) => String(s).replaceAll('{RUN}', run);

/** 链接、页签上的字给这一项打分：每命中一个关键词 10 分（排前面的词多 1 分）；像后台入口的字 1 分 */
export function scoreText(text, keywords) {
  const t = text.replace(/\s+/g, '');
  let s = 0;
  keywords.forEach((k, i) => {
    if (t.includes(k.replace(/\s+/g, ''))) s += 10 + (keywords.length - i > 1 ? 1 : 0);
  });
  if (/设置|后台|配置|规则|管理|资料|名册/.test(t)) s += 1;
  return s;
}

/** 页面上不该点的：退出、登录、下载、接口、外站 */
export function skipLink(text, href) {
  if (/退出|登出|注销|下载|导出|打印/.test(text)) return true;
  if (!href) return false;
  return /^(https?:|mailto:|tel:|javascript:)/.test(href) || href.startsWith('/api/') || href.startsWith('/login') || href.startsWith('/logout');
}

/** 候选入口排先后：分高的先看，同分的离起点近的先看，再同的按发现的先后。frontier 原地排好 */
export function rank(frontier) {
  return frontier.sort((a, b) => b.score - a.score || a.path.length - b.path.length || a.order - b.order);
}

/** 链接文字太长（门户卡片带一句说明）只留开头，路径读得下去 */
export const label = (text) => {
  const t = text.replace(/\s+/g, ' ').trim();
  const head = t.split(/[：:（(]/)[0] ?? t;
  return head.length > 16 ? `${head.slice(0, 16)}…` : head;
};

/** 把一次跑特有的东西（后缀、长数字）去掉，留下能比的 */
export function normalize(s, run) {
  let t = String(s ?? '');
  if (run) t = t.replaceAll(run, '{RUN}');
  return t
    .replace(/\d{4,}/g, '#')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 一项结果的签名：编号、结论、走的路、看了几页、卡在哪、发现。不含耗时、截图（每次都不一样） */
export function signature(r, run) {
  return [r.id, r.outcome, (r.path ?? []).join(' > '), `看了 ${r.visits ?? 0} 页`, normalize(r.detail, run), ...(r.findings ?? []).map((f) => normalize(f, run))].join(' | ');
}

/** 两次跑逐项比。返回 { comparable, same, diffs:[{id, a, b}], missing:[只有一次跑了的编号], notes:[] } */
export function compare(a, b) {
  const notes = [];
  if (a.briefHash !== b.briefHash) notes.push('两次用的业务描述不一样（briefHash 不同），只能参考');
  if ((a.hidden ?? []).join() !== (b.hidden ?? []).join()) notes.push(`藏掉的入口不一样：${(a.hidden ?? []).join('、') || '无'} → ${(b.hidden ?? []).join('、') || '无'}`);
  const sa = new Map(a.results.map((r) => [r.id, signature(r, a.run)]));
  const sb = new Map(b.results.map((r) => [r.id, signature(r, b.run)]));
  const diffs = [];
  const missing = [];
  for (const id of new Set([...sa.keys(), ...sb.keys()])) {
    if (!sa.has(id) || !sb.has(id)) missing.push(id);
    else if (sa.get(id) !== sb.get(id)) diffs.push({ id, a: sa.get(id), b: sb.get(id) });
  }
  if (missing.length) notes.push(`只有一次跑了的：${missing.join('、')}（--only 不同），不比`);
  return { comparable: a.briefHash === b.briefHash, same: diffs.length === 0 && missing.length === 0, diffs, missing, notes };
}

/** 这一项要不要进分流：没配好的，或配好了但不好找的 */
export const needsTriage = (r) => r.outcome !== '配好了' || (r.findings ?? []).some((f) => f.startsWith('不好找'));

export const issueKey = (r) => `${SOURCE}#${r.id}`;

function describe(r, report) {
  const path = (r.path ?? []).length ? `路径 ${r.path.join(' > ')}` : '没找到路径';
  return [
    `对照 ${String(report.sha ?? '').slice(0, 12)}（${report.date ?? ''}）`,
    `${r.outcome}`,
    path,
    `看了 ${r.visits ?? 0} 页`,
    normalize(r.detail, report.run),
    ...(r.findings ?? []).map((f) => normalize(f, report.run)),
  ]
    .filter(Boolean)
    .join('；')
    .slice(0, 900);
}

/**
 * 和「问题」表比对（只看来源「AI 配置员」的行，按去重键「AI 配置员#编号」）：
 *   - 要分流、表里没有 → 新问题「待分流」；
 *   - 要分流、表里「已上线」→ 复测「仍在」；「复测通过」「误报」的又出现 → 重开「待分流」；
 *   - 配好了、表里还开着（不是复测通过、不做、误报）→ 复测「信号消失」、状态「复测通过」。
 * 藏过入口的一次（hidden 非空）是自测，拒绝写。
 */
export function planSync(issues, report, today) {
  if ((report.hidden ?? []).length) throw new Error(`这次藏掉了入口（${report.hidden.join('、')}），是自测，不写飞书`);
  if (report.instance !== 'dev') throw new Error(`report 不是一次性演示库跑出来的（instance=${report.instance}），不写飞书`);
  const byKey = new Map(issues.filter((r) => r.fields.来源 === SOURCE).map((r) => [r.fields.去重键, r]));
  const newIssues = [];
  const issueUpdates = [];
  const retests = [];
  for (const r of report.results) {
    const key = issueKey(r);
    const issue = byKey.get(key);
    const text = describe(r, report);
    if (needsTriage(r)) {
      if (!issue)
        newIssues.push({
          标题: `${SOURCE} ${r.id}「${r.title}」${r.outcome === '配好了' ? '不好找' : r.outcome}`,
          来源: SOURCE,
          去重键: key,
          关联条目: r.source ?? '',
          分流: '待分流',
          状态: '待分流',
          发现日期: today,
          说明: text,
        });
      else if (issue.fields.状态 === '已上线') {
        retests.push({ 问题: issue.fields.标题, 去重键: key, 复测日期: today, 结果: '仍在', 对照SHA: report.sha, 说明: text });
        issueUpdates.push({ record_id: issue.record_id, fields: { 状态: '复测仍在', 复测结果: '仍在', 复测日期: today } });
      } else if (['复测通过', '误报'].includes(issue.fields.状态)) issueUpdates.push({ record_id: issue.record_id, fields: { 状态: '待分流', 分流: '待分流', 说明: `${today} 又出现：${text}` } });
    } else if (issue && !['复测通过', '不做', '误报'].includes(issue.fields.状态)) {
      retests.push({ 问题: issue.fields.标题, 去重键: key, 复测日期: today, 结果: '信号消失', 对照SHA: report.sha, 说明: text });
      issueUpdates.push({ record_id: issue.record_id, fields: { 状态: '复测通过', 复测结果: '信号消失', 复测日期: today } });
    }
  }
  return { newIssues, issueUpdates, retests };
}

/** 给 #441 的一段（只有条数与编号，不写门店配置细节） */
export function summary(report) {
  const n = (o) => report.results.filter((r) => r.outcome === o).length;
  const parts = OUTCOMES.map((o) => [o, n(o)]).filter(([, c]) => c);
  const hard = report.results.filter((r) => r.outcome === '配好了' && needsTriage(r)).map((r) => r.id);
  return `AI 配置员 · ${String(report.sha ?? '').slice(0, 12)} · ${report.results.length} 项：${parts.map(([o, c]) => `${o} ${c}`).join('、')}${hard.length ? `；不好找 ${hard.join('、')}` : ''}${(report.hidden ?? []).length ? `（自测：藏掉 ${report.hidden.join('、')}）` : ''}`;
}

// ---------- 命令行 ----------

async function main() {
  const argv = process.argv.slice(2);
  const read = (f) => JSON.parse(readFileSync(f, 'utf8'));
  if (argv[0] === '--compare') {
    const [a, b] = [read(argv[1]), read(argv[2])];
    const c = compare(a, b);
    for (const n of c.notes) console.log(`！ ${n}`);
    if (c.same) console.log(`✓ 两次一致：${a.results.length} 项结论、路径、页数、卡点都一样`);
    else if (!c.diffs.length) console.log(`✓ 两次都跑了的 ${a.results.length - c.missing.length} 项一致`);
    for (const d of c.diffs) console.log(`✗ ${d.id}\n    上次：${d.a}\n    这次：${d.b}`);
    process.exit(c.same ? 0 : 1);
  }
  if (argv[0] === '--push') {
    const report = read(argv[1]);
    const rp = await import('./req-probe.mjs');
    const t = await rp.token();
    const tables = Object.fromEntries((await rp.listTables(rp.HUB_APP, t)).map((x) => [x.name, x.table_id]));
    for (const n of ['问题', '复测记录']) if (!tables[n]) throw new Error(`多维表格里没有「${n}」表：先跑 npm run evolve:req-probe -- --setup`);
    const today = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
    const plan = planSync(await rp.listRecords(rp.HUB_APP, tables.问题, t), report, today);
    await rp.batch(rp.HUB_APP, tables.问题, 'batch_create', plan.newIssues, t);
    await rp.batch(rp.HUB_APP, tables.问题, 'batch_update', plan.issueUpdates, t);
    await rp.batch(rp.HUB_APP, tables.复测记录, 'batch_create', plan.retests, t);
    console.log(summary(report));
    console.log(`✓ 已写飞书「柚子问题登记 · 问题」：新问题 ${plan.newIssues.length} · 更新 ${plan.issueUpdates.length} · 复测 ${plan.retests.length}`);
    return;
  }
  if (argv[0] === '--summary') {
    console.log(summary(read(argv[1])));
    return;
  }
  console.error('用法：--compare <a.json> <b.json> | --push <report.json> | --summary <report.json>');
  process.exit(2);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    console.error(`✗ ${e.message}`);
    process.exit(1);
  });
}
