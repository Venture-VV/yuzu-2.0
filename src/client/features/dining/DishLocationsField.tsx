// 菜品编辑框里的「出餐位置」（菜品 SKU 表第 3 批 3b，docs/DISH_SKU_MATRIX.md 第 4.3 节）：和菜品表的出餐位置那几列一样，
// 勾在用的位置与最后一列「其他包房」。通用编辑框与水吧饮品弹窗（docs/WATER_DRINKS.md）共用。

import { useMemo } from 'react';
import type { DiningOutlet } from '@shared/dining';
import { defaultRooms, defaultZoneAllowed } from '@shared/dish-locations';
import { DISH_SHEET_ROOMS } from '@shared/dish-sheet';
import type { DishesBoard } from '@shared/dishes';
import { cn } from '../../lib/utils';

export interface DishLocDraft {
  zones: number[];
  rooms: boolean;
}

/** 表里的出餐位置列（在用的位置，叫「其他包房」的那个分区合进最后一列，SM27）与某一处的默认勾法 */
export function useDishLocZones(board: DishesBoard) {
  return useMemo(() => {
    const allZones = board.zones ?? [];
    const roomsZone = allZones.find((z) => z.name === DISH_SHEET_ROOMS) ?? null;
    const locZones = allZones.filter((z) => z.active && z.id !== roomsZone?.id);
    const locDefault = (o: DiningOutlet): DishLocDraft => ({
      zones: locZones.filter((z) => defaultZoneAllowed(o, z.buffet ?? false)).map((z) => z.id),
      rooms: defaultRooms(o, roomsZone ? { buffet: roomsZone.buffet ?? false } : null),
    });
    return { locZones, locDefault };
  }, [board.zones]);
}

export function DishLocationsField({ loc, locZones, onChange }: { loc: DishLocDraft; locZones: readonly { id: number; name: string; buffet?: boolean }[]; onChange: (loc: DishLocDraft) => void }) {
  return (
    <>
      <div className="flex flex-wrap gap-2" data-testid="dish-locations">
        {[...locZones.map((z) => ({ key: `z${z.id}`, id: z.id, name: z.name, buffet: z.buffet ?? false })), { key: 'rooms', id: null, name: DISH_SHEET_ROOMS, buffet: false }].map((z) => {
          const on = z.id === null ? loc.rooms : loc.zones.includes(z.id);
          const toggle = () =>
            onChange(
              z.id === null ? { ...loc, rooms: !on } : { ...loc, zones: on ? loc.zones.filter((x) => x !== z.id) : locZones.filter((x) => x.id === z.id || loc.zones.includes(x.id)).map((x) => x.id) },
            );
          return (
            <button
              key={z.key}
              type="button"
              aria-pressed={on}
              onClick={toggle}
              className={cn(
                'tap relative flex min-h-11 items-center gap-1.5 rounded-lg border px-3 text-[14px] font-semibold',
                on ? 'border-pine bg-pine-tint text-pine' : 'border-line bg-card text-ink-2 hover:border-line-strong',
              )}
              data-testid={`dish-location-${z.name}`}
            >
              {z.name}
              {z.buffet && <span className="text-[12px] font-normal text-ink-3">自助 · 免费</span>}
            </button>
          );
        })}
      </div>
      {loc.zones.length === 0 && !loc.rooms && <p className="mt-1.5 text-[12.5px] text-clay">至少勾一个</p>}
    </>
  );
}
