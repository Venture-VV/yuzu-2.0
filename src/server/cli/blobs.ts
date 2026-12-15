import { BLOB_DOMAINS, initBlobStore, type BlobDomain } from '../lib/blob-store';
import { BLOB_OFFLOAD_DOMAINS, BLOB_OFFLOAD_MODES, blobSummary, setBlobOffloadMode, verifyAllBlobObjects, type BlobOffloadDomain, type BlobOffloadMode } from '../modules/blobs';
import { restoreQuarantinedBlob, runBlobGc, setBlobGcSettings } from '../modules/blob-gc';
import { backfillDomainBlobs, pullBackDomainBlobs, type BlobMoveReport } from '../modules/blob-moves';
import { DEFAULT_PURGE_BATCH_SIZE, MAX_PURGE_BATCH_SIZE, purgeDomainDbCopies } from '../modules/blob-purge';
import { flag } from './arguments';
import type { DatabaseCommand } from './database';
import { prepareDb, ownerOperator } from './prepare';

export async function handleBlobCheck({ sql, config, args }: DatabaseCommand): Promise<void> {
  // 附件存到库外（QM14 S1，docs/BLOB_OFFLOAD.md）：开关、专用卷、培训内容放在哪、登记的对象；--verify 逐个核对库外对象（只改核对状态）
  await prepareDb(sql, config);
  const store = await initBlobStore(config);
  const sum = await blobSummary(sql, config);
  console.log(`开关 blob_offload：${sum.mode}（分域：${BLOB_OFFLOAD_DOMAINS.map((d) => `${d}=${sum.domains[d]}`).join('、')}）`);
  console.log(
    `开关 blob_gc：${sum.gc.enabled ? '开' : '关'}（隔离期 ${sum.gc.quarantineDays} 天，回退窗口 ${sum.gc.rollbackWindowDays} 天；隔离区活跃 ${sum.quarantine.n} 个 / ${sum.quarantine.bytes} 字节）`,
  );
  console.log(store ? `专用卷：${config.blobDir}（${sum.health!.ok ? '能写' : `不能写：${sum.health!.problem}`}）` : '专用卷：没配 YUZU_BLOB_DIR（全部在库里）');
  const fmtTable = (label: string, t: { db: number; external: number; externalWithDbCopy: number; externalDbCopyBytes: string }) => {
    const copy = t.externalWithDbCopy > 0 ? `（其中库内仍留旧副本 ${t.externalWithDbCopy} 份 / ${t.externalDbCopyBytes} 字节）` : '';
    console.log(`${label}：库里 ${t.db} 份，库外 ${t.external} 份${copy}`);
  };
  fmtTable('培训内容（training）', sum.training);
  fmtTable('OA 附件（oa）', sum.tables.oa);
  fmtTable('ERP 文件（erp）', sum.tables.erp);
  fmtTable('GovFlow 证据（govflow）', sum.tables.govflow);
  fmtTable('工资条原件密文（payroll）', sum.tables.payroll);
  fmtTable('Design 素材（design）', sum.tables.design);
  fmtTable('电子菜单图片（media / emenu_images）', sum.tables.emenu);
  fmtTable('工作台素材（media / studio_assets）', sum.tables.studio);
  fmtTable('技师照片（media / technician_photos）', sum.tables.technicianPhotos);
  console.log(`S7 已封口域：${sum.purgeSeals.length ? sum.purgeSeals.map((s) => `${s.domain}（${s.sealedAt.slice(0, 10)}）`).join('、') : '无'}`);
  for (const o of sum.objects) console.log(`库外对象 ${o.status}：${o.n} 个，${o.bytes} 字节`);
  if (args.includes('--verify') && store) {
    const r = await verifyAllBlobObjects(sql, store);
    const problems = r.problems.map((p) => `${p.key}（${p.status}）`);
    if (r.unavailable) throw new Error(`核对停在半路：附件存储不可用（${r.unavailable}）`);
    console.log(`核对了 ${r.checked} 个库外对象，对不上 ${problems.length} 个${problems.length ? `：${problems.join('、')}` : ''}`);
    if (problems.length) process.exitCode = 1;
  }
  if (store && !sum.health!.ok) process.exitCode = 1;
}

