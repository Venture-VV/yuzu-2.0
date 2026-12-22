// 待确认收口（scripts/pending-digest.mjs，进化线 E12，docs/EVOLUTION.md 第 18 节）：
// 从 PENDING_DECISIONS 的表格与列表拆出待确认的项、Issue 里点名的编号、按影响开业排档、和飞书「待确认」表比对（不重复登记、已定同步）。
// 用的是自己造的文档与 Issue，不连飞书、不连 GitHub、不要数据库。
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { test } from './steps';
// @ts-expect-error 脚本是 .mjs，没有类型声明
import * as d from '../scripts/pending-digest.mjs';

const DOC = [
  '# 待确认经营事项',
  '',
  '## 收银（店主 2026-12-05）',
  '',
  '| 编号  | 事项         | 默认（待确认）           |',
  '| ----- | ------------ | ------------------------ |',
  '| RD00e | 服务费怎么算 | 按单乘比例，四舍五入到分 |',
  '| RD03 ✱ | 柜子按档级  | 默认关                   |',
  '| RD04  | 抹零         | 已定：店主 12-07 选不抹  |',
  '',
  '## 收银台改版',
  '',
  '| 编号 | 事项         | 做法                                   |',
  '| ---- | ------------ | -------------------------------------- |',
  '| QY1  | 减免授权口径 | 推荐按金额分档。等店主给金额，代码不动 |',
  '| QY3  | 打印抬头     | 照现在                                 |',
  '| CX10 | 打开同组     | 带出全组                               |',
  '| CX11 | 结果待确认   | 照前台的规矩查回、重提                 |',
  '',
  '### 采购（ERP）',
  '',
  '| 编号 | 事项     | 默认                   | 状态   |',
  '| ---- | -------- | ---------------------- | ------ |',
  '| ES20 | 导入证照 | 先待审核               | 待确认 |',
  '| ES21 | 报销单   | 待确认的报销不算进支出 | 已定   |',
  '',
  '## 签认',
  '',
  '| #         | 事项   | 结论                        | 落地                             |',
  '| --------- | ------ | --------------------------- | -------------------------------- |',
  '| 11.1–11.4 | 切换   | 签认后页面不再显示「待确认」 | 运营；把「待确认」标记设为隐藏 |',
  '',
  '- R1.2-b：自己不能授权优惠（待确认）',
  '- R1.2-c：已做，照现状',
].join('\n');

const ISSUES = [
  { number: 418, title: '【主线】前台优化里等店主定的（QY1、QY2）', body: '', html_url: 'https://example.test/418' },
  { number: 482, title: '【主线】收银台收尾（CX10 待店主确认）', body: '', html_url: 'https://example.test/482' },
  { number: 426, title: '【主线】待店主定：空间清单要不要补人数', body: '', html_url: 'https://example.test/426' },
  { number: 530, title: '【主线】横幅超出屏幕', body: '修样式', html_url: 'https://example.test/530' },
  { number: 384, title: '迁移号登记（先在这里评论占号）', body: '待确认', html_url: 'https://example.test/384' },
];

const TRIAGE = { blockers: { RD00e: '每张手牌都按它加服务费', QY1: '减免没有金额上限' }, notBlockers: {} };

