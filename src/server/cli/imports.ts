import { importOpeningCountCards, OPENING_COUNT_CARD_HEADER, parseOpeningCountCardsCsv } from '../modules/count-cards';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { ZONE_LABELS } from '@shared/frontdesk';
import { parseHandTagCsv, parseHandTagTable } from '@shared/hand-tag-import';
import { formatYuan, parseYuan } from '@shared/money';
import { ORG_DEPARTMENTS } from '@shared/positions';
import { decodeImportFile, encodingNote } from '@shared/text-decode';
import { importDevices, importPreview } from '../modules/devices';
import { catalogImportPreview, importCatalog } from '../modules/benefits';
import { applyLegacyImport, fileMeta, LegacyParseError, parseLegacyWorkbook, previewLegacyImport, voidLegacyImport } from '../modules/legacy';
import { applyCostCardImport, CostImportParseError, costImportReport, importBoardArg, previewCostCardImport, readCostCardBook } from '../modules/cost-card-import/index';
import { legacySampleFiles } from '../modules/legacy/samples';
import { LEGACY_SOURCE_LABELS, type LegacyAudit } from '@shared/legacy';
import { importTechnicians } from '../modules/technician-import';
import { parseGradeMap, parseTechnicianTable } from '@shared/technician-import';
import { csvToTable } from '@shared/csv-read';
import { TECH_GRADE_LABELS, type TechGrade } from '@shared/technicians';
import { readXlsx, XlsxReadError } from '../lib/xlsx-read';
import { STORE_HAND_TAGS_CSV } from '../demo/hand-tags-2026-10-27';
import { importHandTags } from '../modules/frontdesk/tags';
import { applyOpeningImport, previewOpeningImport } from '../modules/opening';
import { importMemberHistory, previewMemberHistory } from '../modules/member-history';
import { describeHistoryAmount, MEMBER_HISTORY_KIND_LABELS } from '@shared/member-history';
import { flag } from './arguments';
import type { DatabaseCommand } from './database';
import { prepareDb, ownerOperator } from './prepare';

/** --control 人数,本金,赠金,累计充值（金额单位元），例如 1234,567890.12,12345,987654 */
function parseControl(text: string | undefined) {
  if (text === undefined) return null;
  const parts = text.split(/[,，]/).map((p) => p.trim());
  const count = Number(parts[0]);
  const amounts = parts.slice(1).map((p) => parseYuan(p.replace(/[¥￥元\s]/g, '')));
  if (parts.length !== 4 || !Number.isInteger(count) || count < 0 || amounts.some((a) => a === null || a < 0)) {
    throw new Error('--control 应为「人数,本金,赠金,累计充值」（金额单位元），例如 --control 1234,567890.12,12345,987654');
  }
  return { count, principal: amounts[0]!, bonus: amounts[1]!, legacyRecharged: amounts[2]! };
}

/** 导入用的表格：.xlsx 取第一张工作表，其余按 CSV 读；返回每行的单元格文字 */
async function readTableFile(file: string): Promise<string[][]> {
  if (/\.xlsx$/i.test(file)) {
    const book = readXlsx(await readFile(file));
    const sheet = book.sheets[0];
    if (!sheet) throw new Error('表格里没有工作表');
    const last = Math.max(0, ...sheet.rows.keys());
    const out: string[][] = [];
    for (let r = 1; r <= last; r += 1) {
      const cells = sheet.rows.get(r);
      const width = cells ? Math.max(0, ...cells.keys()) + 1 : 0;
      out.push(Array.from({ length: width }, (_, c) => cells?.get(c)?.value ?? ''));
    }
    return out;
  }
  // 引号没有配对的整份拒绝（Codex 审查：不能只导前半段还报成功）
  return csvToTable(await readImportFile(file));
}

/** 自动识别 UTF-8 或 GBK，遇到乱码直接报错。 */
async function readImportFile(file: string): Promise<string> {
  const { text, encoding } = decodeImportFile(new Uint8Array(await readFile(file)));
  if (encoding !== 'UTF-8') console.log(`· ${encodingNote(encoding)}`);
  return text;
}