export async function handleBlobMode({ sql, config, args }: DatabaseCommand): Promise<void> {
  // 换附件存到库外的开关（QM14；S6 起支持 --domain 按安全域单独切）。店主定了才换，记在店主账号名下
  const mode = args[0] as BlobOffloadMode;
  const domainArg = flag(args, 'domain');
  const operatorName = flag(args, 'operator')?.toLowerCase();
  const domainOk = domainArg === undefined || (BLOB_OFFLOAD_DOMAINS as readonly string[]).includes(domainArg);
  if (!(BLOB_OFFLOAD_MODES as readonly string[]).includes(mode) || !domainOk || !operatorName) {
    throw new Error(`用法：blob-mode <off|read|write> [--domain <${BLOB_OFFLOAD_DOMAINS.join('|')}>] --operator <店主账号>`);
  }
  await prepareDb(sql, config);
  const [operator] = await sql<{ id: number; role: string; active: boolean }[]>`SELECT id, role, active FROM staff WHERE username = ${operatorName}`;
  if (!operator?.active || operator.role !== 'owner') throw new Error(`「${operatorName}」不是在职的店主账号：换开关要记在店主名下`);
  const domain = domainArg as BlobOffloadDomain | undefined;
  const r = await setBlobOffloadMode(sql, await initBlobStore(config), mode, Number(operator.id), domain ? { domain } : {});
  console.log(`✓ 开关 blob_offload${domain ? `（${domain}）` : ''}：${r.before} → ${r.after}`);
}

export async function handleBlobMove({ sql, config, args, command }: DatabaseCommand): Promise<void> {
  // 按安全域回填到库外 / 搬回库里（QM14 S2/S6）：一份一条审计，记在店主名下；中途停了再跑接着来
  const usage = `用法：${command} --domain <${BLOB_OFFLOAD_DOMAINS.join('|')}> --operator <店主账号> [--limit N]`;
  const domainArg = flag(args, 'domain');
  const username = flag(args, 'operator')?.toLowerCase();
  const limitText = flag(args, 'limit');
  const limit = limitText === undefined ? undefined : Number(limitText);
  if (!domainArg || !(BLOB_OFFLOAD_DOMAINS as readonly string[]).includes(domainArg) || !username || (limit !== undefined && (!Number.isInteger(limit) || limit < 1))) {
    throw new Error(usage);
  }
  const domain = domainArg as BlobOffloadDomain;
  await prepareDb(sql, config);
  const actor = await ownerOperator(sql, username, command === 'blob-backfill' ? '回填到库外' : '搬回库里');
  const store = await initBlobStore(config);
  const log = (line: string) => console.log(line);
  let r: BlobMoveReport;
  if (command === 'blob-backfill') {
    if (!store) throw new Error('没有配置附件存储（YUZU_BLOB_DIR），回填不了');
    r = await backfillDomainBlobs(sql, store, domain, { staffId: actor.id, limit, log });
  } else {
    r = await pullBackDomainBlobs(sql, store, domain, { staffId: actor.id, limit, log });
  }
  const where = command === 'blob-backfill' ? '库里' : '库外';
  console.log(`[${domain}] 这一次搬了 ${r.moved} 份，没搬成 ${r.failed.length} 份；${where}还剩 ${r.remaining} 份`);
  if (r.unavailable) console.log(`停在半路：附件存储不可用（${r.unavailable}），卷修好以后再跑一遍接着来`);
  if (r.verify) {
    const bad = r.verify.problems.map((p) => `${p.key}（${p.status}）`);
    console.log(
      `全量核对：读回 ${r.verify.checked} 个 ${domain} 的库外对象，对不上 ${bad.length} 个${bad.length ? `：${bad.join('、')}` : ''}${r.verify.unavailable ? `；核对停在半路（${r.verify.unavailable}）` : ''}`,
    );
    if (bad.length || r.verify.unavailable) process.exitCode = 1;
  }
  if (r.failed.length || r.unavailable) process.exitCode = 1;
}

