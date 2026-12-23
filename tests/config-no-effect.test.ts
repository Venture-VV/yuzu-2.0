// 后台「填了不起作用」的格子（进化线 F15，2026-12-22）：配置人员填了、存得进去，程序却不用它，页面要写清楚。
// 两头都核对：
//   · 没有人读它：除了存、取、配置页自己，别的代码一出现这个字段就报——有人接上了，把页面上「现在不起作用」那句删掉、从这里去掉这一行；
//   · 页面上那句话还在：改版时删了提示、字段还是没人用，也报。
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..');
const files = readdirSync(join(ROOT, 'src'), { recursive: true, encoding: 'utf8' })
  .map((f) => `src/${f.replaceAll('\\', '/')}`)
  .filter((f) => /\.tsx?$/.test(f) && !/\/(demo|seed)/.test(f));
const text = new Map(files.map((f) => [f, readFileSync(join(ROOT, f), 'utf8')]));

interface Dead {
  what: string;
  /** 代码里的字段名（驼峰、下划线都写） */
  field: RegExp;
  /** 只存、取、显示配置的地方 */
  storage: string[];
  page: string;
  says: string;
}

const ROOM_PLAN = [
  'src/shared/room-fees.ts',
  'src/shared/room-groups.ts',
  'src/server/modules/room-fee-plans.ts',
  'src/server/modules/room-price-table.ts',
  'src/client/features/admin/RoomPriceDialogs.tsx',
  'src/client/features/admin/RoomFeePlanDialog.tsx',
  'src/client/features/admin/roomFeePlanDraft.ts',
];
const ROOM_PAGE = 'src/client/features/admin/RoomPriceDialogs.tsx';

const DEAD: Dead[] = [
  {
    what: '前台规则「超时加收：每超 1 小时」',
    field: /overtimeSurchargeHourlyCents/,
    storage: ['src/shared/frontdesk.ts', 'src/server/modules/frontdesk/routes.ts', 'src/client/features/admin/TagsTab.tsx'],
    page: 'src/client/features/admin/TagsTab.tsx',
    says: '现在不起作用：发卡台点「超时加收」时金额由员工自己填',
  },
  { what: '房型「开房时问不问计费」', field: /openAsk|open_ask/, storage: ROOM_PLAN, page: ROOM_PAGE, says: '现在不起作用：选哪个，开房后都会问' },
  { what: '房型「做按摩开的房免房费」', field: /freeForService|free_for_service/, storage: ROOM_PLAN, page: ROOM_PAGE, says: '做按摩开的房免房费（现在不起作用' },
  { what: '房型「超人数拦住」', field: /capacityBlock|capacity_block/, storage: ROOM_PLAN, page: ROOM_PAGE, says: '超人数拦住（现在不起作用' },
  {
    what: '字典「撤销接待的原因」',
    field: /['"]cancelReasons['"]/,
    storage: ['src/shared/custom-fields.ts'],
    page: 'src/shared/custom-fields.ts',
    says: '现在没有页面用它：发卡台「取消发牌」',
  },
  { what: '字典「超时加收的原因」', field: /['"]surchargeReasons['"]/, storage: ['src/shared/custom-fields.ts'], page: 'src/shared/custom-fields.ts', says: '现在没有页面用它：发卡台「超时加收」' },
  {
    what: '技师「身高」「体重」',
    field: /heightCm|weightKg|height_cm|weight_kg/,
    storage: [
      'src/shared/technicians.ts',
      'src/shared/technician-import.ts',
      'src/server/modules/technicians.ts',
      'src/server/modules/technician-import.ts',
      'src/server/modules/technician-import-web.ts',
      'src/client/features/technicians/TechnicianDialog.tsx',
    ],
    page: 'src/client/features/technicians/TechnicianDialog.tsx',
    says: '只作记录，别处不显示',
  },
];

describe('后台填了不起作用的格子', () => {
  it.each(DEAD)('$what：没有业务代码读它，页面写清楚了', ({ field, storage, page, says }) => {
    const readers = [...text].filter(([f, s]) => field.test(s) && !storage.includes(f)).map(([f]) => f);
    expect(readers, '有新的地方用到了这个字段：真的起作用了就删掉页面上那句提示，再从这份清单里去掉').toEqual([]);
    expect(text.get(page)).toContain(says);
  });

  it('充值套餐的赠金：入账只取套餐的名称、金额、启用与有效期，页面写清楚按档位比例送', () => {
    for (const f of ['src/server/modules/wallet.ts', 'src/server/modules/wallet-online.ts']) {
      const picks = [...text.get(f)!.matchAll(/SELECT ([^`]*?)FROM recharge_plans/g)].map((m) => m[1]!);
      expect(picks.length, f).toBeGreaterThan(0);
      for (const p of picks) expect(p, f).not.toContain('bonus_amount');
    }
    const page = text.get('src/client/features/admin/CatalogTab.tsx')!;
    expect(page).toContain('套餐里填的赠金不生效');
    expect(page).toContain('现在不生效：赠金按会员档位的比例送，在「会员体系 → 会员规则」改');
    // 发券规则里选套餐：不再把不生效的赠金写成「送 ¥…」
    expect(text.get('src/client/features/admin/CouponsSection.tsx')).not.toContain('p.bonusAmount');
  });

  it('急采上限：保存接口收下不用，页面写清楚改了不生效', () => {
    const master = text.get('src/server/modules/inventory/master.ts')!;
    expect(master.match(/urgentCapCents/g), '保存接口用到它了：把页面上那句提示删掉').toHaveLength(1);
    expect(text.get('src/client/features/admin/RulesTab.tsx')).toContain('这里改了不生效，保存后还是原来的数');
  });
});
