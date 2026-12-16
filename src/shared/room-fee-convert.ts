// 旧设置换算成房型收费（店主 2026-12-15，docs/ROOM_BILLING_1215.md 第 8 节「旧数据怎么过渡」、FJ47）：
// 现在一间房的房费由四处旧设置定——价目表「房间价格」、按业态的房费、价目表「轰趴房」的档与开单即占用的计费、客房房型价。
// 这里按房型把它的房间现在怎么收列出来，能原样换成收费方案的换好；换的时候改了什么一条一条写出来；换不了的写原因，不猜。
// 服务端算预览（room-fee-convert.ts 读旧设置），店主在价格总览里勾选、确认后才写进房型。纯函数，金额一律整数分。

import type { Cents } from './money';
import { catalogPriceText } from './room-center-1211';
import type { RoomSource } from './room-center';
import { MAX_GRACE_MINUTES, MAX_MIN_HOURS, MAX_PACKAGE_HOURS, DEFAULT_HOTEL_GRACE_MINUTES, defaultFeePlan, feePlanProblem, feeYuan, sameFeePlan, type FeePackage, type RoomFeePlan } from './room-fees';

/** 一间房现在按什么收房费（旧设置，结账时实际用的那一处） */
export type OldRoomPrice =
  | { kind: 'none' }
  /** 价目表「房间价格」（房态中心「按导入的房间价格」开着时）：从开房起算 */
  | {
      kind: 'catalog';
      name: string;
      priceCents: Cents;
      durationMinutes: number | null;
      extraPriceCents: Cents | null;
      extraMinutes: number | null;
      capCents: Cents | null;
      graceMinutes: number;
    }
  /** 房态中心规则里按业态的房费：下钟后过了免费时长起算 */
  | { kind: 'rule'; businessType: string; itemName: string; hourPrice: Cents; minMinutes: number; stepMinutes: number; capCents: Cents }
  /** 价目表「轰趴房」写了这间房号的几档 */
  | { kind: 'party'; name: string; tiers: { label: string; minutes: number; priceCents: Cents }[]; graceMinutes: number }
  /** 开单即占用按业态的计费：每小时价，或「基础价含起步时长 + 每段加钟价」；另有开台费 */
  | { kind: 'usage'; businessType: string; itemName: string; hourPrice: Cents; minMinutes: number; stepMinutes: number; extraPrice: Cents | null; openFee: Cents }
  /** 客房房间挂的客房房型：全天房每晚，或钟点房每段 */
  | { kind: 'hotel'; typeName: string; daily: boolean; price: Cents; blockMinutes: number | null }
  /** 虫洞位：入住时挂一次「房间 → 规则」里的虫洞费（2d）；房型收费不收房费，虫洞费照旧 */
  | { kind: 'wormhole'; itemName: string; price: Cents }
  /** 设了却用不了（房费项目停用、没价）：旧的结账会拦下来 */
  | { kind: 'broken'; reason: string };

export interface FeeConvertRoom {
  code: string;
  old: OldRoomPrice;
}

/**
 * same：换出来与现在的收费一样，不用动；ok：原样换过来；diff：换过来了、但有几样跟原来不一样（notes 一条条写）；
 * none：换不了（房间旧价不一样、写法换不过来），plan 为 null
 */
export type FeeConvertStatus = 'same' | 'ok' | 'diff' | 'none';

export interface FeeConvertResult {
  status: FeeConvertStatus;
  plan: RoomFeePlan | null;
  /** 旧的怎么收：一种价一行，后面是哪几间 */
  olds: string[];
  /** 换的时候改了的、换不了的原因 */
  notes: string[];
}

/** 价格总览「从旧设置换算」里的一行：一个在用的房型 */
export interface FeeConvertRow {
  categoryId: number;
  name: string;
  source: RoomSource;
  /** 现在的收费方案的版本号（写的时候原样带回）；没设过为 null */
  version: number | null;
  current: RoomFeePlan | null;
  result: FeeConvertResult;
}

export interface FeeConvertPreview {
  rows: FeeConvertRow[];
  /** 房态中心「按导入的房间价格」开着没有（开着时价目表的房间价格、轰趴房的档算数） */
  catalogOn: boolean;
  /** 那个开关的宽限（分钟） */
  graceMinutes: number;
  /** 整份的提醒（几个客房房型时没指定归哪个的客房） */
  notes: string[];
}

type PricePart = Pick<RoomFeePlan, 'mode' | 'hourPrice' | 'minHours' | 'graceMinutes' | 'autoPackage' | 'nightPrice' | 'packages'>;

const minutesText = (m: number) => (m % 60 === 0 ? `${m / 60} 小时` : `${m} 分钟`);

