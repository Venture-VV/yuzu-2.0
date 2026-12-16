// 后台「改收费」对话框的草稿（店主 2026-12-15 第 2 批）：输入框里是字，存的时候换成分、整数，再用 @shared/room-fees 的 feePlanProblem 核对。
// 不碰页面，单元用例直接测。
import { centsToInput, parseYuan } from '@shared/money';
import type { RoomCategoriesAdmin, RoomCategory, RoomSource } from '@shared/room-center';
import { feeChoicesOf, roomFeeQuote, type FeeQuote } from '@shared/room-fee-calc';
import { defaultFeePlan, DEFAULT_GRACE_MINUTES, DEFAULT_HOTEL_GRACE_MINUTES, feePlanFits, feePlanProblem, feePlanText, type FeeMode, type RoomFeePlan } from '@shared/room-fees';

export interface FeePlanDraft {
  mode: FeeMode;
  hourPrice: string;
  minHours: string;
  graceMinutes: string;
  autoPackage: boolean;
  nightPrice: string;
  packages: { hours: string; price: string }[];
  openAsk: RoomFeePlan['openAsk'];
  freeForService: boolean;
  corkage: boolean;
  capacityBlock: boolean;
}

/** 已有的方案（或按房间种类的初始值）摊成草稿 */
export function draftOf(plan: RoomFeePlan | null, source: RoomSource): FeePlanDraft {
  const p = plan ?? defaultFeePlan(source);
  return {
    mode: p.mode,
    hourPrice: p.hourPrice === null ? '' : centsToInput(p.hourPrice),
    minHours: String(p.minHours),
    graceMinutes: String(p.graceMinutes),
    autoPackage: p.autoPackage,
    nightPrice: p.nightPrice === null ? '' : centsToInput(p.nightPrice),
    packages: p.packages.map((x) => ({ hours: String(x.hours), price: centsToInput(x.price) })),
    openAsk: p.openAsk,
    freeForService: p.freeForService,
    corkage: p.corkage,
    capacityBlock: p.capacityBlock,
  };
}

/** 换收费方式：起开、宽限还是初始值的，换成新方式的初始值（按小时起开 2 小时、整点后 10 分钟；客房钟点宽限 15 分钟） */
export function switchMode(d: FeePlanDraft, mode: FeeMode): FeePlanDraft {
  const grace =
    mode === 'hotel' && d.graceMinutes === String(DEFAULT_GRACE_MINUTES)
      ? String(DEFAULT_HOTEL_GRACE_MINUTES)
      : (mode === 'hourly' || mode === 'package') && d.graceMinutes === String(DEFAULT_HOTEL_GRACE_MINUTES)
        ? String(DEFAULT_GRACE_MINUTES)
        : d.graceMinutes;
  return { ...d, mode, graceMinutes: grace, minHours: mode === 'hourly' && d.minHours === '0' ? '2' : d.minHours };
}

const WHOLE = /^\d{1,3}$/;

