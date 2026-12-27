// 技师项目照「全品类价目表」的「按摩及助浴」同步（店主 2026-12-26，docs/PRICE_CATALOG.md 第 18 节，PC38–PC46）：
// 切换生效以前给人看的那一份——新建哪几个、恢复哪几个、停用哪几个、哪几个先不停、哪几个认不准分类要选一次。
// 服务端在锁里用同一份计算（src/server/modules/price-catalog/massage-sync.ts），看过以后有变化的拒绝，请再看一眼。

/** 价目表里没有、先不停用的一个项目：busy 有人在做、在排队、有预约，空下来自动停；unused 次卡、兑换券没用完，等用完或店主自己停 */
export interface PriceItemHeld {
  itemId: number;
  name: string;
  kind: 'busy' | 'unused';
  /** 「正在做 1 位、有预约 2 个」这样 */
  why: string;
}

/** 分类认不准、要选一次的一项：同板块的老项目用着好几个分类 */
export interface PriceItemChoice {
  entryKey: string;
  name: string;
  section: string;
  /** 同板块老项目用着的分类，用得多的在前 */
  options: string[];
}

export interface PriceItemPlan {
  /** 只有本店（编号 1）的价目表管收银项目；第二家店的只写本店价，下面几样都是空的 */
  applies: boolean;
  /** 价目表里在用的按摩及助浴项目数 */
  total: number;
  create: { entryKey: string; name: string; section: string }[];
  /** 停用着的、价目表里又有了：恢复成原来那个项目 */
  restore: { itemId: number; name: string }[];
  stop: { itemId: number; name: string }[];
  held: PriceItemHeld[];
  choose: PriceItemChoice[];
  /** 新建、恢复、停用（含先不停的）与要选的这几份名单的摘要；切换时带回，对不上的拒绝 */
  planHash: string;
}

/** 「「甲」「乙」」；多了只写前几个 */
export const planNames = (rows: readonly { name: string }[], max = 30): string =>
  `${rows
    .slice(0, max)
    .map((r) => `「${r.name}」`)
    .join('')}${rows.length > max ? `等 ${rows.length} 个` : ''}`;
