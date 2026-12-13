// 菜品理顺第 2 批（LS10，迁移 929）：升级时电子菜单与菜品两边不一样的，以电子菜单为准（平板逐道不变），
// 在菜品管理顶上列一张清单：哪几道改了哪几项、哪几张卡是几个收银项目合成的（建议在价目表里写成规格再导）。
// 升级后 30 天内显示，之后不再列（升级记录照旧在系统设置里）。

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { DishMediaMoved } from '@shared/dishes';
import { api } from '../../lib/api';
import { formatDateTime } from '../../lib/utils';
import { Button, Notice } from '../../components/ui';
import { dishesKey } from './dishQueries';

const SHOW_DAYS = 30;

export function DishMediaMovedNotice() {
  const q = useQuery({ queryKey: [...dishesKey, 'media-moved'] as const, queryFn: () => api.get<{ moved: DishMediaMoved | null }>('/api/dining/dishes/media-moved'), staleTime: 300_000 });
  const [open, setOpen] = useState(false);
  const m = q.data?.moved;
  if (!m || Date.now() - new Date(m.at).getTime() > SHOW_DAYS * 86_400_000) return null;
  return (
    <Notice
      tone="info"
      title={`升级时以电子菜单为准：${m.moved.length} 道菜的平板图文搬了过来`}
      action={
        <Button size="sm" className="min-h-11" onClick={() => setOpen((v) => !v)} data-testid="dishes-media-moved-toggle">
          {open ? '收起' : '逐道看'}
        </Button>
      }
      data-testid="dishes-media-moved"
    >
      {formatDateTime(m.at)} 升级：原来「电子菜单 → 菜品图文」里的菜名、英文、单位、图片、介绍搬到了对应的菜上，两边不一样的照电子菜单（平板上看到的不变）。以后在每道菜的「图文」里改。
      {m.combined.length > 0 && ` 另有 ${m.combined.length} 张卡是几个收银项目合在一起的（大份 / 小份），平板上照旧显示；以后建议在价目表里写成规格。`}
      {open && (
        <ul className="mt-2 space-y-1 text-[13px]" data-testid="dishes-media-moved-list">
          {m.moved.map((x) => (
            <li key={x.itemId} className="min-w-0">
              <span className="font-semibold">{x.name}</span>
              {x.emenuName !== x.name && <span className="text-ink-3">（平板上叫「{x.emenuName}」）</span>}
              <span className="text-ink-3">：{x.fields.join('、')}</span>
            </li>
          ))}
          {m.combined.map((c) => (
            <li key={c.emenuName} className="min-w-0 text-ink-3">
              合在一起的卡「{c.emenuName}」：{c.items.join('、')}
            </li>
          ))}
        </ul>
      )}
    </Notice>
  );
}
