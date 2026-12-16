// 房型的收费方案（店主 2026-12-15，docs/ROOM_BILLING_1215.md 第 3.2 节，迁移 688）：每个房型一份，后台「房间 → 房型与房价」里设。
// 第 2 批只存和展示（价格总览），结账仍走旧的房费设置；第 3 批门店开关「新房费计价」打开后按它算。金额一律整数分。
import { formatYuan, type Cents } from './money';
import type { RoomSource } from './room-center';

export const FEE_MODES = ['none', 'hourly', 'package', 'hotel'] as const;
export type FeeMode = (typeof FEE_MODES)[number];
export const FEE_MODE_LABELS: Record<FeeMode, string> = {
  none: '不收房费',
  hourly: '按小时',
  package: '只卖套餐',
  hotel: '过夜 + 钟点',
};

/** 开房时默认怎么问「开始计费 / 暂不计费」（FJ6） */
export const OPEN_ASKS = ['ask', 'start', 'defer'] as const;
export type OpenAsk = (typeof OPEN_ASKS)[number];
export const OPEN_ASK_LABELS: Record<OpenAsk, string> = {
  ask: '每次问',
  start: '直接开始计费',
  defer: '默认暂不计费',
};

/** 每类房间能选的收费方式（第 3.2 节）：客房只有过夜 + 钟点；休息大厅不收房费；虫洞不收房费（虫洞费照旧按「房间 → 规则」里的收） */
export const FEE_MODES_BY_SOURCE: Record<RoomSource, readonly FeeMode[]> = {
  service: ['none', 'hourly'],
  party: ['hourly', 'package', 'none'],
  hotel: ['hotel'],
  hall: ['none'],
  wormhole: ['none'],
};

/** 单价、套餐价的上限：10 万元（与迁移 688 的约束一致） */
export const MAX_ROOM_FEE: Cents = 10_000_000;
export const MAX_FEE_PACKAGES = 6;
export const MAX_PACKAGE_HOURS = 72;
export const MAX_MIN_HOURS = 24;
export const MAX_GRACE_MINUTES = 59;
/** 按小时的「每个整点后几分钟内不加收」默认 10 分钟；客房钟点宽限默认 15 分钟 */
export const DEFAULT_GRACE_MINUTES = 10;
export const DEFAULT_HOTEL_GRACE_MINUTES = 15;

/** 一档套餐：几小时多少钱 */
export interface FeePackage {
  hours: number;
  price: Cents;
}

/**
 * 开瓶费（FJ26，3d-3）：店主在「价目与套餐 → 消费项目」建「开瓶费·白酒 / 洋酒 / 红酒」，分类写这个；
 * 房型「能挂开瓶费」的房，前台在房态卡片的手牌菜单点「开瓶费」，从这个分类里选酒种与支数挂到手牌（勾上「不收服务费」，结账不算服务费）
 */
export const CORKAGE_CATEGORY = '开瓶费';

export interface RoomFeePlan {
  mode: FeeMode;
  /** 按小时的每小时价；别的方式为 null */
  hourPrice: Cents | null;
  /** 起开几小时（按小时）；0 = 不设 */
  minHours: number;
  /** 按小时：每个整点后几分钟内不加收；只卖套餐：超出选的档几分钟内不升档；客房：钟点宽限 */
  graceMinutes: number;
  /** 按小时累计满套餐价自动改按套餐收（FJ9） */
  autoPackage: boolean;
  /** 客房的过夜价；别的方式为 null */
  nightPrice: Cents | null;
  /** 按小时：满额转的套餐；只卖套餐：几档；客房：钟点套餐。按小时数从少到多 */
  packages: FeePackage[];
  openAsk: OpenAsk;
  /** 为做按摩开的房不计费（FJ4） */
  freeForService: boolean;
  /** 能挂开瓶费（FJ26）：房态卡片的手牌菜单里有「开瓶费」，挂分类是 CORKAGE_CATEGORY 的消费项目 */
  corkage: boolean;
  /** 超人数拦住（FJ34）；不勾只提醒 */
  capacityBlock: boolean;
}

/** 后台看到的一份：带版本号（改时原样带回）与最后改的人 */
export interface RoomFeePlanView extends RoomFeePlan {
  categoryId: number;
  version: number;
  updatedAt: string;
  updatedByName: string | null;
}

/** 新设收费时按房间种类给的初始值（还没存） */
export function defaultFeePlan(source: RoomSource): RoomFeePlan {
  const mode = FEE_MODES_BY_SOURCE[source][0]!;
  return {
    mode,
    hourPrice: null,
    minHours: mode === 'hourly' ? 2 : 0,
    graceMinutes: mode === 'hotel' ? DEFAULT_HOTEL_GRACE_MINUTES : DEFAULT_GRACE_MINUTES,
    autoPackage: false,
    nightPrice: null,
    packages: [],
    openAsk: 'ask',
    freeForService: true,
    corkage: false,
    capacityBlock: false,
  };
}