function printLegacyAudit(a: LegacyAudit) {
  console.log('\n一、总览');
  for (const o of a.overview) console.log(`  ${o.label}：${o.rows} 行，${o.period}，${o.amountText}；${o.problems}`);
  console.log('二、三套账之间的差额');
  for (const c of a.crossChecks) console.log(`  ${c.title}：${c.detail}`);
  if (a.daily) {
    console.log(`三、每日平账：${a.daily.days.length} 个付款日里 ${a.daily.unbalanced} 天不平（${a.daily.tail} 天尾差不到 1 元）；${a.daily.zeroAdvanceWithSpend.length} 天打款为 0 但当天有支出`);
    const top = [...a.daily.days]
      .filter((d) => d.state === 'unbalanced')
      .sort((x, y) => Math.abs(y.diffCents) - Math.abs(x.diffCents))
      .slice(0, 5);
    if (top.length) console.log(`  差额最大：${top.map((d) => `${d.date} ${d.diffCents > 0 ? '+' : ''}${formatYuan(d.diffCents)}`).join('、')}`);
  }
  console.log('四、字段与口径问题');
  for (const f of a.fieldIssues) console.log(`  ${f.title}：${f.detail}`);
  console.log('五、12 条规则在旧账上');
  for (const r of a.rules) console.log(`  ${r.no}. ${r.title}：${r.result}`);
}

export async function handleImportDevices({ sql, config, args }: DatabaseCommand): Promise<void> {
  if (!args.includes('--quote')) throw new Error('用法：import-devices --quote [--apply]（按需求文档里的采购清单登记设备，默认只预览）');
  await prepareDb(sql, config);
  const preview = await importPreview(sql);
  console.log(`采购清单共 ${preview.total} 台：会新建 ${preview.create.length} 台，编号已有、跳过 ${preview.skipped.length} 台`);
  for (const d of preview.create.slice(0, 200)) console.log(`  ${d.code}  ${d.name}（${d.area}）`);
  if (!args.includes('--apply')) {
    console.log('以上为预览，没有写入。确认无误后加 --apply 执行导入（真实门店数据，门店环境须店主同意）；IP、端口、所属终端由现场在后台「设备」填。');
    return;
  }
  const r = await importDevices(sql, null);
  console.log(`✓ 已导入：新建 ${r.created} 台，跳过 ${r.skipped} 台。`);
}

export async function handleImportHandTags({ sql, config, args }: DatabaseCommand): Promise<void> {
  const storeList = args.includes('--store-list');
  const file = args.find((a) => !a.startsWith('--'));
  if (!storeList && !file) throw new Error('用法：import-hand-tags <清单.csv> | --store-list [--apply] [--deactivate-missing]');
  await prepareDb(sql, config);
  // 8.1.35：.xlsx 也认（福田旧系统的「手牌管理导入模板」，带手牌 ID 芯片号）
  const parsed = storeList ? parseHandTagCsv(STORE_HAND_TAGS_CSV) : /\.xlsx$/i.test(file!) ? parseHandTagTable(await readTableFile(file!)) : parseHandTagCsv(await readImportFile(file!));
  if (parsed.errors.length) {
    for (const e of parsed.errors.slice(0, 20)) console.log(`✗ 第 ${e.line} 行：${e.message}`);
    throw new Error(`清单有 ${parsed.errors.length} 处需要修改，未导入`);
  }
  const apply = args.includes('--apply');
  const report = await importHandTags(sql, { rows: parsed.rows, deactivateMissing: args.includes('--deactivate-missing'), dryRun: !apply }, { staffId: null, via: 'cli' });
  console.log(`清单共 ${report.total} 个柜号：`);
  for (const g of report.groups) {
    console.log(`  ${ZONE_LABELS[g.zone].title} ${g.kind === 'vip' ? `VIP 第 ${g.vipLevel} 级` : `普通柜 ${g.area || ''} 区`}：${g.count}`);
  }
  console.log(`新建 ${report.created} · 更新 ${report.updated} · 未变 ${report.unchanged} · 停用清单外 ${report.deactivated}`);
  for (const b of report.blocked) console.log(`  未改动 ${b.code}：${b.reason}`);
  console.log(apply ? '✓ 已导入。' : '以上为预览，没有写入。确认无误后加 --apply 执行导入。');
}

