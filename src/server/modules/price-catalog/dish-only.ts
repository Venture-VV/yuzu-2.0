// 只有「导入菜品表」的人（菜品理顺第 4b 批，店主 2026-12-13 LS2，docs/DISH_UNIFY.md 第 6 节）：全品类价目表里只看得到、只导得了零点菜品那一张；
// 草稿里只改了零点菜品（别的几张与生效中的一样）时能确认生效、放弃——别人在草稿里改了别的表的，要店主、店总（管理充值套餐与消费项目）来切换。
// 有「管理充值套餐与消费项目」的照旧什么都能做。核对都在切换、放弃锁住这家门店的价目表以后做（lockSets 之后），核对完到改之间别人改不了草稿。

import { can, type PermissionSubject } from '@shared/permissions';
import {
  priceCounts,
  priceNameKey,
  priceSignature,
  type PriceCatalogEntry,
  type PriceCatalogOverview,
  type PriceCatalogSet,
  type PriceCatalogSetSummary,
  type PriceSheet,
} from '@shared/price-catalog';
import type { Db, Tx } from '../../db';
import { forbidden } from '../../lib/errors';
import { entriesOf } from './read';

/** 只有「导入菜品表」、没有「管理充值套餐与消费项目」 */
export const dishOnlyActor = (actor: PermissionSubject): boolean => !can(actor, 'catalog.manage') && can(actor, 'dish.import');

/** 导入、预览、模板、导出：只有「导入菜品表」的只能是零点菜品那一张 */
export function assertDishSheet(actor: PermissionSubject, sheet: PriceSheet | undefined): void {
  if (dishOnlyActor(actor) && sheet !== 'dish') throw forbidden('只有「导入菜品表」的权限：只能导入、导出零点菜品那一张');
}

/** 看一份价目表：只有「导入菜品表」的只给零点菜品（条目、条数），不给别的表记下的话 */
export function setForActor(actor: PermissionSubject, set: PriceCatalogSet): PriceCatalogSet {
  if (!dishOnlyActor(actor)) return set;
  const entries = set.entries.filter((e) => e.sheet === 'dish');
  return { ...set, entries, ...priceCounts(entries), notes: {} };
}

/** 价目表概要（生效中、草稿、上一版）：只有「导入菜品表」的只给零点菜品那几节的条数，不给别的表的条数与记下的话 */
export function overviewForActor<T extends PriceCatalogOverview>(actor: PermissionSubject, ov: T): T {
  if (!dishOnlyActor(actor)) return ov;
  const one = (s: PriceCatalogSetSummary | null): PriceCatalogSetSummary | null => {
    if (!s) return s;
    const counts = s.counts.filter((c) => c.sheet === 'dish');
    return { ...s, counts, total: { expected: counts.reduce((n, c) => n + c.expected, 0), actual: counts.reduce((n, c) => n + c.actual, 0) }, notes: {} };
  };
  return { ...ov, active: one(ov.active), draft: one(ov.draft), previous: one(ov.previous) };
}

/** 一项除零点菜品以外的条目的样子（名称键 + 价格 + 在不在用 + 能不能下单 + 备注）：两份价目表这几张一样不一样 */
const shapeOf = (e: PriceCatalogEntry) => `${priceNameKey(e)}#${priceSignature(e)}#${e.active}#${e.orderable}#${e.note}#${e.content}#${e.gender ?? ''}`;

/**
 * 切换生效、放弃草稿之前（价目表行已锁）：只有「导入菜品表」的，草稿里别的几张要与生效中的一样，不一样的拒绝
 * （放弃会把别人在别的表里的改动一起丢掉，切换会把它们一起生效）。没有生效中的价目表时草稿里只能有零点菜品
 */
export async function assertOnlyDishesChanged(tx: Tx | Db, actor: PermissionSubject, draftId: number, activeId: number | null, doing: string): Promise<void> {
  if (!dishOnlyActor(actor)) return;
  const others = async (id: number | null) =>
    id === null
      ? []
      : (await entriesOf(tx, id))
          .filter((e) => e.sheet !== 'dish')
          .map(shapeOf)
          .sort();
  const [mine, live] = [await others(draftId), await others(activeId)];
  if (mine.length !== live.length || mine.some((s, i) => s !== live[i])) {
    throw forbidden(`草稿里还改了零点菜品以外的表，只有「导入菜品表」的权限不能${doing}：请店主或店总来${doing}`);
  }
}
