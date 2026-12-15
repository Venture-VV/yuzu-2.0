// 需求探针（scripts/req-probe.mjs，进化线 E15，docs/EVOLUTION.md 第 17 节）：
// 文档块拆条目、编号范围展开、按编号与关键词在四个区找出处、结论、和飞书表格比对（新问题、复测、误报、文档已删、待确认）。
// 用的是自己造的文档块与仓库文件，不连飞书、不要数据库；造一条仓库里没有的需求，要判成「未覆盖」并进分流。
import { describe, expect } from 'vitest';
import { test } from './steps';
// @ts-expect-error 脚本是 .mjs，没有类型声明
import * as p from '../scripts/req-probe.mjs';

type Block = Record<string, unknown> & { block_id: string; block_type: number; children?: string[] };
const run = (content: string) => ({ elements: [{ text_run: { content } }] });

/** 造一份文档：一级标题、二级标题「RQ-901」、段落里的 A01/A02、一张编号表、一张「需要你拍板」表、变更记录 */
function fakeDoc(): Block[] {
  const blocks: Block[] = [];
  const page: Block = { block_id: 'page', block_type: 1, page: run('需求池'), children: [] };
  blocks.push(page);
  const push = (b: Block) => {
    blocks.push(b);
    page.children!.push(b.block_id);
  };
  const table = (id: string, rows: string[][]) => {
    const cells: string[] = [];
    rows.flat().forEach((v, i) => {
      const cid = `${id}c${i}`;
      const tid = `${id}t${i}`;
      cells.push(cid);
      blocks.push({ block_id: cid, block_type: 32, children: [tid] });
      blocks.push({ block_id: tid, block_type: 2, text: run(v) });
    });
    push({ block_id: id, block_type: 31, table: { cells, property: { row_size: rows.length, column_size: rows[0]!.length } } });
  };
  push({ block_id: 'sum', block_type: 2, text: run('第一百版摘要：RQ-901补齐了什么') });
  push({ block_id: 'h1a', block_type: 3, heading1: run('三、需求台账') });
  push({ block_id: 'h2a', block_type: 4, heading2: run('RQ-901｜手牌结账与会员储值（已上线）') });
  push({ block_id: 'p1', block_type: 2, text: run('A01手牌结账时合并同组消费并打印小票；A02会员储值扣款要先核对余额。') });
  push({ block_id: 'p2', block_type: 2, text: run('GJ01–GJ03：管家档案逐个建档') });
  table('t1', [
    ['编号', '事项', '状态'],
    ['BI01', '费用预算按部门月度编制', '已上线'],
    ['PR88', '这一行是 PR 号，不是需求', ''],
  ]);
  push({ block_id: 'h1b', block_type: 3, heading1: run('五、需要你拍板的问题') });
  table('t2', [
    ['编号', '问题', '状态'],
    ['Q1', '续充最低金额定多少', '待确认'],
  ]);
  push({ block_id: 'h1c', block_type: 3, heading1: run('七、变更记录') });
  push({ block_id: 'p3', block_type: 2, text: run('A09这是变更记录，不是需求') });
  return blocks;
}

/** 造一个小仓库：A01 在代码与用例里都有；A02 只在代码；BI01 只在文档；GJ02 按编号在代码里 */
const files = [
  { path: 'src/server/modules/checkout.ts', text: '// A01 手牌结账：合并同组消费\nexport const x = "合并同组消费并打印小票";\n// 会员储值扣款先核对余额' },
  { path: 'tests/checkout.test.ts', text: "it('手牌结账时合并同组消费并打印小票', () => {});" },
  { path: 'docs/budget-fake.txt', text: '# 预算\nBI01 费用预算按部门月度编制（待做）' },
  { path: 'src/server/modules/concierge.ts', text: '// GJ02 管家档案编码递增' },
  { path: 'e2e/flow-probe/scenarios.ts', text: '// 剧本：会员储值扣款先核对余额' },
  { path: 'docs/HANDOFF_fake.txt', text: '宠物寄养按小时计费（交接说明是快照，不算出处）' },
];