export async function handleImportTechnicians({ sql, config, args }: DatabaseCommand): Promise<void> {
  // 8.1.35 福田迁移第二批（docs/FUTIAN_MIGRATION.md 第 2.4 节）：旧系统「技师导入模板」（xlsx 或 csv），配 --store 导到那家店
  const file = args.find((a, i) => !a.startsWith('--') && !['--skip-group', '--grade-map'].includes(args[i - 1] ?? ''));
  if (!file) throw new Error('用法：import-technicians <技师导入模板.xlsx|csv> [--store 门店代码] [--grade-map 一星=专业,五星=资深] [--skip-group 测试组,培训组] [--skip-invalid] [--apply]');
  await prepareDb(sql, config);
  const gradeMap = parseGradeMap(flag(args, 'grade-map') ?? '');
  if (typeof gradeMap === 'string') throw new Error(gradeMap);
  const parsed = parseTechnicianTable(await readTableFile(file), { gradeMap });
  for (const e of parsed.errors.slice(0, 50)) console.log(`✗ 第 ${e.line} 行：${e.message}`);
  if (parsed.errors.length > 50) console.log(`  ……另有 ${parsed.errors.length - 50} 处`);
  if (parsed.errors.length && !args.includes('--skip-invalid')) throw new Error(`有 ${parsed.errors.length} 行要改，整批没有导入（改好后重新预览；或加 --skip-invalid 只导没问题的）`);
  const apply = args.includes('--apply');
  const r = await importTechnicians(sql, parsed.rows, { apply, staffId: null, skipGroups: (flag(args, 'skip-group') ?? '').split(/[,，]/) });
  console.log(
    `表里 ${r.total} 位（问题行另计 ${parsed.errors.length}）：新建 ${r.created} 位（${
      Object.entries(r.byGrade)
        .map(([g, n]) => `${TECH_GRADE_LABELS[g as TechGrade]} ${n}`)
        .join('、') || '无'
    }），技师号已有跳过 ${r.existing.length} 位，按组别跳过 ${r.skippedByGroup} 位`,
  );
  if (r.groupsCreated.length) console.log(`新建分组 ${r.groupsCreated.length} 个：${r.groupsCreated.join('、')}`);
  if (r.groupsReactivated.length) console.log(`重新启用停用了的分组 ${r.groupsReactivated.length} 个：${r.groupsReactivated.join('、')}`);
  console.log(apply ? '✓ 已导入，记了审计。' : '以上为预览，没有写入。确认无误后加 --apply（真实门店数据，门店环境须店主同意）。');
}

export async function handleImportOpening({ sql, config, args }: DatabaseCommand): Promise<void> {
  const file = args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
  const username = flag(args, 'operator')?.toLowerCase();
  if (!file || !username) {
    throw new Error('用法：import-opening <余额.csv> --operator <店主账号> [--control 人数,本金,赠金,累计充值] [--exclude <排除清单.csv>] [--source EBC] [--note 备注] [--apply]');
  }
  await prepareDb(sql, config);
  const [actor] = await sql<{ id: number; username: string; displayName: string; role: string; active: boolean }[]>`
    SELECT id, username, display_name, role, active FROM staff WHERE username = ${username}`;
  if (!actor || !actor.active) throw new Error(`账号「${username}」不存在或已停用`);
  if (actor.role !== 'owner') throw new Error('期初导入只能由店主账号经办');
  const csv = await readImportFile(file);
  const excludeFile = flag(args, 'exclude');
  const body = {
    source: flag(args, 'source') ?? 'EBC',
    fileName: basename(file),
    note: flag(args, 'note') ?? '',
    csv,
    control: parseControl(flag(args, 'control')),
    excludedCsv: excludeFile ? await readImportFile(excludeFile) : '',
  };
  const deps = { sql, config };
  const preview = await previewOpeningImport(deps, body);
  console.log(`文件共 ${preview.total} 位会员：新建档案 ${preview.createCount} · 匹配已有会员 ${preview.matchCount} · 余额为 0 只建档 ${preview.zeroCount}`);
  console.log(`期初本金 ${formatYuan(preview.principalTotal)} · 期初赠金 ${formatYuan(preview.bonusTotal)} · 旧系统累计充值 ${formatYuan(preview.legacyRechargedTotal)}`);
  if (preview.control) {
    const { expected: e, excluded: x } = preview.control;
    console.log(`EBC 控制总数：${e.count} 位 · 本金 ${formatYuan(e.principal)} · 赠金 ${formatYuan(e.bonus)} · 累计充值 ${formatYuan(e.legacyRecharged)}`);
    if (x.count) console.log(`排除清单：${x.count} 位 · 本金 ${formatYuan(x.principal)} · 赠金 ${formatYuan(x.bonus)} · 累计充值 ${formatYuan(x.legacyRecharged)}`);
    for (const m of preview.control.mismatches) console.log(`✗ ${m}`);
    console.log(preview.control.ok ? '✓ 导入 + 排除 = 控制总数，四项一致' : '✗ 与控制总数不一致：不能导入');
    if (!preview.control.ok) process.exitCode = 1;
  } else {
    console.log('· 没有给 EBC 控制总数（--control 人数,本金,赠金,累计充值），没有比对；正式环境导入时必须给');
  }
  if (preview.errors.length) {
    for (const e of preview.errors.slice(0, 30)) console.log(`✗ 第 ${e.line} 行：${e.message}`);
    throw new Error(`有 ${preview.errors.length} 处需要修改，未导入`);
  }
  if (!args.includes('--apply')) {
    console.log('以上为预览，没有写入。确认无误后加 --apply 执行导入。');
    return;
  }
  const report = await applyOpeningImport(
    deps,
    { ...body, clientKey: randomUUID() },
    { actor: { id: actor.id, username: actor.username, displayName: actor.displayName, role: 'owner', duties: [], mustChangePassword: false } },
    { via: 'cli' },
  );
  console.log(`✓ 已导入，批次 ${report.importNo}：${report.total} 位会员，本金 ${formatYuan(report.principalTotal)}，赠金 ${formatYuan(report.bonusTotal)}。`);
  console.log('请运行 check 核对：期初 + 本日变动 = 期末。');
}