/** 旧的一种价写给人看 */
export function oldPriceText(o: OldRoomPrice): string {
  switch (o.kind) {
    case 'none':
      return '不收房费';
    case 'catalog':
      return `价目表「${o.name}」${catalogPriceText({ entryId: 0, ...o })}（从开房起算）`;
    case 'rule':
      return `按业态「${o.businessType}」：每小时 ${feeYuan(o.hourPrice)}，起步 ${minutesText(o.minMinutes)}，每 ${minutesText(o.stepMinutes)}一段${o.capCents > 0 ? `，封顶 ${feeYuan(o.capCents)}` : ''}（下钟后起算）`;
    case 'party':
      return `价目表「${o.name}」：${o.tiers.map((t) => `${t.label} ${feeYuan(t.priceCents)}`).join(' / ')}`;
    case 'usage': {
      const head =
        o.extraPrice === null
          ? `每小时 ${feeYuan(o.hourPrice)}，起步 ${minutesText(o.minMinutes)}，每 ${minutesText(o.stepMinutes)}一段`
          : `${feeYuan(o.hourPrice)} 含 ${minutesText(o.minMinutes)}，之后每 ${minutesText(o.stepMinutes)}加 ${feeYuan(o.extraPrice)}`;
      return `开单即占用「${o.businessType}」：${head}${o.openFee > 0 ? `；开台费 ${feeYuan(o.openFee)}` : ''}`;
    }
    case 'hotel':
      return `客房房型「${o.typeName}」：${o.daily ? '全天房每晚' : `钟点房 ${minutesText(o.blockMinutes ?? 0)}`} ${feeYuan(o.price)}`;
    case 'wormhole':
      return `虫洞费「${o.itemName}」每次 ${feeYuan(o.price)}`;
    case 'broken':
      return o.reason;
  }
}

const MAX_CODES = 8;
const codesText = (codes: readonly string[]) => (codes.length <= MAX_CODES ? codes.join('、') : `${codes.slice(0, MAX_CODES).join('、')} 等 ${codes.length} 间`);

/** 一段多少分钟、多少钱 → 每小时多少；换不成整小时的价为 null */
function hourlyFrom(unitPrice: Cents, unitMinutes: number, notes: string[]): Cents | null {
  if (unitMinutes === 60) return unitPrice;
  if (unitMinutes > 0 && 60 % unitMinutes === 0) {
    const hour = unitPrice * (60 / unitMinutes);
    notes.push(`原来每 ${unitMinutes} 分钟一段 ${feeYuan(unitPrice)}，换成每小时 ${feeYuan(hour)}、按整小时算（FJ8）`);
    return hour;
  }
  if (unitMinutes > 0 && unitMinutes % 60 === 0 && unitPrice % (unitMinutes / 60) === 0) {
    const hour = unitPrice / (unitMinutes / 60);
    notes.push(`原来每 ${unitMinutes / 60} 小时一段 ${feeYuan(unitPrice)}，换成每小时 ${feeYuan(hour)}`);
    return hour;
  }
  notes.push(`原来每 ${minutesText(unitMinutes)}一段 ${feeYuan(unitPrice)}，换不成每小时的价`);
  return null;
}

/** 起步多少分钟 → 起开几小时（不足一小时的往上取） */
function minHoursFrom(minMinutes: number, notes: string[]): number | null {
  const hours = Math.ceil(Math.max(0, minMinutes) / 60);
  if (hours > MAX_MIN_HOURS) {
    notes.push(`原来起步 ${minutesText(minMinutes)}，起开最多 ${MAX_MIN_HOURS} 小时`);
    return null;
  }
  if (minMinutes % 60 !== 0) notes.push(`原来起步 ${minMinutes} 分钟，换成起开 ${hours} 小时`);
  return hours;
}

function graceFrom(grace: number, notes: string[]): number {
  if (grace <= MAX_GRACE_MINUTES) return Math.max(0, grace);
  notes.push(`原来宽限 ${grace} 分钟，最多 ${MAX_GRACE_MINUTES} 分钟，换成 ${MAX_GRACE_MINUTES}`);
  return MAX_GRACE_MINUTES;
}

const hourly = (hourPrice: Cents, minHours: number, graceMinutes: number): PricePart => ({
  mode: 'hourly',
  hourPrice,
  minHours,
  graceMinutes,
  autoPackage: false,
  nightPrice: null,
  packages: [],
});

/** 起步价与「每小时价 × 起开小时」对不上时写一条 */
function startNote(startPrice: Cents, hourPrice: Cents, hours: number, notes: string[]) {
  if (hours > 0 && startPrice !== hourPrice * hours) {
    notes.push(`原来起步 ${feeYuan(startPrice)} 含 ${hours} 小时，换成每小时 ${feeYuan(hourPrice)} × ${hours} 小时 = ${feeYuan(hourPrice * hours)}`);
  }
}