describe('拆出待确认的项', () => {
  const items = d.parsePending(DOC);
  const ids = items.map((x: { id: string }) => x.id);

  test('识别表格、标题和已定事项', async ({ step }) => {
    await step('表头写着「待确认」的整张表都算，行里写了已定的除外；编号后的 ✱ 去掉', () => {
      expect(ids).toEqual(expect.arrayContaining(['RD00e', 'RD03']));
      expect(ids).not.toContain('RD04');
    });

    await step('「等店主定」也算；只是说「结果待确认」「待确认的报销」不算；「不再显示『待确认』」不算', () => {
      expect(ids).toContain('QY1');
      expect(ids).not.toContain('CX11');
      expect(ids).not.toContain('ES21');
      expect(ids).not.toContain('11.1–11.4');
      expect(ids).not.toContain('QY3');
    });

    await step('状态列写待确认的算，推荐不含状态列；列表里以编号开头的一条也算', () => {
      const es = items.find((x: { id: string }) => x.id === 'ES20');
      expect(es).toMatchObject({ title: '导入证照', recommend: '先待审核', status: '待确认' });
      expect(ids).toContain('R1.2-b');
      expect(ids).not.toContain('R1.2-c');
    });

    await step('去重键不撞：同一编号在几节出现带节名，同一节两张表各一行带第几次（撞了会让每天重跑来回改同一行）', () => {
      const twice = [
        '## 甲',
        '',
        '| 编号 | 事项 | 默认（待确认） |',
        '| -- | -- | -- |',
        '| SP1 | a | x |',
        '',
        '| 编号 | 事项 | 默认（待确认） |',
        '| -- | -- | -- |',
        '| SP1 | b | y |',
        '',
        '## 乙',
        '',
        '| 编号 | 事项 | 默认（待确认） |',
        '| -- | -- | -- |',
        '| SP1 | c | z |',
      ].join('\n');
      expect(d.parsePending(twice).map((x: { key: string }) => x.key)).toEqual(['PD#SP1#甲', 'PD#SP1#甲#2', 'PD#SP1#乙']);
      const keys = items.map((x: { key: string }) => x.key);
      expect(new Set(keys).size).toBe(keys.length);
    });
  });

  it('每项能追到原处：行号对得上原文、节名是最近的标题', () => {
    const lines = DOC.split('\n');
    for (const it of items) expect(lines[it.line - 1]).toContain(it.id);
    expect(items.find((x: { id: string }) => x.id === 'ES20').section).toBe('采购（ERP）');
    expect(d.cite(items[0], 'abcdef0123456789')).toBe(`docs/PENDING_DECISIONS.md:${items[0].line}@abcdef012345`);
  });
});

