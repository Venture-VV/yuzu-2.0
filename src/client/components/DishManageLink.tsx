// 「去菜品管理改」（菜品 SKU 表第 3 批，店主 2026-12-14 SM25、SM26「其他地方要改的话可以跳转到这个页面」，docs/DISH_SKU_MATRIX.md 第 3.1 节）：
// 菜品管理以外的页面显示菜的编码、菜名、分类、出餐时间与位置、档口、售价，都只看不改，旁边放这个。
//   · 指着一道菜的给 dish（打开菜品管理并弹出这道菜的编辑框）；指着一整块的给 q（列表按它筛好：档口名、分类名都行）；
//   · 菜品管理顶上显示「← 回到 ‹from›」，点了回到原来的页面；
//   · 没有菜品管理权限的只看到「在菜品管理改」这几个字，不能点。
// 各页面都用这一个，不另写；只加跳转，不加改菜的接口。

import { ArrowUpRight } from 'lucide-react';
import { Link, useLocation } from 'react-router';
import { DISH_PERMISSIONS } from '@shared/dishes';
import { useCan } from '../lib/session';
import { cn } from '../lib/utils';

export const DISH_MANAGE_PATH = '/admin/dining/dishes';

/** 菜品管理的地址：from 是回去时按钮上写的页面名，back 是回去的地址 */
export function dishManageHref(o: { from: string; back: string; dish?: number; q?: string }): string {
  const p = new URLSearchParams();
  if (o.dish !== undefined) p.set('dish', String(o.dish));
  if (o.q) p.set('q', o.q);
  p.set('from', o.from);
  p.set('back', o.back);
  return `${DISH_MANAGE_PATH}?${p.toString()}`;
}

/** 菜品管理读回来的跳转参数（不是从别处跳来的为 null；back 只认本系统里的地址） */
export function readDishManageParams(search: string): { dish: number | null; q: string; back: { from: string; to: string } | null } {
  const p = new URLSearchParams(search);
  const id = Number(p.get('dish'));
  const to = p.get('back') ?? '';
  const from = (p.get('from') ?? '').slice(0, 20);
  return {
    dish: Number.isSafeInteger(id) && id > 0 ? id : null,
    q: (p.get('q') ?? '').slice(0, 40),
    // 只认本系统的路径：以一个「/」开头，不带反斜杠与空白（浏览器把「/\」当成「//」，会跳到别的网站）
    back: from && /^\/(?![/\\])/.test(to) && !/[\\\s]/.test(to) ? { from, to } : null,
  };
}

export function DishManageLink({ from, dish, q, label = '去菜品管理改', className }: { from: string; dish?: number; q?: string; label?: string; className?: string }) {
  const can = useCan();
  const here = useLocation();
  const allowed = DISH_PERMISSIONS.some((p) => can(p)) || can('emenu.manage');
  if (!allowed) return <span className={cn('text-[12.5px] text-ink-3', className)}>在菜品管理改</span>;
  return (
    <Link
      to={dishManageHref({ from, back: `${here.pathname}${here.search}`, dish, q })}
      className={cn('tap relative inline-flex items-center gap-0.5 text-[12.5px] font-semibold text-pine hover:underline', className)}
      data-testid="dish-manage-link"
    >
      {label}
      <ArrowUpRight className="size-3.5" aria-hidden />
    </Link>
  );
}
