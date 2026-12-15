// AI 配置员（scripts/config-agent.mjs，进化线 E17，docs/EVOLUTION.md 第 19 节）的纯逻辑：
// 业务描述核对、入口打分与排先后、签名与两次比对（藏掉一个入口要比得出来）、和飞书「问题」表比对。不连浏览器、不连飞书、不要数据库。
import { readFileSync } from 'node:fs';
import { describe, expect } from 'vitest';
import { test } from './steps';
import * as a from '../scripts/config-agent.mjs';
import type { AgentReport, AgentResult } from '../scripts/config-agent.mjs';

const ok = (id: string, path: string[], visits: number, extra: Partial<AgentResult> = {}): AgentResult => ({
  id,
  title: `配 ${id}`,
  source: '出处',
  outcome: '配好了',
  path,
  visits,
  findings: [],
  apiErrors: [],
  ms: 1234,
  ...extra,
});
const report = (run: string, results: AgentResult[], extra: Partial<AgentReport> = {}): AgentReport => ({
  brief: 'e2e/flow-probe/brief.json',
  briefHash: 'abc',
  sha: '0123456789abcdef',
  date: '2026-12-14',
  run,
  instance: 'dev',
  hidden: [],
  results,
  ...extra,
});

test('业务描述', async ({ step }) => {
  await step('仓库里那一份是对的', () => expect(a.validateBrief(JSON.parse(readFileSync('e2e/flow-probe/brief.json', 'utf8')))).toEqual([]));
  await step('缺项、撞号、前置写在后面、正则写错都报出来', () => {
    const bad = a.validateBrief({
      role: 'linlan',
      tasks: [
        { id: 'C01', title: 't', source: 's', keywords: ['档口'], create: '新建(', fields: [{ label: '名称' }], expect: 'x' },
        { id: 'C01', title: 't', source: 's', keywords: [], needs: ['C09'], kind: 'switch' },
        { id: 'bad', title: 't', source: 's', keywords: ['k'], kind: 'other' },
      ],
    });
    expect(bad.join('\n')).toMatch(/「名称」缺 value 或 option/);
    expect(bad.join('\n')).toMatch(/create 不是合法的正则/);
    expect(bad.join('\n')).toMatch(/C01：编号重复/);
    expect(bad.join('\n')).toMatch(/needs 里的 C09 不在它前面/);
    expect(bad.join('\n')).toMatch(/开关类要写 switch/);
    expect(bad.join('\n')).toMatch(/bad：编号要像/);
    expect(bad.join('\n')).toMatch(/kind 只能是/);
    expect(a.validateBrief({ tasks: [] })).toEqual(expect.arrayContaining([expect.stringMatching(/缺 role/), expect.stringMatching(/缺 tasks/)]));
  });
});

test('找入口', async ({ step }) => {
  await step('命中关键词的分高，排前面的词多一分；像后台入口的字加一分', () => {
    const k = ['出品档口', '档口', '餐饮'];
    expect(a.scoreText('餐饮 餐饮开关、出品档口、菜品送到哪个档口', k)).toBe(11 + 11 + 10 + 0);
    expect(a.scoreText('CRM 设置', k)).toBe(1);
    expect(a.scoreText('收银台', k)).toBe(0);
  });
  await step('分高的先看，同分看离起点近的，再同看发现的先后', () => {
    const c = (score: number, depth: number, order: number) => ({ path: Array(depth).fill('x'), url: `/${order}`, tabs: [], score, order });
    expect(a.rank([c(1, 1, 0), c(10, 3, 1), c(10, 2, 2), c(10, 2, 3)]).map((x) => x.order)).toEqual([2, 3, 1, 0]);
  });
  await step('不点退出、下载、接口、外站', () => {
    expect(a.skipLink('退出登录', '/logout')).toBe(true);
    expect(a.skipLink('导出', '/admin/x')).toBe(true);
    expect(a.skipLink('文件', '/api/files/1')).toBe(true);
    expect(a.skipLink('官网', 'https://example.com')).toBe(true);
    expect(a.skipLink('餐饮', '/admin/dining')).toBe(false);
  });
  await step('路径只留卡片标题', () => {
    expect(a.label('WCP 后台：员工账号、组织架构')).toBe('WCP 后台');
    expect(a.label('一二三四五六七八九十一二三四五六七八')).toBe('一二三四五六七八九十一二三四五六…');
  });
});