export async function handleBlobPurgeDbCopies({ sql, config, args }: DatabaseCommand): Promise<void> {
  // 按安全域分批清理 storage = external 行的库内旧副本（QM14 S7，迁移 799）；严格校验未知参数防止把 --dry-run 拼错成真实清理
  const usage = `用法：blob-purge-db-copies --domain <${BLOB_OFFLOAD_DOMAINS.join('|')}> --operator <店主账号> [--limit N] [--batch-size 1..${MAX_PURGE_BATCH_SIZE}] [--dry-run] [--validate] [--skip-rollback-window] [--allow-unbacked-up] [--note <说明>]`;
  const valueFlags = new Set(['--domain', '--operator', '--limit', '--batch-size', '--note']);
  const boolFlags = new Set(['--dry-run', '--validate', '--skip-rollback-window', '--allow-unbacked-up']);
  for (let i = 0; i < args.length; i++) {
    const tok = args[i]!;
    if (boolFlags.has(tok)) continue;
    if (valueFlags.has(tok)) {
      const next = args[i + 1];
      if (next === undefined || next.startsWith('--')) throw new Error(`参数 ${tok} 缺少取值\n${usage}`);
      i++;
      continue;
    }
    throw new Error(`不认识的参数「${tok}」（为防误操作已中止）\n${usage}`);
  }
  const domainArg = flag(args, 'domain');
  const username = flag(args, 'operator')?.toLowerCase();
  const limitText = flag(args, 'limit');
  const batchText = flag(args, 'batch-size');
  const noteArg = flag(args, 'note');
  const limit = limitText === undefined ? undefined : Number(limitText);
  const batchSize = batchText === undefined ? DEFAULT_PURGE_BATCH_SIZE : Number(batchText);
  const dryRun = args.includes('--dry-run');
  const validate = args.includes('--validate');
  const skipRollbackWindow = args.includes('--skip-rollback-window');
  const allowUnbackedUp = args.includes('--allow-unbacked-up');
  if (
    !domainArg ||
    !(BLOB_OFFLOAD_DOMAINS as readonly string[]).includes(domainArg) ||
    !username ||
    (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) ||
    !Number.isInteger(batchSize) ||
    batchSize < 1 ||
    batchSize > MAX_PURGE_BATCH_SIZE ||
    (noteArg !== undefined && noteArg.trim().length > 200)
  ) {
    throw new Error(usage);
  }
  const domain = domainArg as BlobOffloadDomain;
  await prepareDb(sql, config);
  const actor = await ownerOperator(sql, username, '清理库外附件的库内旧副本');
  const store = await initBlobStore(config);
  if (!dryRun && skipRollbackWindow) console.log('! 注意：已传 --skip-rollback-window（跳过回退窗口拦截），本次将写入审计日志');
  if (!dryRun && allowUnbackedUp) console.log('! 注意：已传 --allow-unbacked-up（跳过 backed_up_at 备份标记核对），本次将写入审计日志');
  const r = await purgeDomainDbCopies(sql, store, domain, {
    staffId: actor.id,
    limit,
    batchSize,
    dryRun,
    validate,
    skipRollbackWindow,
    requireBackedUp: !allowUnbackedUp,
    note: noteArg,
    log: (line) => console.log(line),
  });
  if (dryRun) {
    console.log(
      `[${domain}] 演练预览（--dry-run，未改动任何数据）：预计可清 ${r.wouldPurge} 份（${r.wouldClearBytes} 字节），校验受阻 ${r.failed.length} 份；当前共 ${r.remaining} 份带旧副本，库内 db 行 ${r.dbUntouched} 份不受影响`,
    );
    if (r.rollbackBlockedUntil) console.log(`· 回退窗口提示：当前仍在回退窗口内，截止 ${r.rollbackBlockedUntil}`);
  } else {
    const chunksNote = domain === 'training' ? `，删分块 ${r.deletedChunks} 行` : '';
    console.log(
      `[${domain}] 完成 ${r.batches} 批：已清 ${r.purged} 份（${r.clearedBytes} 字节${chunksNote}），跳过失败 ${r.failed.length} 份；仍剩 ${r.remaining} 份带旧副本，库内 db 行 ${r.dbUntouched} 份不受影响`,
    );
    if (r.purged > 0) {
      console.log('· 提示：仅清除了库内旧副本的逻辑字节；要将物理空间还给磁盘，请在店主批准的停机窗口按 docs/RELEASE_V800.md 执行 VACUUM FULL 与核验。');
    }
  }
  for (const t of r.tables) {
    console.log(
      `  · ${t.table}：${dryRun ? `预计清 ${t.wouldPurge} 份 / ${t.wouldClearBytes} 字节` : `已清 ${t.purged} 份 / ${t.clearedBytes} 字节`}，剩余 ${t.remaining} 份，未备份 ${t.unbackedUp} 份，db 保留 ${t.dbUntouched} 份，封口约束 ${t.constraintValidated ? '已核验' : '未封口'}`,
    );
  }
  if (r.unavailable) console.error(`✗ 停在半路：附件存储不可用（${r.unavailable}），恢复专用卷后可重跑续传`);
  if (!dryRun && validate) {
    if (r.validated) {
      console.log(`✓ [${domain}] S7 守卫约束已完成 VALIDATE 并登记 blob_purge_seals${r.alreadySealed ? '（此前已封口，幂等跳过）' : ''}`);
    } else {
      console.error(`✗ [${domain}] 还有 ${r.remaining} 份旧副本未清完（或有 ${r.failed.length} 份失败），暂未完成 --validate 封口`);
      process.exitCode = 1;
    }
  }
  if (r.failed.length || r.unavailable) process.exitCode = 1;
}