/** 草稿换成要存的方案；填得不对返回哪里不对 */
export function planOfDraft(d: FeePlanDraft, source: RoomSource): RoomFeePlan | string {
  const whole = (text: string, label: string): number | string => (WHOLE.test(text.trim()) ? Number(text.trim()) : `${label}填整数`);
  const money = (text: string, label: string): number | string => {
    const cents = parseYuan(text);
    return cents === null ? `${label}填金额，例如 88 或 99.5` : cents;
  };
  const hourly = d.mode === 'hourly';
  const hotel = d.mode === 'hotel';
  const hourPrice = hourly ? money(d.hourPrice, '每小时价') : null;
  if (typeof hourPrice === 'string') return hourPrice;
  const nightPrice = hotel ? money(d.nightPrice, '过夜价') : null;
  if (typeof nightPrice === 'string') return nightPrice;
  const minHours = hourly ? whole(d.minHours, '起开时长') : 0;
  if (typeof minHours === 'string') return minHours;
  const graceMinutes = d.mode !== 'none' ? whole(d.graceMinutes, '不加收的分钟数') : DEFAULT_GRACE_MINUTES;
  if (typeof graceMinutes === 'string') return graceMinutes;
  const packages: RoomFeePlan['packages'] = [];
  if (d.mode !== 'none') {
    for (const [i, row] of d.packages.entries()) {
      const hours = whole(row.hours, `第 ${i + 1} 档的小时数`);
      if (typeof hours === 'string') return hours;
      const price = money(row.price, `第 ${i + 1} 档的价格`);
      if (typeof price === 'string') return price;
      packages.push({ hours, price });
    }
  }
  const plan: RoomFeePlan = {
    mode: d.mode,
    hourPrice,
    minHours,
    graceMinutes,
    autoPackage: hourly && d.autoPackage,
    nightPrice,
    // 与服务端一样按小时数排好再核对（几档填的先后不要紧）
    packages: packages.sort((a, b) => a.hours - b.hours),
    openAsk: d.openAsk,
    freeForService: d.freeForService,
    corkage: d.corkage,
    capacityBlock: d.capacityBlock,
  };
  return feePlanProblem(plan, source) ?? plan;
}

// ───────────── 价格总览 ─────────────

export interface PriceRow {
  category: RoomCategory;
  /** 房号（客房的房间不在空间清单里，只有间数） */
  rooms: string[];
  roomCount: number;
}

/** 在用的房型按板块（康美养生在前）、排序排好，每个带上房间 */
export function priceRows(d: RoomCategoriesAdmin): PriceRow[] {
  const placement = new Map(d.placement.map((p) => [p.id, p]));
  const deptRank = (c: RoomCategory) => (placement.get(c.id)?.home === 'leisure' ? 1 : 0);
  return d.categories
    .filter((c) => c.active)
    .sort((a, b) => deptRank(a) - deptRank(b) || a.sortOrder - b.sortOrder || a.id - b.id)
    .map((c) => {
      const rooms = c.source === 'hotel' ? [] : d.spaces.filter((s) => s.categoryId === c.id).map((s) => s.code);
      return { category: c, rooms, roomCount: c.source === 'hotel' ? (placement.get(c.id)?.rooms ?? 0) : rooms.length };
    });
}

/** 价格总览、房型详情里「收费」那一格：没设的「未定价」；改了种类、收费方式对不上的照写并提醒去改（都标红） */
export function feeCell(plan: RoomFeePlan | undefined, source: RoomSource): { text: string; warn: boolean } {
  if (!plan) return { text: '未定价', warn: true };
  if (!feePlanFits(plan, source)) return { text: `${feePlanText(plan)}（种类改过，收费方式对不上，请改收费）`, warn: true };
  return { text: feePlanText(plan), warn: false };
}

const TRY_WHOLE = /^\d{1,4}$/;

/** 价格总览「试算房费」（第 3 批 3a）：用了 hours 小时 minutes 分；填得不对、算不了返回原因 */
export function tryFee(category: Pick<RoomCategory, 'name'>, plan: RoomFeePlan, hours: string, minutes: string, choiceValue: string): FeeQuote | string {
  const h = hours.trim() === '' ? 0 : TRY_WHOLE.test(hours.trim()) ? Number(hours.trim()) : NaN;
  const m = minutes.trim() === '' ? 0 : TRY_WHOLE.test(minutes.trim()) ? Number(minutes.trim()) : NaN;
  if (Number.isNaN(h) || Number.isNaN(m) || m > 59) return '用时填整数：几小时、几分（0–59）';
  const options = feeChoicesOf(plan);
  const choice = (options.find((o) => o.value === choiceValue) ?? options[0])?.choice ?? null;
  return roomFeeQuote([{ startMs: 0, plan, room: category.name }], (h * 60 + m) * 60_000, choice);
}