describe('文档块拆条目', () => {
  const entries = p.extractEntries(fakeDoc());
  const keys = entries.map((e: { section: string; id: string }) => `${e.section}#${e.id}`);

  test('标题、关键词与编号范围', async ({ step }) => {
    await step('二级标题、段落里的编号、表格行、拍板表都拆成条目', () => {
      expect(keys).toEqual(expect.arrayContaining(['RQ-901#RQ-901', 'RQ-901#A01', 'RQ-901#A02', 'RQ-901#GJ01–GJ03', 'RQ-901#BI01', '五、需要你拍板的问题#Q1']));
      expect(entries.find((e: { id: string }) => e.id === 'Q1').kind).toBe('question');
      expect(entries.find((e: { id: string }) => e.id === 'A01').text).toContain('合并同组消费');
      expect(entries.find((e: { id: string }) => e.id === 'A01').text).not.toContain('A02');
    });
    await step('摘要（第一个一级标题之前）、变更记录、PR 号不算需求', () => {
      expect(keys).not.toContain('RQ-901#PR88');
      expect(keys.some((k: string) => k.includes('A09'))).toBe(false);
      expect(keys.filter((k: string) => k.endsWith('#RQ-901'))).toEqual(['RQ-901#RQ-901']);
    });
    await step('找关键词只用条目开头的定义：去掉编号、标题里的括号状态，表格里不含状态列', () => {
      expect(entries.find((e: { id: string }) => e.id === 'RQ-901').key).toBe('手牌结账与会员储值');
      expect(entries.find((e: { id: string }) => e.id === 'BI01').key).toBe('费用预算按部门月度编制');
    });
    await step('编号范围展开', () => {
      expect(p.expandIds('GJ01–GJ03')).toEqual(['GJ01', 'GJ02', 'GJ03']);
      expect(p.expandIds('EN1–EN3')).toEqual(['EN1', 'EN2', 'EN3']);
      expect(p.expandIds('A01–B09')).toEqual(['A01', 'B09']);
      expect(p.expandIds('RQ-016')).toEqual(['RQ-016']);
    });
  });
});

describe('对照：出处与结论', () => {
  const idx = p.buildIndex(files);
  const entries = p.extractEntries(fakeDoc());
  const get = (id: string) =>
    p.assess(
      entries.find((e: { id: string }) => e.id === id),
      idx,
    );

  test('代码和用例的出处与重名排除', async ({ step }) => {
    await step('代码与用例都有 → 已覆盖，出处到行', () => {
      const r = get('A01');
      expect(r.verdict).toBe('已覆盖');
      expect(r.found.代码).toBe('src/server/modules/checkout.ts:1');
      expect(r.why.代码).toBe('编号');
      expect(r.found.用例).toMatch(/^tests\/checkout\.test\.ts:1$/);
    });
    await step('剧本也算用例那一侧；只写在文档里的 → 仅文档（要分流）', () => {
      expect(get('A02').verdict).toBe('已覆盖');
      expect(get('A02').found.剧本).toBe('e2e/flow-probe/scenarios.ts:1');
      expect(get('BI01').verdict).toBe('仅文档');
      expect(p.needsTriage('仅文档')).toBe(true);
    });
    await step('编号范围里任一个编号命中就算', () => expect(get('GJ01–GJ03').found.代码).toBe('src/server/modules/concierge.ts:1'));

    await step('一个字母的编号撞名：那一行没有这条需求的关键词就不算', () => {
      const lone = p.buildIndex([{ path: 'src/a.ts', text: '// A01 是别的东西的编号：收银找零' }]);
      expect(p.assess({ id: 'A01', section: 'X', kind: 'requirement', text: '手牌结账合并同组', key: '手牌结账合并同组' }, lone).found.代码).toBeUndefined();
    });
    await step('造一条仓库里没有的需求 → 未覆盖，进分流；交接说明快照不算出处', () => {
      const fake = { id: 'ZZ01', section: '自造', kind: 'requirement', text: '宠物寄养按小时计费，满二十四小时转包天价', key: '宠物寄养按小时计费，满二十四小时转包天价' };
      const r = p.assess(fake, idx);
      expect(r.verdict).toBe('未覆盖');
      expect(r.found).toEqual({});
      expect(p.needsTriage(r.verdict)).toBe(true);
    });
    await step('拍板问题不判覆盖，结论「待确认」', () => expect(get('Q1').verdict).toBe('待确认'));

    await step('出处写成 文件:行号@SHA', () => {
      expect(p.cite('src/a.ts:3', 'abcdef0123456789')).toBe('src/a.ts:3@abcdef012345');
      expect(p.cite(undefined, 'abc')).toBe('');
    });
  });
});

