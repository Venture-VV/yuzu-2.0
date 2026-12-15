import { seedDemo, DEMO_PASSWORD } from '../seed';
import { seedInventoryDemo } from '../seed-inventory';
import { seedFrontdeskDemo } from '../seed-frontdesk';
import { seedCsReviewDemo } from '../seed-cs-reviews';
import { seedBillingDemo } from '../seed-billing';
import { seedLegacyDemo } from '../seed-legacy';
import { LEGACY_SOURCE_LABELS } from '@shared/legacy';
import { assertBackupTarget, backupDirFromEnv, backupPolicyFromEnv } from '../ops/backup';
import { demoSeedTime, rememberDemoAnchor } from '../ops/demo-time';
import { assertResettable, demoCheck, demoPrepare, demoReset, refuseLiveDemo, type DemoCheckResult, type PrepareResult } from '../demo/prepare';
import { ShowcaseConflictError } from '../demo/showcase';
import { flag } from './arguments';
import type { DatabaseCommand } from './database';
import { prepareDb } from './prepare';

/** 试用 / 正式环境先拒绝，再看营业日（测试会话 PR #15：红线提示放在最前，不先报 --previous-day 的问题） */
function refuseLiveEnv(config: { env: string }, what: string) {
  if (config.env === 'production' || config.env === 'trial') {
    throw new Error(`当前是${config.env === 'trial' ? '试用' : '正式'}环境，禁止写入${what}演示数据。请另建独立的演示库（APP_ENV=development）再执行。`);
  }
}

function printDemoCheck(r: DemoCheckResult) {
  for (const l of r.lines) console.log(`${l.ok ? '✓' : '✗'} ${l.label}：${l.detail}`);
  for (const n of r.notes) console.log(`· ${n}`);
  console.log(r.ok ? '✓ 演示库核对通过' : '✗ 演示库与预期不一致（见上面标 ✗ 的项）');
}

function printPrepare(r: PrepareResult, startedAt: number) {
  console.log('\n演示数据：');
  for (const b of r.blocks) {
    console.log(`  ${b.written ? '已写入' : '已存在'}  ${b.block}：${b.detail}`);
    for (const item of b.items ?? []) console.log(`            · ${item}`);
  }
  for (const n of r.notes) console.log(`· ${n}`);
  console.log(`用时 ${((Date.now() - startedAt) / 1000).toFixed(1)} 秒。演示账号：店主 linlan / 前台 xiaozhou / 值班经理 zhangjl，密码均为 ${DEMO_PASSWORD}\n`);
  printDemoCheck(r.check);
}

export async function handleSeedDemo({ sql, config, args }: DatabaseCommand): Promise<void> {
  await prepareDb(sql, config);
  const result = await seedDemo(sql, config, { force: args.includes('--force') });
  if (result.skipped) {
    console.log('已存在演示数据，跳过。');
  } else {
    console.log(`已写入演示数据：${result.members} 位合成会员。`);
    console.log(`演示账号：店主 ${result.owner} / 店员 ${result.clerk}，密码均为 ${DEMO_PASSWORD}`);
  }
}

export async function handleSeedInventoryDemo({ sql, config }: DatabaseCommand): Promise<void> {
  await prepareDb(sql, config);
  const result = await seedInventoryDemo(sql, config);
  if (result.skipped) {
    console.log('已存在库存演示数据，跳过。');
  } else {
    console.log(`已写入库存演示数据：${result.materials} 项物料、${result.suppliers} 家供应商、${result.purchaseOrders} 张采购单、${result.docs} 张单据。`);
    console.log(`演示账号：店主 linlan / 物资经办 lixiao / 采购对账 zhouyi，密码均为 ${DEMO_PASSWORD}`);
  }
}