export async function handleImportMemberHistory({ sql, config, args }: DatabaseCommand): Promise<void> {
  // 旧 EBC 逐笔流水只读导入（v0.7.28 ⑩）：默认只预览，加 --apply 才写入（真实业务数据，门店环境须店主同意）
  const file = args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
  const username = flag(args, 'operator')?.toLowerCase();
  if (!file || !username) throw new Error('用法：import-member-history <流水.csv> --operator <店主账号> [--source EBC] [--note 备注] [--apply]');
  await prepareDb(sql, config);
  const [actor] = await sql<{ id: number; username: string; displayName: string; role: string; active: boolean }[]>`
    SELECT id, username, display_name, role, active FROM staff WHERE username = ${username}`;
  if (!actor || !actor.active) throw new Error(`账号「${username}」不存在或已停用`);
  if (actor.role !== 'owner') throw new Error('旧系统流水导入只能由店主账号经办');
  const body = { source: flag(args, 'source') ?? 'EBC', fileName: basename(file), note: flag(args, 'note') ?? '', csv: await readImportFile(file) };
  const deps = { sql, config };
  const p = await previewMemberHistory(deps, body);
  console.log(`文件共 ${p.totalRows} 行：认出会员 ${p.matchedRows} 行（${p.memberCount} 位会员；按旧卡号 ${p.byLegacyNo}、按手机号 ${p.byPhone}）· 认不出会员 ${p.unmatched.count} 行（不导入）`);
  if (p.firstAt)
    console.log(
      `时间从 ${p.firstAt.slice(0, 10)} 到 ${p.lastAt!.slice(0, 10)}；${p.byKind.map((k) => `${MEMBER_HISTORY_KIND_LABELS[k.kind]} ${k.count} 笔 ${describeHistoryAmount(k.amount)}`).join('，')}`,
    );
  for (const u of p.unmatched.lines.slice(0, 20)) console.log(`· 第 ${u.line} 行认不出会员（手机号 ${u.phone || '—'}，旧卡号 ${u.legacyNo || '—'}）`);
  if (p.duplicateOf) console.log(`✗ 这份文件已经导入过（批次 ${p.duplicateOf}），要重新导入请先在页面上作废那一批`);
  if (p.errors.length) {
    for (const e of p.errors.slice(0, 30)) console.log(`✗ 第 ${e.line} 行：${e.message}`);
    throw new Error(`有 ${p.errors.length} 行格式不对，未导入`);
  }
  if (p.duplicateOf) throw new Error('同一份文件不能重复导入');
  if (!args.includes('--apply')) {
    console.log('以上为预览，没有写入。确认无误后加 --apply 执行导入（只读，不进正式账）。');
    return;
  }
  const report = await importMemberHistory(
    deps,
    { ...body, clientKey: randomUUID() },
    { actor: { id: actor.id, username: actor.username, displayName: actor.displayName, role: 'owner', duties: [], mustChangePassword: false } },
  );
  console.log(`✓ 已导入，批次 ${report.importNo}：${report.matchedRows} 行、${report.memberCount} 位会员；会员详情「旧系统流水」里看。`);
}