const priceOk = (cents: Cents | null): cents is Cents => cents !== null && Number.isInteger(cents) && cents >= 1 && cents <= MAX_ROOM_FEE;

/** 几档套餐哪里不对（档数、时长、价钱、从少到多）；没问题返回 null。房型收费与台位的套餐（第 3 批 3d-4）共用 */
export function feePackagesProblem(list: readonly FeePackage[]): string | null {
  if (list.length > MAX_FEE_PACKAGES) return `套餐最多 ${MAX_FEE_PACKAGES} 档`;
  for (const p of list) {
    if (!Number.isInteger(p.hours) || p.hours < 1 || p.hours > MAX_PACKAGE_HOURS) return `套餐时长是 1–${MAX_PACKAGE_HOURS} 小时`;
    if (!priceOk(p.price)) return '套餐价要在 ¥0.01 到 ¥100,000 之间';
  }
  for (let i = 1; i < list.length; i += 1) {
    const [a, b] = [list[i - 1]!, list[i]!];
    if (b.hours <= a.hours) return '套餐按小时数从少到多填，同样的小时数只填一档';
    if (b.price <= a.price) return `${b.hours} 小时的套餐要比 ${a.hours} 小时的贵`;
  }
  return null;
}

/** 这份收费方案哪里不对；没问题返回 null。服务端保存、后台弹窗共用 */
export function feePlanProblem(plan: RoomFeePlan, source: RoomSource): string | null {
  if (!FEE_MODES_BY_SOURCE[source].includes(plan.mode)) {
    return `这类房间的收费只能选${FEE_MODES_BY_SOURCE[source].map((m) => `「${FEE_MODE_LABELS[m]}」`).join('')}`;
  }
  if (!Number.isInteger(plan.minHours) || plan.minHours < 0 || plan.minHours > MAX_MIN_HOURS) return `起开时长是 0–${MAX_MIN_HOURS} 小时`;
  if (!Number.isInteger(plan.graceMinutes) || plan.graceMinutes < 0 || plan.graceMinutes > MAX_GRACE_MINUTES) return `不加收的分钟数是 0–${MAX_GRACE_MINUTES}`;
  const pkg = feePackagesProblem(plan.packages);
  if (pkg) return pkg;
  if (plan.mode !== 'hourly' && plan.hourPrice !== null) return '只有按小时收费填每小时价';
  if (plan.mode !== 'hotel' && plan.nightPrice !== null) return '只有客房填过夜价';
  switch (plan.mode) {
    case 'none':
      if (plan.packages.length > 0) return '不收房费的房型不填套餐';
      if (plan.autoPackage) return '不收房费的房型不用「满额自动转」';
      return null;
    case 'hourly':
      if (!priceOk(plan.hourPrice)) return '请填每小时价（¥0.01 到 ¥100,000）';
      if (plan.autoPackage && plan.packages.length === 0) return '勾了「满额自动转」要填至少一档套餐';
      return null;
    case 'package':
      if (plan.packages.length === 0) return '只卖套餐的房型至少填一档套餐';
      if (plan.minHours !== 0) return '只卖套餐的房型不设起开时长';
      if (plan.autoPackage) return '只卖套餐的房型超时自动升档，不用勾「满额自动转」';
      return null;
    case 'hotel':
      if (!priceOk(plan.nightPrice)) return '请填过夜价（¥0.01 到 ¥100,000）';
      if (plan.minHours !== 0) return '客房不设起开时长';
      if (plan.autoPackage) return '客房钟点超时转过夜，不用勾「满额自动转」';
      return null;
  }
}

/** 房型改了种类以后，原来的收费方式可能这一类选不了了（比如技师服务房改成客房）：价格总览标红，第 3 批按没定价处理 */
export const feePlanFits = (plan: Pick<RoomFeePlan, 'mode'>, source: RoomSource) => FEE_MODES_BY_SOURCE[source].includes(plan.mode);

/** 价格写成短的样子：¥88、¥99.50 */
export const feeYuan = (cents: Cents) => formatYuan(cents).replace(/\.00$/, '');

const packagesText = (list: readonly FeePackage[]) => list.map((p) => `${p.hours} 小时 ${feeYuan(p.price)}`).join(' / ');

