// 跑 AI 配置员（进化线 E17，docs/EVOLUTION.md 第 19 节）。只连本机的一次性演示库，会建档口、菜、项目、账号……
//
//   npm run verify -- --serve                                            # 起一次性演示库与应用，记下打印的地址
//   npx tsx e2e/flow-probe/agent-run.ts --base http://127.0.0.1:<端口> [--brief <描述.json>] [--only C01,C02] [--out <目录>] [--hide /admin/dining]
//   node scripts/config-agent.mjs --compare <上次>/report.json <这次>/report.json
//   node scripts/config-agent.mjs --push <这次>/report.json       # 写进飞书「问题」表（来源「AI 配置员」）
//
// --hide 是自测：以 / 开头的藏掉指到那个页面（和它下面各页）的链接，别的藏掉文字里带这几个字的链接、页签、按钮（和前端删掉那个入口一样），看配置员能不能报出「找不到入口」；
// 藏过入口的结果不许写飞书。业务描述默认 e2e/flow-probe/brief.json（公开仓库，只写通用的演示配置）；门店真的业务描述放仓库外，用 --brief 指。
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { summary, validateBrief, type AgentReport, type AgentResult, type Brief } from '../../scripts/config-agent.mjs';
import { configure, hideScript } from './agent';
import { assertDisposableDemo, login } from './probe';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

const base = arg('base') ?? process.env.E2E_BASE_URL;
if (!base) throw new Error('要 --base http://127.0.0.1:<端口>（npm run verify -- --serve 打印的地址）');
const info = await assertDisposableDemo(base);

const briefPath = arg('brief') ?? 'e2e/flow-probe/brief.json';
const briefText = readFileSync(briefPath, 'utf8');
const brief = JSON.parse(briefText) as Brief;
const bad = validateBrief(brief);
if (bad.length) throw new Error(`业务描述有问题：\n  ${bad.join('\n  ')}`);
const only = arg('only')?.split(',');
const hidden = (arg('hide') ?? '').split(',').filter(Boolean);
const run = String(Date.now()).slice(-5);
const out = arg('out') ?? `probe-results/config-agent-${run}`;
mkdirSync(`${out}/shots`, { recursive: true });

const browser = await chromium.launch(process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {});
const context = await browser.newContext({ baseURL: base, viewport: { width: 1920, height: 1080 }, locale: 'zh-CN', timezoneId: 'Asia/Shanghai' });
if (hidden.length) await context.addInitScript(hideScript(hidden));
const page = await context.newPage();
page.setDefaultTimeout(10_000);
let apiErrors: string[] = [];
page.on('response', (r) => {
  const u = new URL(r.url());
  if (r.status() >= 400 && u.pathname.startsWith('/api/')) apiErrors.push(`${r.status()} ${r.request().method()} ${u.pathname}`);
});
page.on('pageerror', (e) => apiErrors.push(`页面报错 ${e.message.slice(0, 120)}`));
await login(page, brief.role);

const results: AgentResult[] = [];
for (const task of brief.tasks) {
  if (only && !only.includes(task.id)) continue;
  apiErrors = [];
  const t0 = Date.now();
  const head = { id: task.id, title: task.title, source: task.source };
  const blocked = (task.needs ?? []).filter((n) => results.find((r) => r.id === n)?.outcome !== '配好了');
  let r: AgentResult;
  if (blocked.length) r = { ...head, outcome: '前置没配好', path: [], visits: 0, detail: `先要 ${blocked.join('、')}`, findings: [], apiErrors: [], ms: 0 };
  else {
    try {
      r = { ...head, ...(await configure(page, task, base, run)), apiErrors: [...new Set(apiErrors)], ms: Date.now() - t0 };
    } catch (e) {
      r = { ...head, outcome: '出错', path: [], visits: 0, detail: String(e).split('\n')[0]!.slice(0, 200), findings: [], apiErrors: [...new Set(apiErrors)], ms: Date.now() - t0 };
    }
    if (r.outcome !== '配好了') {
      r.shot = `${out}/shots/${task.id}.png`;
      await page.screenshot({ path: r.shot }).catch(() => undefined);
    }
  }
  results.push(r);
  console.log(
    `${r.outcome === '配好了' ? '✓' : '✗'} ${r.id} ${r.title} · ${r.outcome} · 看了 ${r.visits} 页${r.path.length ? ` · ${r.path.join(' > ')}` : ''}${r.detail ? ` · ${r.detail}` : ''}${r.findings.length ? ` · ${r.findings.join('；')}` : ''}`,
  );
}
await browser.close();

const sha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const report: AgentReport = {
  brief: briefPath,
  briefHash: createHash('sha256').update(briefText).digest('hex').slice(0, 12),
  sha,
  date: new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10),
  run,
  instance: info.instance,
  hidden,
  results,
};
writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 2));
const md = [
  `# AI 配置员 · ${sha.slice(0, 12)} · ${report.date}${hidden.length ? ` · 自测：藏掉 ${hidden.join('、')}` : ''}`,
  '',
  '| 编号 | 要配的 | 结论 | 看了几页 | 路径 | 卡在 / 发现 | 接口报错 |',
  '| --- | --- | --- | --- | --- | --- | --- |',
  ...results.map((r) => `| ${r.id} | ${r.title} | ${r.outcome} | ${r.visits} | ${r.path.join(' > ')} | ${[r.detail, ...r.findings].filter(Boolean).join('<br>')} | ${r.apiErrors.join('<br>')} |`),
].join('\n');
writeFileSync(`${out}/report.md`, `${md}\n`);
console.log(`\n${summary(report)}\n报告 ${out}/report.md`);