function fromCatalog(o: Extract<OldRoomPrice, { kind: 'catalog' }>, notes: string[]): PricePart | null {
  if (!o.durationMinutes) {
    notes.push(`价目表「${o.name}」是一口价 ${feeYuan(o.priceCents)}，换不成按小时`);
    return null;
  }
  if (o.durationMinutes % 60 !== 0) {
    notes.push(`价目表「${o.name}」起步含 ${o.durationMinutes} 分钟，不是整小时，换不成起开几小时`);
    return null;
  }
  const hours = o.durationMinutes / 60;
  if (hours > MAX_MIN_HOURS) {
    notes.push(`价目表「${o.name}」起步含 ${hours} 小时，起开最多 ${MAX_MIN_HOURS} 小时`);
    return null;
  }
  const extra = o.extraPriceCents !== null && o.extraMinutes ? { price: o.extraPriceCents, minutes: o.extraMinutes } : { price: o.priceCents, minutes: o.durationMinutes };
  const hourPrice = hourlyFrom(extra.price, extra.minutes, notes);
  if (hourPrice === null) return null;
  startNote(o.priceCents, hourPrice, hours, notes);
  if (o.capCents !== null) notes.push(`原来封顶 ${feeYuan(o.capCents)}，换过来不封顶；要封顶请加一档套餐、勾「满额自动转」`);
  return hourly(hourPrice, hours, graceFrom(o.graceMinutes, notes));
}

function fromRule(o: Extract<OldRoomPrice, { kind: 'rule' }>, grace: number, notes: string[]): PricePart | null {
  if (o.stepMinutes !== 60) notes.push(`原来每 ${minutesText(o.stepMinutes)}一段，换成按整小时算（FJ8）`);
  const minHours = minHoursFrom(o.minMinutes, notes);
  if (minHours === null) return null;
  if (o.capCents > 0) notes.push(`原来封顶 ${feeYuan(o.capCents)}，换过来不封顶；要封顶请加一档套餐、勾「满额自动转」`);
  return hourly(o.hourPrice, minHours, grace);
}

function fromUsage(o: Extract<OldRoomPrice, { kind: 'usage' }>, grace: number, notes: string[]): PricePart | null {
  let hourPrice: Cents | null;
  if (o.extraPrice === null) {
    hourPrice = o.hourPrice;
    if (o.stepMinutes !== 60) notes.push(`原来每 ${minutesText(o.stepMinutes)}一段，换成按整小时算（FJ8）`);
  } else hourPrice = hourlyFrom(o.extraPrice, o.stepMinutes, notes);
  if (hourPrice === null) return null;
  const minHours = minHoursFrom(o.minMinutes, notes);
  if (minHours === null) return null;
  if (o.extraPrice !== null) startNote(o.hourPrice, hourPrice, minHours, notes);
  if (o.openFee > 0) notes.push(`原来另收开台费 ${feeYuan(o.openFee)}，收费方案里还没有开台费这一项（第 3 批随计费加上）`);
  return hourly(hourPrice, minHours, grace);
}

/** 几档按小时数排好；同样小时数两档价不一样的换不了 */
function packagesFrom(list: readonly { hours: number; price: Cents }[], what: string, notes: string[]): FeePackage[] | null {
  const byHours = new Map<number, Cents>();
  for (const p of [...list].sort((a, b) => a.hours - b.hours || a.price - b.price)) {
    const had = byHours.get(p.hours);
    if (had !== undefined && had !== p.price) {
      notes.push(`${what}里 ${p.hours} 小时有两种价（${feeYuan(had)}、${feeYuan(p.price)}），换不了`);
      return null;
    }
    byHours.set(p.hours, p.price);
  }
  return [...byHours].map(([hours, price]) => ({ hours, price }));
}

function wholeHours(minutes: number, label: string, notes: string[]): number | null {
  if (minutes <= 0 || minutes % 60 !== 0 || minutes / 60 > MAX_PACKAGE_HOURS) {
    notes.push(`「${label}」是 ${minutesText(minutes)}，套餐要整小时、最长 ${MAX_PACKAGE_HOURS} 小时`);
    return null;
  }
  return minutes / 60;
}

function fromParty(o: Extract<OldRoomPrice, { kind: 'party' }>, notes: string[]): PricePart | null {
  const list: { hours: number; price: Cents }[] = [];
  for (const t of o.tiers) {
    const hours = wholeHours(t.minutes, t.label, notes);
    if (hours === null) return null;
    list.push({ hours, price: t.priceCents });
  }
  const packages = packagesFrom(list, `价目表「${o.name}」`, notes);
  if (!packages) return null;
  return { mode: 'package', hourPrice: null, minHours: 0, graceMinutes: graceFrom(o.graceMinutes, notes), autoPackage: false, nightPrice: null, packages };
}