/** 价格总览、房型详情里的一行（照运营表的写法，第 3.3 节） */
export function feePlanText(plan: RoomFeePlan): string {
  switch (plan.mode) {
    case 'none':
      return '不收房费';
    case 'hourly': {
      const head = `按小时 ${feeYuan(plan.hourPrice ?? 0)}${plan.minHours > 0 ? `，起开 ${plan.minHours} 小时` : ''}`;
      if (plan.packages.length === 0) return `${head}，不封顶`;
      return `${head}；${packagesText(plan.packages)}${plan.autoPackage ? ' 满额转' : ''}`;
    }
    case 'package':
      return `只卖套餐：${packagesText(plan.packages)}`;
    case 'hotel':
      return `过夜 ${feeYuan(plan.nightPrice ?? 0)}${plan.packages.length > 0 ? `；钟点 ${packagesText(plan.packages)}` : ''}`;
  }
}

/** 收费之外的几样，价格总览「开房规则」那一列 */
export function feePlanRulesText(plan: RoomFeePlan): string {
  const parts: string[] = [];
  if (plan.mode !== 'none') {
    parts.push(OPEN_ASK_LABELS[plan.openAsk]);
    if (plan.mode === 'hourly') parts.push(`整点后 ${plan.graceMinutes} 分钟内不加收`);
    if (plan.mode === 'package') parts.push(`超出选的档 ${plan.graceMinutes} 分钟内不升档`);
    if (plan.mode === 'hotel') parts.push(`钟点宽限 ${plan.graceMinutes} 分钟`);
    if (plan.freeForService) parts.push('做按摩开的房不计费');
  }
  if (plan.corkage) parts.push('能挂开瓶费');
  if (plan.capacityBlock) parts.push('超人数拦住');
  return parts.join('，');
}

// ───────────────────────── 导入导出的四列（第 2 批 2b，docs/ROOM_BILLING_1215.md 第 7 节） ─────────────────────────
// 房型台账多四列：收费方式、收费标准、套餐、能挂开瓶费。文件里写的只管这几样；开房时怎么问、宽限、为做按摩开的房不计费、超人数拦不拦
// 照系统里原来的（没设过的按房间种类的初始值）。按小时写了套餐就是满额转（按小时的房开房时不选套餐，套餐只用来满额转）。

export const FEE_COLUMNS = ['收费方式', '收费标准', '套餐', '能挂开瓶费'] as const;
export type FeeColumn = (typeof FEE_COLUMNS)[number];

/** 文件里那四列写的 */
export interface FeeCells {
  mode: FeeMode;
  hourPrice: Cents | null;
  minHours: number;
  nightPrice: Cents | null;
  packages: FeePackage[];
  corkage: boolean;
}

const MODE_WORDS: Record<string, FeeMode> = {
  不收房费: 'none',
  不收: 'none',
  不收费: 'none',
  免费: 'none',
  按小时: 'hourly',
  按小时收: 'hourly',
  计时: 'hourly',
  只卖套餐: 'package',
  套餐: 'package',
  '过夜+钟点': 'hotel',
  过夜钟点: 'hotel',
  过夜: 'hotel',
  客房: 'hotel',
};
const YES = new Set(['是', '能', '可以', '可', '√', '✓', 'Y', 'YES', '有']);
const NO = new Set(['', '否', '不能', '不', '×', 'X', 'N', 'NO', '无']);

/** 去空格、全角转半角、去掉 ¥ 与「元」，字母大写 */
const squash = (text: string) =>
  text
    .normalize('NFKC')
    .replace(/\s+/g, '')
    .replace(/[¥￥元]/g, '')
    .toUpperCase();
const PRICE = String.raw`(\d{1,6}(?:\.\d{1,2})?)`;
const HOUR = String.raw`(?:H|小时|个小时)`;
const HOURLY_RE = new RegExp(String.raw`^${PRICE}/1?${HOUR}(?:[/,;、，；]?(\d{1,2})${HOUR}起开)?$`);
const NIGHT_RE = new RegExp(String.raw`^${PRICE}(?:/(?:晚|过夜|夜))?$`);
const PACKAGE_RE = new RegExp(String.raw`^${PRICE}/(\d{1,3})${HOUR}$`);
const cents = (text: string) => Math.round(Number(text) * 100);

/**
 * 四列 → 写了什么；四列都空返回 null（这个房型的收费不动）。只认写法，套餐先后、范围这些由 feePlanProblem 在合到原来的方案以后核对
 */
