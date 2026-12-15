// 工作台画布上按哪一份菜单、哪一段看（只是预览，不改平板）。从 StudioPage 拆出来。
//   时段（8.1.5，PP8）：现在 / 早餐 / 午餐 / 晚餐 / 全部分类；8.4.x（品牌部第 3 条）起默认看全部分类——
//     按「现在」看时，不在这一段的分类（只供早餐的，下午打开）整个看不到，画布上就成了「还没有排菜」。
//   菜单（电子菜单第 E2 批，docs/EMENU_MENUS.md 第 10 节，MU34）：null 为平板现在用的那一份。

import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { EmenuMenu, EmenuPeriodKey } from '@shared/emenu';
import type { StudioMenuList } from '@shared/studio';
import { api } from '../../lib/api';
import { Select } from '../../components/ui';

export type StudioPeriodView = 'now' | EmenuPeriodKey | 'all';

export function useStudioMenuView(isEmenu: boolean) {
  const [periodView, setPeriodView] = useState<StudioPeriodView>('all');
  const [menuView, setMenuView] = useState<number | null>(null);
  const menusQ = useQuery({
    queryKey: ['studio', 'menus'],
    queryFn: () => api.get<StudioMenuList>('/api/studio/emenu/menus'),
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    enabled: isEmenu,
  });
  const menuQ = useQuery({
    queryKey: ['studio', 'menu', periodView, menuView],
    queryFn: () => {
      const q = new URLSearchParams({ ...(periodView === 'now' ? {} : { period: periodView }), ...(menuView === null ? {} : { menu: String(menuView) }) }).toString();
      return api.get<EmenuMenu>(`/api/studio/emenu/menu${q ? `?${q}` : ''}`);
    },
    staleTime: 60_000,
    // 后台改完切回这个窗口：再取一次（「重新同步」也行）
    refetchOnWindowFocus: true,
    enabled: isEmenu,
    placeholderData: keepPreviousData,
  });
  const shownMenu = menusQ.data?.menus.find((m) => m.id === (menuView ?? menusQ.data?.tabletMenuId)) ?? null;
  return { periodView, setPeriodView, menuView, setMenuView, menuList: menusQ.data ?? null, menuQ, shownMenu };
}

/** 画布顶上的「菜单」下拉：这家店的菜单，停用的标出来；不选看平板现在用的 */
export function StudioMenuSelect({ list, value, onChange }: { list: StudioMenuList; value: number | null; onChange: (id: number | null) => void }) {
  const tablet = list.menus.find((m) => m.id === list.tabletMenuId);
  return (
    <Select
      fullWidth={false}
      className="ml-1 h-8 w-auto max-w-44 text-[12px]"
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
      title="画布上看哪一份菜单（只是预览，不改平板）"
      data-testid="studio-menu"
    >
      <option value="">菜单：平板现在用的{tablet ? `（${tablet.name}）` : ''}</option>
      {list.menus.map((m) => (
        <option key={m.id} value={m.id}>
          {m.name}
          {m.active ? '' : '（停用）'}
        </option>
      ))}
    </Select>
  );
}