test('Issue 里等店主定的', async ({ step }) => {
  await step('标题里的编号与范围展开；PR 号、进化线编号不算', () => {
    expect(d.idsInTitle('TO5–TO14 待店主确认')).toHaveLength(10);
    expect(d.idsInTitle('CX83–CX86、RF46、RF47（#428）')).toEqual(['CX83', 'CX84', 'CX85', 'CX86', 'RF46', 'RF47']);
    expect(d.idsInTitle('PR #490 与 E12、P1')).toEqual([]);
  });
  await step('原处待确认的补上 Issue 出处；原处没登记的以 Issue 登记；原处已不标的照列并提醒；没编号的整个 Issue 一项；台账类与不等店主的不算', () => {
    const docIds = d.idsInDoc(DOC);
    const { items, stale } = d.mergeIssues(d.parsePending(DOC), ISSUES, docIds);
    const by = (k: string) => items.find((x: { key: string }) => x.key === k);
    expect(by('PD#QY1').issues.map((x: { number: number }) => x.number)).toEqual([418]);
    expect(by('Issue#418#QY2')).toBeTruthy();
    expect(by('PD#CX10').status).toContain('#482');
    expect(stale).toEqual([{ id: 'CX10', issue: 482 }]);
    expect(by('Issue#426')).toBeTruthy();
    expect(items.some((x: { key: string }) => /Issue#(530|384)/.test(x.key))).toBe(false);
  });
});

describe('按影响开业排', () => {
  const { ranked } = d.digest({ docText: DOC, issues: ISSUES, triage: TRIAGE });
  const tier = (id: string) => ranked.find((x: { id: string }) => x.id === id)?.impact;

  test('人工阻断名单、稳定排序和失效项', async ({ step }) => {
    await step('阻断只来自人工名单；碰钱的是影响；后台类是不影响；阻断排在最前', () => {
      expect(tier('RD00e')).toBe('阻断');
      expect(tier('QY1')).toBe('阻断');
      expect(tier('RD03')).toBe('影响');
      expect(tier('ES20')).toBe('不影响');
      expect(ranked.slice(0, 2).map((x: { impact: string }) => x.impact)).toEqual(['阻断', '阻断']);
      expect(ranked.map((x: { order: number }) => x.order)).toEqual(ranked.map((_: unknown, i: number) => i + 1));
    });
    await step('同一份输入连跑两次结果一致（Issue 顺序打乱也一样）', () => {
      const again = d.digest({ docText: DOC, issues: [...ISSUES].reverse(), triage: TRIAGE });
      expect(JSON.stringify(again.ranked)).toBe(JSON.stringify(ranked));
    });
    await step('阻断名单里原处已经不是待确认的，提醒删掉（飞书需求文档那几条不查）', () => {
      const r = d.digest({ docText: DOC, issues: [], triage: { blockers: { RD04: 'x', '需求文档 五#Q33': 'y' } } });
      expect(r.missingBlockers).toEqual(['RD04']);
    });
    await step('后台能配的单独一档：不算阻断、排在阻断后面；一半写死一半能配的仍是阻断，依据里带去哪一页核对', () => {
      const page = { page: '门票', check: '价钱' };
      const r = d.digest({ docText: DOC, issues: [], triage: { blockers: { RD00e: '写死' }, config: { RD00e: page, RD03: page } } });
      const at = (id: string) => r.ranked.find((x: { id: string }) => x.id === id);
      expect(at('RD03').impact).toBe('配置核对');
      expect(at('RD00e').impact).toBe('阻断');
      expect(at('RD00e').why).toContain('门票，价钱');
      expect(at('RD03').order).toBe(2);
    });
    await step('配置核对名单：原处已定的照列（定了做法也要核对配没配），原处找不到的提醒改名单', () => {
      const page = { page: '门票', check: '价钱' };
      const r = d.digest({ docText: DOC, issues: [], triage: { blockers: {}, config: { RD04: page, ZZ9: page, '需求文档 五#Q33': page } } });
      expect(r.config.map((c: { id: string }) => c.id)).toEqual(['RD04', 'ZZ9', 'Q33']);
      expect(r.missingConfig).toEqual(['ZZ9']);
    });
  });
});

describe('仓库里的名单', () => {
  const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  const triage = JSON.parse(read(d.TRIAGE_PATH));
  const { missingBlockers, missingConfig, config } = d.digest({ docText: read(d.PD_PATH), issues: [], triage });

  it('没有失效的编号；配置核对的每一项在给配置人员的清单里都有一节、写着同一页', () => {
    expect(missingBlockers).toEqual([]);
    expect(missingConfig).toEqual([]);
    const sections = read(d.CONFIG_DOC).split(/^### /m).slice(1);
    for (const c of config as { id: string; page: string }[]) {
      const sec = sections.find((x) => x.split('\n')[0]!.includes(`（${c.id}）`));
      expect(sec, `清单里没有 ${c.id}`).toBeTruthy();
      expect(sec, `${c.id} 的页面和名单对不上`).toContain(c.page);
    }
  });
});

describe('和飞书「待确认」表比对', () => {
  const sha = 'f'.repeat(40);
  const today = '2026-12-14';
  const docIds = d.idsInDoc(DOC);
  const { ranked } = d.digest({ docText: DOC, issues: ISSUES, triage: TRIAGE });
  const asRows = (rows: Record<string, unknown>[]) => rows.map((f, i) => ({ record_id: `rec${i}`, fields: f }));

  test('初次同步、人工说明与拍板问题', async ({ step }) => {
    await step('第一次全部新增（状态「待店主」、带去重键与出处）；原样再跑一次不新增、不更新', () => {
      const first = d.planPending([], ranked, { sha, today, docIds });
      expect(first.create).toHaveLength(ranked.length);
      expect(first.create[0]).toMatchObject({ 状态: '待店主', 影响开业: '阻断', 排序: 1 });
      expect(first.create.every((r: { 出处: string }) => r.出处)).toBe(true);
      const second = d.planPending(asRows(first.create), ranked, { sha, today: '2026-12-15', docIds });
      expect(second.create).toHaveLength(0);
      expect(second.update).toHaveLength(0);
    });
    await step('原处不再标待确认的同步成「已定」；店主在表里定了、原处还标着的列成待落地；需求探针的行不动', () => {
      const first = d.planPending([], ranked, { sha, today, docIds });
      const rows = asRows([...first.create, { 去重键: 'PD#RD04', 编号: 'RD04', 状态: '待店主' }, { 出处: '需求文档 五#Q1', 状态: '待店主', 事项: '状态：已定（D12）', 影响开业: '不影响' }]);
      const qy1 = rows.find((r) => r.fields.去重键 === 'PD#QY1')!;
      qy1.fields.状态 = '已定';
      const plan = d.planPending(rows, ranked, { sha, today, docIds });
      expect(plan.decided).toEqual(['PD#RD04']);
      expect(plan.update.find((u: { record_id: string }) => u.record_id === rows.find((r) => r.fields.去重键 === 'PD#RD04')!.record_id).fields).toMatchObject({ 状态: '已定' });
      expect(plan.toLand.map((x: { id: string }) => x.id)).toEqual(['QY1']);
      expect(plan.update.some((u: { record_id: string }) => u.record_id === rows.at(-1)!.record_id)).toBe(false);
    });
    await step('「说明」是店主写答复的地方：店主定了、写了答复，重跑不盖掉（Codex 审查 #538 P1）', () => {
      const first = d.planPending([], ranked, { sha, today, docIds });
      expect(first.create.every((r: Record<string, unknown>) => !('说明' in r))).toBe(true);
      const rows = asRows([...first.create, { 去重键: 'PD#RD04', 编号: 'RD04', 状态: '待店主' }]);
      const qy1 = rows.find((r) => r.fields.去重键 === 'PD#QY1')!;
      Object.assign(qy1.fields, { 状态: '已定', 说明: '店主：值班经理两百以内' });
      const plan = d.planPending(rows, ranked, { sha, today: '2026-12-15', docIds });
      expect(plan.update.some((u: { record_id: string }) => u.record_id === qy1.record_id)).toBe(false);
      expect(plan.update.every((u: { fields: Record<string, unknown> }) => !('说明' in u.fields))).toBe(true);
      expect(plan.toLand.map((x: { id: string }) => x.id)).toEqual(['QY1']);
    });
    await step('同一去重键有几行（两个会话同时推）：留最早那一行，其余删掉', () => {
      const first = d.planPending([], ranked, { sha, today, docIds });
      const rows = asRows([...first.create, first.create[0]]);
      const plan = d.planPending(rows, ranked, { sha, today, docIds });
      expect(plan.remove).toEqual([`rec${first.create.length}`]);
      expect(plan.create).toHaveLength(0);
    });
    await step('需求探针登记的拍板问题：补档位、原文写着已定的同步「已定」、不阻塞的「照推荐」，人改过的不动', () => {
      const rows = asRows([
        { 出处: '需求文档 五#Q3', 事项: '编号：Q3；问题：需求优先级；状态：已定（D12）', 状态: '待店主' },
        { 出处: '需求文档 五#Q22', 事项: '编号：Q22；问题：发票归类；状态：不阻塞：按默认', 状态: '待店主', 影响开业: '不影响' },
        { 出处: '需求文档 五#Q33', 事项: '编号：Q33；问题：退款方式；状态：待确认', 状态: '待店主', 影响开业: '影响' },
      ]);
      const out = d.planProbeRows(rows, TRIAGE);
      expect(out).toEqual([
        { record_id: 'rec0', fields: { 影响开业: '不影响', 状态: '已定' } },
        { record_id: 'rec1', fields: { 状态: '照推荐' } },
      ]);
    });
  });
});