describe('两次比对', () => {
  const r1 = report('11111', [ok('C01', ['CRM', 'CRM 设置', '餐饮'], 14, { detail: '热菜11111 已存在' }), ok('C03', ['CRM', 'CRM 设置', '价目与套餐'], 15)]);
  test('比对范围、页数差异与单次结果', async ({ step }) => {
    await step('后缀、耗时不同，其余一样，算一致', () => {
      const r2 = report('22222', [
        { ...r1.results[0]!, detail: '热菜22222 已存在', ms: 999 },
        { ...r1.results[1]!, ms: 5 },
      ]);
      expect(a.compare(r1, r2)).toMatchObject({ comparable: true, same: true, diffs: [], missing: [] });
    });
    await step('藏掉一个入口：那一项变成找不到入口，比得出来', () => {
      const hidden = report('33333', [ok('C01', [], 40, { outcome: '找不到入口', detail: '找了 40 页' }), r1.results[1]!], { hidden: ['/admin/dining'] });
      const c = a.compare(r1, hidden);
      expect(c.same).toBe(false);
      expect(c.diffs.map((d) => d.id)).toEqual(['C01']);
      expect(c.diffs[0]!.b).toMatch(/找不到入口/);
      expect(c.notes.join()).toMatch(/藏掉的入口不一样/);
    });
    await step('看的页数变了也算不一样（入口挪深了）', () => {
      const r2 = report('22222', [{ ...r1.results[0]!, visits: 22, findings: ['不好找：看了 22 页才找到'] }, r1.results[1]!]);
      expect(a.compare(r1, r2).diffs.map((d) => d.id)).toEqual(['C01']);
    });
    await step('只有一次跑了的单列、不算一致；描述不同标出来', () => {
      const c = a.compare(r1, report('11111', [r1.results[0]!], { briefHash: 'zzz' }));
      expect(c).toMatchObject({ same: false, comparable: false, missing: ['C03'], diffs: [] });
    });
  });
});

test('写飞书「问题」表', async ({ step }) => {
  const issue = (key: string, 状态: string) => ({ record_id: `r-${key}`, fields: { 来源: 'AI 配置员', 去重键: key, 标题: key, 状态 } });
  await step('没配好、不好找的开新问题，配好了的不开', () => {
    const r = report('1', [ok('C01', ['CRM'], 3), ok('C05', ['WCP'], 2, { outcome: '表单缺项', detail: '没有「前台店员」可选' }), ok('C06', ['CRM'], 25, { findings: ['不好找：看了 25 页才找到'] })]);
    const p = a.planSync([], r, '2026-12-14');
    expect(p.newIssues.map((x) => x.去重键)).toEqual(['AI 配置员#C05', 'AI 配置员#C06']);
    expect(p.newIssues[0]).toMatchObject({ 来源: 'AI 配置员', 状态: '待分流', 分流: '待分流', 发现日期: '2026-12-14' });
    expect(p.newIssues[0]!.说明).toMatch(/表单缺项；路径 WCP；看了 2 页；没有「前台店员」可选/);
    expect(p.newIssues[1]!.标题).toMatch(/不好找/);
  });
  await step('已上线：配好了记信号消失、复测通过；还没配好记仍在；复测通过的又出现就重开；同一条不重开', () => {
    const issues = [
      issue('AI 配置员#C01', '已上线'),
      issue('AI 配置员#C02', '已上线'),
      issue('AI 配置员#C03', '复测通过'),
      issue('AI 配置员#C04', '待分流'),
      { ...issue('AI 配置员#C09', '已上线'), fields: { ...issue('x', '已上线').fields, 来源: '需求探针', 去重键: 'AI 配置员#C09' } },
    ];
    const bad = { outcome: '保存不了', detail: '提示：名称不能为空' };
    const r = report('1', [ok('C01', ['CRM'], 3), ok('C02', ['CRM'], 3, bad), ok('C03', ['CRM'], 3, bad), ok('C04', ['CRM'], 3, bad), ok('C09', ['CRM'], 3, bad)]);
    const p = a.planSync(issues, r, '2026-12-14');
    expect(p.retests.map((x) => `${x.去重键}:${x.结果}`)).toEqual(['AI 配置员#C01:信号消失', 'AI 配置员#C02:仍在']);
    expect(p.issueUpdates).toEqual([
      { record_id: 'r-AI 配置员#C01', fields: { 状态: '复测通过', 复测结果: '信号消失', 复测日期: '2026-12-14' } },
      { record_id: 'r-AI 配置员#C02', fields: { 状态: '复测仍在', 复测结果: '仍在', 复测日期: '2026-12-14' } },
      expect.objectContaining({ record_id: 'r-AI 配置员#C03', fields: expect.objectContaining({ 状态: '待分流' }) }),
    ]);
    // C04 还在待分流：不重复开；C09 是别的来源登记的同名键：不算，照新问题开
    expect(p.newIssues.map((x) => x.去重键)).toEqual(['AI 配置员#C09']);
  });
  await step('藏过入口的自测、不是一次性演示库的结果，拒绝写', () => {
    expect(() => a.planSync([], report('1', [], { hidden: ['/admin/dining'] }), 'd')).toThrow(/自测/);
    expect(() => a.planSync([], report('1', [], { instance: 'test' }), 'd')).toThrow(/一次性演示库/);
  });
  await step('给台账的一段只有条数与编号', () => {
    const s = a.summary(report('1', [ok('C01', [], 3), ok('C05', [], 2, { outcome: '表单缺项' }), ok('C06', [], 25, { findings: ['不好找：看了 25 页才找到'] })]));
    expect(s).toBe('AI 配置员 · 0123456789ab · 3 项：配好了 2、表单缺项 1；不好找 C06');
  });
});