/** 客房：全天房的价当过夜价（这个房型里只能有一种），钟点房的每段当钟点套餐 */
function fromHotel(rooms: readonly FeeConvertRoom[], grace: number, notes: string[]): PricePart | null {
  const hotel = rooms.flatMap((r) => (r.old.kind === 'hotel' ? [{ code: r.code, old: r.old }] : []));
  const unlinked = rooms.filter((r) => r.old.kind !== 'hotel').map((r) => r.code);
  if (unlinked.length && hotel.length) notes.push(`${codesText(unlinked)} 没挂客房房型，按其余几间换`);
  const nights = [...new Set(hotel.filter((r) => r.old.daily).map((r) => r.old.price))];
  if (nights.length === 0) {
    notes.push('这个房型的房间没有全天房的价，客房要有过夜价');
    return null;
  }
  if (nights.length > 1) {
    notes.push(`这几间的全天房价不一样（${nights.map(feeYuan).join('、')}），请先分成不同的房型`);
    return null;
  }
  const blocks: { hours: number; price: Cents }[] = [];
  for (const r of hotel.filter((x) => !x.old.daily)) {
    const hours = wholeHours(r.old.blockMinutes ?? 0, r.old.typeName, notes);
    if (hours === null) return null;
    blocks.push({ hours, price: r.old.price });
  }
  const packages = packagesFrom(blocks, '钟点房', notes);
  if (!packages) return null;
  return { mode: 'hotel', hourPrice: null, minHours: 0, graceMinutes: grace, autoPackage: false, nightPrice: nights[0]!, packages };
}

/**
 * 一个房型的房间现在怎么收 → 收费方案。只换价格那几样（收费方式、每小时价、起开、宽限、套餐、过夜价）；
 * 开房时怎么问、为做按摩开的房不计费、能挂开瓶费、超人数拦不拦照现在的（没设过的按房间种类的初始值）
 */
export function convertOldPrices(source: RoomSource, rooms: readonly FeeConvertRoom[], current: RoomFeePlan | null): FeeConvertResult {
  const base = current ?? defaultFeePlan(source);
  const groups = new Map<string, { old: OldRoomPrice; codes: string[] }>();
  for (const r of rooms) {
    const key = JSON.stringify(r.old);
    const g = groups.get(key);
    if (g) g.codes.push(r.code);
    else groups.set(key, { old: r.old, codes: [r.code] });
  }
  const olds = [...groups.values()].map((g) => `${oldPriceText(g.old)}：${codesText(g.codes)}`);
  const notes: string[] = [];
  const none = (note: string): FeeConvertResult => ({ status: 'none', plan: null, olds, notes: [...notes, note] });
  if (rooms.length === 0) return none('这个房型还没有房间，旧设置里找不到它的价');
  const grace = (mode: RoomFeePlan['mode']) => (base.mode === mode ? base.graceMinutes : mode === 'hotel' ? DEFAULT_HOTEL_GRACE_MINUTES : base.graceMinutes);
  let price: PricePart | null;
  if (source === 'hotel') price = fromHotel(rooms, grace('hotel'), notes);
  else if (groups.size > 1) return none('这个房型里的房间现在收的不一样，换不成一份；请先把房间分到不同的房型，或直接在房型上填');
  else {
    const old = rooms[0]!.old;
    switch (old.kind) {
      case 'none':
        price = { mode: 'none', hourPrice: null, minHours: 0, graceMinutes: base.graceMinutes, autoPackage: false, nightPrice: null, packages: [] };
        break;
      case 'broken':
        notes.push(old.reason);
        price = null;
        break;
      case 'catalog':
        price = fromCatalog(old, notes);
        break;
      case 'rule':
        price = fromRule(old, grace('hourly'), notes);
        break;
      case 'usage':
        price = fromUsage(old, grace('hourly'), notes);
        break;
      case 'party':
        price = fromParty(old, notes);
        break;
      case 'hotel':
        notes.push('客房房型的价只能换到「客房」这一类房型上');
        price = null;
        break;
      case 'wormhole':
        notes.push(`虫洞费「${old.itemName}」每次 ${feeYuan(old.price)} 照旧在「房间 → 规则」里收，房型上写不收房费`);
        price = { mode: 'none', hourPrice: null, minHours: 0, graceMinutes: base.graceMinutes, autoPackage: false, nightPrice: null, packages: [] };
        break;
    }
  }
  if (!price) return { status: 'none', plan: null, olds, notes };
  const plan: RoomFeePlan = { ...base, ...price };
  const problem = feePlanProblem(plan, source);
  if (problem) return none(`换出来的收费不行：${problem}`);
  if (current && sameFeePlan(current, plan)) return { status: 'same', plan, olds, notes };
  return { status: notes.length ? 'diff' : 'ok', plan, olds, notes };
}