export async function handleBlobGc({ sql, config, args }: DatabaseCommand): Promise<void> {
  // 附件存到库外 GC（QM14 S4，docs/BLOB_OFFLOAD.md 第 6.3 节）：开关 blob_gc 为关或加 --dry-run 只出报告，不移动不删除
  const usage = '用法：blob-gc [--dry-run] [--domain 安全域] --operator <店主账号>';
  const username = flag(args, 'operator')?.toLowerCase();
  const domainArg = flag(args, 'domain');
  if (!username || (domainArg !== undefined && !(BLOB_DOMAINS as readonly string[]).includes(domainArg))) throw new Error(usage);
  await prepareDb(sql, config);
  const actor = await ownerOperator(sql, username, '执行库外附件 GC');
  const store = await initBlobStore(config);
  if (!store) throw new Error('没有配置附件存储（YUZU_BLOB_DIR），不能执行 blob-gc');
  const r = await runBlobGc(sql, store, { dryRun: args.includes('--dry-run'), staffId: actor.id, domain: domainArg as BlobDomain | undefined });
  if (r.skippedLocked) {
    console.log('· 本轮跳过：当前有写入、回填、搬回或备份任务正在持有 blob_gc 锁，请稍后再试');
    return;
  }
  if (!r.enabled) console.log('· 开关 blob_gc 当前为关，本次只输出报告，未移动或删除任何文件（启用请执行 blob-gc-mode on --operator <店主账号>）');
  else if (r.dryRun) console.log('· 演练模式（--dry-run），本次只输出报告，未移动或删除任何文件');
  if (r.dryRun) {
    console.log(
      `预览：将移入隔离区 ${r.wouldQuarantine.length} 个，将自动拿回 ${r.wouldRestore.length} 个，将期满清理 ${r.wouldPurge.length} 个（隔离区留存 ${r.retainedInQuarantine} 个，跳过 ${r.skipped.length} 个）`,
    );
    for (const x of r.wouldQuarantine) console.log(`  [隔离] ${x.key}（${x.sizeBytes} 字节，${x.reason ?? ''}）`);
    for (const x of r.wouldRestore) console.log(`  [拿回] ${x.key}（${x.sizeBytes} 字节，${x.reason ?? ''}）`);
    for (const x of r.wouldPurge) console.log(`  [清理] ${x.key}（${x.sizeBytes} 字节）`);
  } else {
    console.log(
      `完成：移入隔离区 ${r.quarantined.length} 个，自动拿回 ${r.restored.length} 个，期满清理 ${r.purged.length} 个（隔离区剩余 ${r.retainedInQuarantine} 个，跳过 ${r.skipped.length} 个）`,
    );
    for (const x of r.quarantined) console.log(`  ✓ 已隔离 ${x.key}（${x.sizeBytes} 字节，${x.reason ?? ''}）`);
    for (const x of r.restored) console.log(`  ✓ 已自动拿回 ${x.key}（${x.sizeBytes} 字节，${x.reason ?? ''}）`);
    for (const x of r.purged) console.log(`  ✓ 已清理 ${x.key}（${x.sizeBytes} 字节）`);
  }
  if (r.skipped.length) {
    const byReason = new Map<string, number>();
    for (const s of r.skipped) byReason.set(s.reason, (byReason.get(s.reason) ?? 0) + 1);
    console.log(`保护跳过明细：${[...byReason.entries()].map(([k, n]) => `${k}=${n}`).join('、')}`);
  }
  if (r.unavailable) {
    console.error(`✗ 停在半路：附件存储不可用（${r.unavailable}）`);
    process.exitCode = 1;
  }
  if (r.problems.length) {
    for (const p of r.problems) console.error(`✗ ${p.key}（${p.action}）：${p.reason}`);
    process.exitCode = 1;
  }
}