describe('和飞书表格比对', () => {
  const ctx = { sha: 'f'.repeat(40), today: '2026-12-13' };
  const res = (id: string, verdict: string, text = `${id} 原文`, kind = 'requirement') => ({ id, section: 'RQ-901', kind, text, key: text, verdict, found: {}, why: {} });
  const cov = (id: string, extra: Record<string, unknown> = {}) => ({ record_id: `c-${id}`, fields: { 条目: `RQ-901#${id}`, 内容指纹: p.fingerprint(`${id} 原文`), 结论: '未覆盖', ...extra } });
  const issue = (id: string, 状态: string) => ({ record_id: `i-${id}`, fields: { 来源: '需求探针', 去重键: `RQ-901#${id}`, 标题: `需求 ${id}`, 状态 } });

  test('初次同步、重复探测与人工结论保留', async ({ step }) => {
    await step('第一次：覆盖表新增；要分流的开新问题「待分流」，已覆盖的不开', () => {
      const plan = p.planSync({}, [res('A01', '已覆盖'), res('ZZ01', '未覆盖')], ctx);
      expect(plan.create.map((r: { 条目: string }) => r.条目)).toEqual(['RQ-901#A01', 'RQ-901#ZZ01']);
      expect(plan.create[0].首次发现).toBe('2026-12-13');
      expect(plan.newIssues).toHaveLength(1);
      expect(plan.newIssues[0]).toMatchObject({ 来源: '需求探针', 去重键: 'RQ-901#ZZ01', 状态: '待分流' });
    });
    await step('同一问题不重复开；上线以后再对照仍没覆盖 → 复测「仍在」', () => {
      const plan = p.planSync({ coverage: [cov('ZZ01')], issues: [issue('ZZ01', '已上线')] }, [res('ZZ01', '未覆盖')], ctx);
      expect(plan.newIssues).toHaveLength(0);
      expect(plan.retests).toEqual([expect.objectContaining({ 结果: '仍在' })]);
      expect(plan.issueUpdates[0].fields.状态).toBe('复测仍在');
    });
    await step('同一探针复测、信号消失才算解决：对照到已覆盖 → 复测「信号消失」、问题「复测通过」', () => {
      const plan = p.planSync({ coverage: [cov('ZZ01')], issues: [issue('ZZ01', '已上线')] }, [res('ZZ01', '已覆盖')], ctx);
      expect(plan.retests).toEqual([expect.objectContaining({ 结果: '信号消失', 对照SHA: ctx.sha })]);
      expect(plan.issueUpdates[0].fields).toMatchObject({ 状态: '复测通过', 复测结果: '信号消失' });
    });
    await step('解决以后又出现 → 重开「待分流」', () => {
      const plan = p.planSync({ coverage: [cov('ZZ01')], issues: [issue('ZZ01', '复测通过')] }, [res('ZZ01', '未覆盖')], ctx);
      expect(plan.issueUpdates[0].fields.状态).toBe('待分流');
    });
    await step('人工结论在原文没改时优先：还没人动过的问题记「误报」，不算复测', () => {
      const plan = p.planSync({ coverage: [cov('ZZ01', { 人工结论: '已覆盖' })], issues: [issue('ZZ01', '待分流')] }, [res('ZZ01', '未覆盖')], ctx);
      expect(plan.retests).toHaveLength(0);
      expect(plan.issueUpdates[0].fields.状态).toBe('误报');
      expect(plan.update[0].fields).not.toHaveProperty('人工结论');
    });
  });

  test('原文变更、待确认事项与字段解析', async ({ step }) => {
    await step('原文改了：人工结论清掉、按这次的结论重新分流', () => {
      const plan = p.planSync({ coverage: [cov('ZZ01', { 人工结论: '已覆盖' })], issues: [] }, [res('ZZ01', '未覆盖', '改过的原文')], ctx);
      expect(plan.update[0].fields.人工结论).toBeNull();
      expect(plan.newIssues).toHaveLength(1);
    });
    await step('文档里已经没有的条目：结论「文档已删」，没人处理的问题改「不做」', () => {
      const plan = p.planSync({ coverage: [cov('OLD')], issues: [issue('OLD', '待分流')] }, [], ctx);
      expect(plan.update[0].fields.结论).toBe('文档已删');
      expect(plan.issueUpdates[0].fields.状态).toBe('不做');
    });
    await step('拍板问题进「待确认」表，已登记的不重复', () => {
      const q = res('Q1', '待确认', '续充最低金额定多少', 'question');
      expect(p.planSync({}, [q], ctx).questions).toEqual([expect.objectContaining({ 出处: '需求文档 RQ-901#Q1', 状态: '待店主' })]);
      expect(p.planSync({ pending: [{ record_id: 'x', fields: { 出处: '需求文档 RQ-901#Q1' } }] }, [q], ctx).questions).toHaveLength(0);
      expect(p.planSync({}, [q], ctx).newIssues).toHaveLength(0);
    });
    await step('飞书读回的字段值转成普通值', () => {
      expect(
        p.plain([
          { text: '未', type: 'text' },
          { text: '覆盖', type: 'text' },
        ]),
      ).toBe('未覆盖');
      expect(p.plain('已覆盖')).toBe('已覆盖');
      expect(p.plain(null)).toBe('');
    });
  });
});
