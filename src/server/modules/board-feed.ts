import type { BoardEvent, BoardFeed, BoardGroup, BoardMonth } from '@shared/board-preview';
import type { Db } from '../db';

type Published = Pick<BoardEvent, 'id' | 'businessDate' | 'summary' | 'createdAt'> & { revised: boolean };
function sumGroup(a: BoardGroup, b: BoardGroup) {
  a.visits += b.visits;
  a.orders += b.orders;
  a.revenue += b.revenue;
}

// 先在服务端按完整月份合并。修订、缺日、未结束或样本不足的月份不下发分组。
export function projectBoard(rows: Published[], storeId: number, today: string): BoardFeed {
  const months = new Map<string, BoardMonth & { count: number; blocked: boolean }>();
  const days = rows.map(({ businessDate, id, summary: d, createdAt, revised }) => {
    const month = businessDate.slice(0, 7);
    let group = months.get(month);
    if (!group) {
      group = { month, count: 0, blocked: false, team: { orders: 0, visits: 0, revenue: 0 }, total: { orders: 0, visits: 0, revenue: 0 }, tiers: d.tiers.map(() => ({ visits: 0, revenue: 0 })) };
      months.set(month, group);
    }
    group.count++;
    group.blocked ||= revised;
    sumGroup(group.total, d);
    sumGroup(group.team, d.team);
    for (const [index, tier] of d.tiers.entries()) {
      group.tiers[index]!.visits += tier.visits;
      group.tiers[index]!.revenue += tier.revenue;
    }
    return {
      businessDate,
      version: id,
      publishedAt: createdAt,
      orders: d.orders,
      visits: d.visits,
      revenue: d.revenue,
      sales: d.sales,
      discount: d.discount,
      categories: d.categories?.length === 4 && d.categories.every((c) => c.visits >= 5) ? d.categories : null,
    };
  });
  const visible: BoardMonth[] = [];
  for (const { month, count, blocked, total, team, tiers } of months.values()) {
    const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
    if (blocked || month >= today.slice(0, 7) || count !== last || Math.min(team.orders, total.orders - team.orders, ...tiers.map((t) => t.visits)) < 5) continue;
    visible.push({ month, total, team, tiers });
  }
  return { storeId, days, months: visible };
}

export async function boardFeed(db: Db, storeId: number, today: string) {
  // 先选中每个营业日的最后一次生效操作，再排除已撤下的日期，避免旧版重新出现。
  const rows = await db<Published[]>`
   SELECT business_date,id,summary,created_at,revised FROM (
    SELECT DISTINCT ON (business_date) business_date,id,action,summary,created_at,
      count(*) OVER(PARTITION BY business_date)>1 AS revised
    FROM board_releases WHERE store_id=${storeId} AND action IN ('publish','restore','withdraw')
    ORDER BY business_date,id DESC
   ) live WHERE action<>'withdraw' ORDER BY business_date`;
  return projectBoard(rows, storeId, today);
}