export async function handleBlobGcRestore({ sql, config, args }: DatabaseCommand): Promise<void> {
  const usage = '用法：blob-gc-restore <对象key> --operator <店主账号>';
  const key = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--operator');
  const username = flag(args, 'operator')?.toLowerCase();
  if (!key || !username) throw new Error(usage);
  await prepareDb(sql, config);
  const actor = await ownerOperator(sql, username, '从隔离区拿回库外附件');
  const store = await initBlobStore(config);
  if (!store) throw new Error('没有配置附件存储（YUZU_BLOB_DIR），不能拿回隔离对象');
  const res = await restoreQuarantinedBlob(sql, store, key, { staffId: actor.id });
  console.log(`✓ 已从隔离区拿回：${res.key}（${res.sizeBytes} 字节，文件动作：${res.fileAction}）`);
}

export async function handleBlobGcMode({ sql, config, args }: DatabaseCommand): Promise<void> {
  const usage = '用法：blob-gc-mode <on|off> [--quarantine-days N] [--rollback-days N] --operator <店主账号>';
  const toggle = args[0];
  const username = flag(args, 'operator')?.toLowerCase();
  const qText = flag(args, 'quarantine-days');
  const rText = flag(args, 'rollback-days');
  const quarantineDays = qText === undefined ? undefined : Number(qText);
  const rollbackWindowDays = rText === undefined ? undefined : Number(rText);
  if ((toggle !== 'on' && toggle !== 'off') || !username) throw new Error(usage);
  await prepareDb(sql, config);
  const actor = await ownerOperator(sql, username, '调整库外附件 GC 开关');
  const res = await setBlobGcSettings(
    sql,
    await initBlobStore(config),
    { enabled: toggle === 'on', ...(quarantineDays !== undefined ? { quarantineDays } : {}), ...(rollbackWindowDays !== undefined ? { rollbackWindowDays } : {}) },
    actor.id,
  );
  console.log(
    `✓ 开关 blob_gc：${res.before.enabled ? '开' : '关'}（隔离 ${res.before.quarantineDays} 天 / 回退 ${res.before.rollbackWindowDays} 天）→ ${res.after.enabled ? '开' : '关'}（隔离 ${res.after.quarantineDays} 天 / 回退 ${res.after.rollbackWindowDays} 天）`,
  );
}