export function parseFeeCells(cells: Record<FeeColumn, string>): { fee: FeeCells | null; errors: string[] } {
  const modeText = squash(cells.收费方式);
  const standard = squash(cells.收费标准);
  const pkgText = cells.套餐.normalize('NFKC').trim();
  const corkText = squash(cells.能挂开瓶费);
  if (!modeText && !standard && !pkgText && !corkText) return { fee: null, errors: [] };
  if (!modeText) return { fee: null, errors: ['写了收费标准、套餐或开瓶费，要先写收费方式（不收房费、按小时、只卖套餐、过夜 + 钟点）'] };
  const mode = MODE_WORDS[modeText];
  if (!mode) return { fee: null, errors: [`收费方式「${cells.收费方式.trim()}」看不懂，写不收房费、按小时、只卖套餐或过夜 + 钟点`] };
  const errors: string[] = [];
  let hourPrice: Cents | null = null;
  let minHours = 0;
  let nightPrice: Cents | null = null;
  if (mode === 'hourly') {
    const m = HOURLY_RE.exec(standard);
    if (!m) errors.push(standard ? `收费标准「${cells.收费标准.trim()}」看不懂，按小时写成 88/1H/2H起开（每小时 88、起开 2 小时）或 88/1H` : '按小时要在收费标准里写每小时价，例如 88/1H/2H起开');
    else {
      hourPrice = cents(m[1]!);
      minHours = m[2] ? Number(m[2]) : 0;
    }
  } else if (mode === 'hotel') {
    const m = NIGHT_RE.exec(standard);
    if (!m) errors.push(standard ? `收费标准「${cells.收费标准.trim()}」看不懂，客房写过夜价，例如 599/晚` : '过夜 + 钟点要在收费标准里写过夜价，例如 599/晚');
    else nightPrice = cents(m[1]!);
  } else if (standard) {
    errors.push(mode === 'package' ? '只卖套餐的几档写在「套餐」里，收费标准空着' : '不收房费的收费标准空着');
  }
  const packages: FeePackage[] = [];
  for (const item of pkgText
    .split(/[、,，;；\n]+/)
    .map(squash)
    .filter(Boolean)) {
    const m = PACKAGE_RE.exec(item);
    if (!m) errors.push(`套餐「${item}」看不懂，写成 699/12H（12 小时 699），几档用顿号隔开`);
    else packages.push({ hours: Number(m[2]), price: cents(m[1]!) });
  }
  if (mode === 'none' && packages.length) errors.push('不收房费的套餐空着');
  let corkage = false;
  if (YES.has(corkText)) corkage = true;
  else if (!NO.has(corkText)) errors.push(`能挂开瓶费「${cells.能挂开瓶费.trim()}」看不懂，写「是」或空着`);
  if (errors.length) return { fee: null, errors };
  return { fee: { mode, hourPrice, minHours, nightPrice, packages: packages.sort((a, b) => a.hours - b.hours), corkage }, errors: [] };
}

/** 文件里写的合到原来的方案上（没设过的用按房间种类的初始值）：只换四列管的几样 */
export function withFeeCells(base: RoomFeePlan, fee: FeeCells): RoomFeePlan {
  return {
    ...base,
    mode: fee.mode,
    hourPrice: fee.hourPrice,
    minHours: fee.minHours,
    nightPrice: fee.nightPrice,
    packages: fee.packages,
    corkage: fee.corkage,
    autoPackage: fee.mode === 'hourly' && fee.packages.length > 0,
    graceMinutes: base.mode === fee.mode ? base.graceMinutes : fee.mode === 'hotel' ? DEFAULT_HOTEL_GRACE_MINUTES : DEFAULT_GRACE_MINUTES,
  };
}

/** 两份方案存的一样不一样（导入时判断这个房型的收费要不要改） */
export function sameFeePlan(a: RoomFeePlan, b: RoomFeePlan): boolean {
  const keys: (keyof RoomFeePlan)[] = ['mode', 'hourPrice', 'minHours', 'graceMinutes', 'autoPackage', 'nightPrice', 'openAsk', 'freeForService', 'corkage', 'capacityBlock'];
  return keys.every((k) => a[k] === b[k]) && a.packages.length === b.packages.length && a.packages.every((p, i) => p.hours === b.packages[i]!.hours && p.price === b.packages[i]!.price);
}

const plainYuan = (c: Cents) => (c % 100 === 0 ? String(c / 100) : (c / 100).toFixed(2));

/** 导出时这四列写什么（再导回来不变） */
export function feeCellsOf(plan: RoomFeePlan): Record<FeeColumn, string> {
  const standard =
    plan.mode === 'hourly' && plan.hourPrice !== null
      ? `${plainYuan(plan.hourPrice)}/1H${plan.minHours > 0 ? `/${plan.minHours}H起开` : ''}`
      : plan.mode === 'hotel' && plan.nightPrice !== null
        ? `${plainYuan(plan.nightPrice)}/晚`
        : '';
  return {
    收费方式: FEE_MODE_LABELS[plan.mode],
    收费标准: standard,
    套餐: plan.packages.map((p) => `${plainYuan(p.price)}/${p.hours}H`).join('、'),
    能挂开瓶费: plan.corkage ? '是' : '',
  };
}