export async function handleImportCostCards({ sql, config, args }: DatabaseCommand): Promise<void> {
  const file = args.find((a, i) => !a.startsWith('--') && !['--operator', '--dept', '--board'].includes(args[i - 1] ?? ''));
  const username = flag(args, 'operator')?.toLowerCase();
  if (!file || !username) throw new Error('用法：import-cost-cards <成本卡.xlsx> --operator <店主账号> [--board dining] [--dept kitchen] [--apply]');
  const dept = flag(args, 'dept') ?? 'kitchen';
  if (!ORG_DEPARTMENTS.some((d) => d.key === dept)) throw new Error(`没有「${dept}」这个部门（--dept 写部门代码，如 kitchen 出品部、dining 餐饮部）`);
  const costBoard = importBoardArg(flag(args, 'board'));
  await prepareDb(sql, config);
  const actor = await ownerOperator(sql, username, '成本卡导入');
  const buf = await readFile(file);
  const meta = fileMeta(basename(file), buf);
  let raw;
  try {
    raw = readCostCardBook(buf);
  } catch (e) {
    if (e instanceof CostImportParseError || e instanceof XlsxReadError) throw new Error(`✗ ${e.message}`);
    throw e;
  }
  console.log(`文件：${meta.fileName}（${(meta.bytes / 1024).toFixed(0)} KB，摘要 ${meta.sha256.slice(0, 12)}）`);
  const preview = await previewCostCardImport(sql, raw, dept, meta.sha256, costBoard);
  for (const line of costImportReport(preview)) console.log(line);
  if (preview.plan.errors.length) throw new Error('✗ 表里有上面这几处不对，没有写入。');
  if (!args.includes('--apply')) {
    console.log('\n以上是预览，没有写入。核对无误后加 --apply 写入（真实业务数据，门店环境须店主同意）。');
    return;
  }
  // 表里有一处不对、整份不写时抛的错，由 main() 打印原因
  const r = await applyCostCardImport({ sql, config }, raw, { operatorId: actor.id, board: costBoard, dept, fileName: meta.fileName, sha256: meta.sha256 });
  console.log(
    `✓ 已导入（导入记录 ${r.id}）：新建原料 ${r.itemsCreated} 样（沿用已有 ${r.itemsReused} 样）；快捷成本卡新建 ${r.quicksCreated} 张、换成新卡 ${r.quicksReplaced} 张、没变跳过 ${r.quicksSame} 张。在 ERP「供应链 → 成本卡 → 我要建单」的「快捷成本卡」里看。`,
  );
}

export async function handleImportLegacy({ sql, config, args }: DatabaseCommand): Promise<void> {
  const file = args.find((a, i) => !a.startsWith('--') && !['--operator', '--replace'].includes(args[i - 1] ?? ''));
  const username = flag(args, 'operator')?.toLowerCase();
  if (!file || !username) throw new Error('用法：import-legacy <文件.xlsx> --operator <店主账号> [--apply] [--replace 原因]');
  await prepareDb(sql, config);
  const actor = await ownerOperator(sql, username, '旧账导入');
  const buf = await readFile(file);
  let parsed;
  try {
    parsed = parseLegacyWorkbook(buf);
  } catch (e) {
    if (e instanceof LegacyParseError) throw new Error(`✗ ${e.message}`);
    throw e;
  }
  const meta = fileMeta(basename(file), buf);
  const { audit, existing } = await previewLegacyImport(sql, parsed, meta);
  console.log(`文件：${meta.fileName}（${(meta.bytes / 1024).toFixed(0)} KB，摘要 ${meta.sha256.slice(0, 12)}）`);
  console.log(
    `认出是「${LEGACY_SOURCE_LABELS[parsed.source]}」：${parsed.sheets.map((s) => `「${s.name}」${s.rows} 行`).join('、')}${parsed.images.size ? `；单元格图 ${parsed.images.size} 张` : ''}`,
  );
  for (const w of parsed.warnings) console.log(`· ${w}`);
  for (const [k, v] of Object.entries(parsed.fileTotals)) console.log(`· 表里自带的合计「${k}」：${formatYuan(v)}`);
  printLegacyAudit(audit);
  if (existing)
    console.log(
      existing.sha256 === meta.sha256 ? '· 同一个文件已经导入过（再导入直接返回原来那次）' : `· 这份表已经导入过（第 ${existing.id} 次导入：${existing.fileName}）；换成这个文件要加 --replace "原因"`,
    );
  if (!args.includes('--apply')) {
    console.log('\n以上是预览，没有写入。核对无误后加 --apply 写进只读表（不进正式账）。');
    return;
  }
  const r = await applyLegacyImport(sql, parsed, meta, { operatorId: actor.id, replaceReason: flag(args, 'replace') ?? null });
  console.log(
    r.replayed
      ? `同一个文件已经导入过：第 ${r.importId} 次导入，没有重复写入。`
      : `已写入只读表：第 ${r.importId} 次导入${r.voidedId ? `（第 ${r.voidedId} 次导入已作废）` : ''}。在 ERP「费用与备用金 → 旧账对照」查看。`,
  );
}