export async function handleSeedFrontdeskDemo({ sql, config, args }: DatabaseCommand): Promise<void> {
  refuseLiveEnv(config, '前台');
  await prepareDb(sql, config);
  // 营业日切换后不久灌数据会跨营业日（PR #13 复核 P2-3）：提示，或按 --previous-day 整体放到前一个营业日
  const t = await demoSeedTime(sql, { timeZone: config.timezone, kind: 'frontdesk', previousDay: args.includes('--previous-day') });
  if (t.warning) console.warn(`⚠ ${t.warning}`);
  const result = await seedFrontdeskDemo(sql, config, { now: t.now });
  if (result.skipped) {
    console.log('已存在前台演示数据，跳过。');
  } else {
    if (t.anchored && t.now) await rememberDemoAnchor(sql, t.now);
    if (t.notice) console.log(`· ${t.notice}`);
    console.log(`已写入前台演示数据：${result.tags} 张手牌、${result.inStore} 位在店客人。预期结果见 src/server/demo/frontdesk-expected.json`);
    console.log(`演示账号：店主 linlan / 前台 xiaozhou / 值班经理 zhangjl，密码均为 ${DEMO_PASSWORD}`);
  }
}

export async function handleSeedBillingDemo({ sql, config, args }: DatabaseCommand): Promise<void> {
  refuseLiveEnv(config, '结账');
  await prepareDb(sql, config);
  const t = await demoSeedTime(sql, { timeZone: config.timezone, kind: 'billing', previousDay: args.includes('--previous-day') });
  if (t.warning) console.warn(`⚠ ${t.warning}`);
  const result = await seedBillingDemo(sql, config, { now: t.now });
  if (result.skipped) {
    console.log('已存在结账演示数据，跳过。');
  } else {
    if (t.notice) console.log(`· ${t.notice}`);
    console.log(`已写入结账演示数据：${result.checkouts} 张结账单、${result.voided} 张反结账，以及一个已交班的班次。预期结果见 src/server/demo/billing-expected.json`);
    console.log(`演示账号：收银员 chenyin / 值班经理 zhangjl / 店主 linlan，密码均为 ${DEMO_PASSWORD}`);
  }
}

export async function handleSeedCsReviewsDemo({ sql, config }: DatabaseCommand): Promise<void> {
  refuseLiveEnv(config, '差评');
  await prepareDb(sql, config);
  const result = await seedCsReviewDemo(sql, config);
  if (result.skipped) console.log('已存在差评演示数据，跳过。');
  else {
    console.log(`已写入差评演示数据：${result.reviews} 条（没闭环 ${result.open} 条）。预期结果见 src/server/demo/cs-reviews-expected.json`);
    console.log(`演示账号：客服部 kefu / 前厅部负责人 qianting / 出品部负责人 chupin，密码均为 ${DEMO_PASSWORD}`);
  }
}

export async function handleSeedLegacyDemo({ sql, config }: DatabaseCommand): Promise<void> {
  refuseLiveEnv(config, '旧账');
  await prepareDb(sql, config);
  const result = await seedLegacyDemo(sql, config);
  if (result.skipped) console.log('已经有旧账导入，跳过。');
  else {
    for (const f of result.files) console.log(`已导入 ${f.name}：「${LEGACY_SOURCE_LABELS[f.source]}」${f.rows} 行（第 ${f.importId} 次导入）`);
    console.log(`导入人：${result.operator}。预期结果见 src/server/demo/legacy-expected.json；在 ERP「费用与备用金 → 旧账对照」查看。`);
  }
}

export async function handleDemoPrepare({ sql, config, args }: DatabaseCommand): Promise<void> {
  refuseLiveDemo(config);
  const startedAt = Date.now();
  try {
    const r = await demoPrepare(sql, config, { previousDay: args.includes('--previous-day'), log: (l) => console.log(l) });
    printPrepare(r, startedAt);
    if (!r.check.ok) process.exitCode = 1;
  } catch (error) {
    if (error instanceof ShowcaseConflictError) console.log('· 前面几块已按顺序准备（已有的跳过），只有场景块没写');
    throw error;
  }
}

export async function handleDemoCheck({ sql, config }: DatabaseCommand): Promise<void> {
  const r = await demoCheck(sql, config);
  printDemoCheck(r);
  if (!r.ok) process.exitCode = 1;
}

export async function handleDemoReset({ sql, config, args }: DatabaseCommand): Promise<void> {
  const startedAt = Date.now();
  assertResettable(config);
  const dir = backupDirFromEnv();
  await assertBackupTarget(dir, backupPolicyFromEnv());
  const r = await demoReset(sql, config, { confirm: flag(args, 'confirm'), backupDir: dir, log: (l) => console.log(l) });
  printPrepare(r.prepare, startedAt);
  if (!r.prepare.check.ok) process.exitCode = 1;
}
