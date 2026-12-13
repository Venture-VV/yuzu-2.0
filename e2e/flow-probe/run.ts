// 跑流程场景探针（用法见 probe.ts 开头）。只连本机演示库。
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { DEVICES, ProbeContext, Stuck, login, newContext, type DeviceKey, type ScenarioResult } from './probe';
import { SCENARIOS } from './scenarios';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

const base = arg('base') ?? process.env.E2E_BASE_URL;
if (!base) throw new Error('要 --base http://127.0.0.1:<端口>（npm run verify -- --serve 打印的地址）');
const host = new URL(base).hostname;
if (!['127.0.0.1', 'localhost', '::1'].includes(host)) throw new Error(`只连本机的一次性演示库：${host} 不是本机（红线：不连测试服、正式服）`);

// 本机地址不等于一次性演示库（本机也可能跑着常驻实例，DEPLOY_TEST_SERVER.md 的正式服就绑 127.0.0.1）：
// 登录、写数据之前先问实例自己。npm run verify -- --serve 起的应用是 APP_ENV=development、没设 YUZU_INSTANCE（报 dev）、
// 灌了演示数据（demoHint）；正式服、影子、测试服、演练库、门店试用库、常驻演示库（instance=demo）一律拒绝
const info = (await fetch(new URL('/api/public/info', base))
  .then((r) => (r.ok ? r.json() : null))
  .catch(() => null)) as { env?: string; instance?: string; demoHint?: boolean } | null;
if (!info || info.env !== 'development' || info.instance !== 'dev' || info.demoHint !== true)
  throw new Error(`${base} 不像 npm run verify -- --serve 起的一次性演示库（要 env=development、instance=dev、有演示数据；实际 ${JSON.stringify(info)}）：探针会发牌、结账、充值、建档，拒绝执行`);

const only = arg('only')?.split(',');
const wantDevices = arg('device')?.split(',') as DeviceKey[] | undefined;
const out = arg('out') ?? 'probe-results';
mkdirSync(`${out}/shots`, { recursive: true });

const browser = await chromium.launch(process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {});
const results: ScenarioResult[] = [];
for (const s of SCENARIOS) {
  if (only && !only.includes(s.id)) continue;
  for (const device of s.devices ?? (['d3', 'd3s', 'pad'] as DeviceKey[])) {
    if (wantDevices && !wantDevices.includes(device)) continue;
    const context = await newContext(browser, base, device);
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    const ctx = new ProbeContext(page, device, `${out}/shots`, `${s.id}-${device}`);
    const t0 = Date.now();
    let passed = false;
    try {
      await ctx.step(`登录（${s.role}）`, () => login(page, s.role));
      await s.run(ctx);
      passed = true;
    } catch (e) {
      if (!(e instanceof Stuck)) {
        ctx.stuckAt = ctx.stuckAt ?? '场景外';
        ctx.steps.push({ name: '（场景外出错）', ok: false, ms: 0, error: String(e).slice(0, 300) });
      }
    }
    await ctx.shot('end');
    results.push({
      id: s.id,
      title: s.title,
      device,
      role: s.role,
      passed,
      stuckAt: ctx.stuckAt,
      steps: ctx.steps,
      findings: ctx.findings,
      pageErrors: ctx.pageErrors,
      apiErrors: ctx.apiErrors,
      ms: Date.now() - t0,
    });
    const r = results.at(-1)!;
    console.log(
      `${r.passed ? '✓' : '✗'} ${s.id} ${s.title} · ${DEVICES[device].name} · ${r.steps.length} 步 · ${(r.ms / 1000).toFixed(1)} 秒${r.stuckAt ? ` · 卡在「${r.stuckAt}」` : ''}${r.findings.length ? ` · 发现 ${r.findings.length}` : ''}`,
    );
    await context.close();
  }
}
await browser.close();

writeFileSync(`${out}/report.json`, JSON.stringify(results, null, 2));
const md = [
  '| 场景 | 设备 | 跑通 | 步数 | 秒 | 卡在 | 发现 | 接口报错 |',
  '| --- | --- | --- | --- | --- | --- | --- | --- |',
  ...results.map(
    (r) =>
      `| ${r.id} ${r.title} | ${DEVICES[r.device].name} | ${r.passed ? '✓' : '✗'} | ${r.steps.length} | ${(r.ms / 1000).toFixed(1)} | ${r.stuckAt ?? ''} | ${r.findings.map((f) => `${f.blocking ? '【阻断】' : ''}${f.kind}：${f.text}`).join('<br>')} | ${[...new Set(r.apiErrors)].join('<br>')} |`,
  ),
].join('\n');
writeFileSync(`${out}/report.md`, `${md}\n`);
console.log(`\n${results.filter((r) => r.passed).length} / ${results.length} 跑通；报告 ${out}/report.md`);