export async function handleVoidLegacyImport({ sql, args }: DatabaseCommand): Promise<void> {
  const id = Number(args[0]);
  const username = flag(args, 'operator')?.toLowerCase();
  const reason = flag(args, 'reason');
  if (!Number.isInteger(id) || id <= 0 || !username || !reason) throw new Error('用法：void-legacy-import <导入编号> --operator <店主账号> --reason <原因>');
  const actor = await ownerOperator(sql, username, '作废旧账导入');
  await voidLegacyImport(sql, id, reason, actor.id);
  console.log(`已作废第 ${id} 次旧账导入。`);
}

export async function handleLegacySamples({ args }: DatabaseCommand): Promise<void> {
  const dir = args[0];
  if (!dir) throw new Error('用法：legacy-samples <目录>');
  await mkdir(dir, { recursive: true });
  for (const f of legacySampleFiles()) {
    await writeFile(join(dir, f.name), f.data);
    console.log(`已写出 ${join(dir, f.name)}`);
  }
  console.log('这四份是合成样例（内容是编的），导入后的核验结果见 src/server/demo/legacy-expected.json');
}

export async function handleImportCountCards({ sql, config, args }: DatabaseCommand): Promise<void> {
  const file = args.find((a, i) => !a.startsWith('--') && !['--operator', '--batch'].includes(args[i - 1] ?? ''));
  const username = flag(args, 'operator')?.toLowerCase();
  if (!file || !username) throw new Error('用法：import-count-cards <旧次卡.csv> --operator <店主账号> [--batch 批次备注] [--apply]');
  await prepareDb(sql, config);
  const actor = await ownerOperator(sql, username, '旧次卡期初导入');
  const parsed = parseOpeningCountCardsCsv(await readImportFile(file));
  for (const e of parsed.errors.slice(0, 30)) console.log(`✗ 第 ${e.line} 行：${e.message}`);
  if (parsed.errors.length) throw new Error(`有 ${parsed.errors.length} 处格式不对，未导入（表头：${OPENING_COUNT_CARD_HEADER.join('、')}）`);
  const apply = args.includes('--apply');
  const r = await importOpeningCountCards({ sql, config }, parsed.rows, { operatorId: actor.id, apply, batch: flag(args, 'batch') ?? basename(file) });
  for (const row of r.rows) console.log(`${row.ok ? '✓' : '✗'} 第 ${row.line} 行 ${row.memberName ?? '（找不到会员）'} · ${row.name} · 剩 ${row.remaining} 次${row.problem ? `：${row.problem}` : ''}`);
  if (r.bad) throw new Error(`有 ${r.bad} 行不对，整批没有写入；改好后重新预览`);
  console.log(apply ? `✓ 已导入 ${r.ok} 张旧次卡（只记次数，不是收款）。请运行 check 核对。` : `以上为预览（${r.ok} 张），没有写入。确认无误后加 --apply 执行导入（门店环境须店主同意）。`);
}

export async function handleImportBenefits({ sql, config, args }: DatabaseCommand): Promise<void> {
  if (!args.includes('--quote')) throw new Error('用法：import-benefits --quote [--apply]（导入本店权益清单，默认只预览）');
  await prepareDb(sql, config);
  const preview = await catalogImportPreview(sql);
  console.log(`本店权益清单共 ${preview.total} 项：会新建 ${preview.create.length} 项（草稿，文档写明暂缓的为暂缓），编号已有、跳过 ${preview.skipped.length} 项`);
  for (const e of preview.create) console.log(`  ${e.code}  ${e.name}（${e.startDefault ?? e.start}）${e.status === 'paused' ? '  暂缓' : ''}`);
  if (!args.includes('--apply')) {
    console.log('以上为预览，没有写入。确认无误后加 --apply 执行导入（门店环境须店主同意）；导入后在后台「会员权益」逐项改好、发布。');
    return;
  }
  const r = await importCatalog(sql, null);
  console.log(`✓ 已导入：新建 ${r.created} 项，跳过 ${r.skipped} 项。`);
}
