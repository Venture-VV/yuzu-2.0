// 后台「房态中心规则」里 2026-12-11 房态优化加的三块（docs/CRM_ROOM_FLOW.md 第 34、35、37 节）：
//   VIP 队列（需求 6）——开不开、同是 VIP 按不按等级、候排多久标红；
//   不加入自动排房的房间（需求 10）——敲房号，顿号分开；
//   按导入的房间价格结房费（店主追加第 2、3 条）——开不开、超时宽限几分钟。默认值都是「待确认」（PENDING_DECISIONS RF42、RF43、RF45）。
// 店主 2026-12-14 加一项：清洁完成以后要查房（待清 → 待查 → 空闲，第 50 节，RF65）。
// 店主 2026-12-15 需求 2：今日过夜标准（按摩满多少前厅可以免房费，第 56 节，RF91）。

import type { RoomCategoriesAdmin } from '@shared/room-center';
import type { RoomCenterRules } from '@shared/room-center-rules';
import { MAX_AUTO_EXCLUDED, MAX_OVERNIGHT_STANDARD } from '@shared/room-center-rules';
import { centsToInput, formatYuan, parseYuan } from '@shared/money';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { ConfirmCheck, Field, Input, MoneyInput, Notice } from '../../components/ui';

export interface ExtraDraft {
  vipEnabled: boolean;
  vipByGrade: boolean;
  vipAlert: string;
  /** 不加入自动排房的房号，顿号分开 */
  excluded: string;
  priceEnabled: boolean;
  priceGrace: string;
  /** 清洁完成以后要查房（待查） */
  inspectStep: boolean;
  /** 今日过夜标准（元；空 = 不设、不能免房费） */
  overnight: string;
}

type Space = RoomCategoriesAdmin['spaces'][number];

/** 规则里存的是空间编号；页面上按房号写 */
export const toExtraDraft = (r: RoomCenterRules, spaces: readonly Space[] = []): ExtraDraft => ({
  vipEnabled: r.vipQueue.enabled,
  vipByGrade: r.vipQueue.byGrade,
  vipAlert: String(r.vipQueue.alertMinutes),
  excluded: r.autoExcluded.map((id) => spaces.find((s) => s.spaceId === id)?.code ?? `#${id}`).join('、'),
  priceEnabled: r.roomPrice.enabled,
  priceGrace: String(r.roomPrice.graceMinutes),
  inspectStep: r.inspectStep,
  overnight: r.overnightStandard ? centsToInput(r.overnightStandard) : '',
});

const splitCodes = (v: string) => [
  ...new Set(
    v
      .split(/[、,，\s]+/)
      .map((x) => x.trim())
      .filter(Boolean),
  ),
];
/** 一个房号认哪间：显示的房号、台账里的空间编码；台账里找不到的旧编号写成「#编号」 */
const resolve = (c: string, spaces: readonly Space[]) => {
  const old = /^#(\d+)$/.exec(c);
  return old ? spaces.find((s) => s.spaceId === Number(old[1])) : spaces.find((s) => !s.table && (s.code === c || s.spaceCode === c));
};

/** 房号 → 空间编号；写错的抛出来让页面提示 */
export function fromExtraDraft(
  d: ExtraDraft,
  spaces: readonly Space[],
  minutes: (v: string, label: string) => number,
): Pick<RoomCenterRules, 'vipQueue' | 'autoExcluded' | 'roomPrice' | 'inspectStep' | 'overnightStandard'> {
  const ids: number[] = [];
  const unknown: string[] = [];
  for (const c of splitCodes(d.excluded)) {
    const hit = resolve(c, spaces);
    if (hit) ids.push(hit.spaceId);
    else unknown.push(c);
  }
  if (unknown.length) throw new Error(`不加入自动排房：没有房间「${unknown.join('、')}」，看看房号写对没有`);
  if (ids.length > MAX_AUTO_EXCLUDED) throw new Error(`不加入自动排房最多 ${MAX_AUTO_EXCLUDED} 间`);
  const overnight = d.overnight.trim() ? parseYuan(d.overnight) : 0;
  if (overnight === null || overnight < 0 || overnight > MAX_OVERNIGHT_STANDARD) throw new Error(`今日过夜标准填 0–${formatYuan(MAX_OVERNIGHT_STANDARD)} 的金额，空着就是不设`);
  return {
    vipQueue: { enabled: d.vipEnabled, byGrade: d.vipByGrade, alertMinutes: minutes(d.vipAlert, 'VIP 候排提醒') },
    autoExcluded: [...new Set(ids)],
    roomPrice: { enabled: d.priceEnabled, graceMinutes: minutes(d.priceGrace, '房费超时宽限') },
    inspectStep: d.inspectStep,
    overnightStandard: overnight,
  };
}

export function RoomCenterRulesExtra({ draft, spaces, onChange }: { draft: ExtraDraft; spaces: readonly Space[]; onChange: (d: ExtraDraft) => void }) {
  const set = (patch: Partial<ExtraDraft>) => onChange({ ...draft, ...patch });
  const digits = (v: string) => v.replace(/[^\d]/g, '');
  // 台账里找不到的房号（写错了、停用了），保存前提示
  const stale = spaces.length ? splitCodes(draft.excluded).filter((c) => !resolve(c, spaces)) : [];
  return (
    <>
      <div className="space-y-3 border-t border-line pt-4" data-testid="rc-rule-vip">
        <h3 className="text-[14px] font-bold text-ink">VIP 队列（房态优化需求 6）</h3>
        <ConfirmCheck checked={draft.vipEnabled} onChange={(v) => set({ vipEnabled: v })}>
          开单时可以勾「加入 VIP 队列」：先开房、等技师的客人里 VIP 先排；VIP 也能点钟（指定技师）。关掉以后开单不再给勾（默认开，待确认）
        </ConfirmCheck>
        <ConfirmCheck checked={draft.vipByGrade} onChange={(v) => set({ vipByGrade: v })}>
          同是 VIP 的，会员等级高的先排，等级一样再按登记先后；不勾就只按登记先后（默认勾，待确认）
        </ConfirmCheck>
        <Field label="VIP 候排提醒（分钟）" htmlFor="rc-rule-vip-alert" hint="VIP 开了房、超过这么久还没排到技师，房态中心标红提醒；填 0 不提醒（默认 10，待确认）" className="max-w-xs">
          <Input id="rc-rule-vip-alert" inputMode="numeric" className="num" value={draft.vipAlert} onChange={(e) => set({ vipAlert: digits(e.target.value) })} data-testid="rc-rule-vip-alert" />
        </Field>
      </div>

      <div className="space-y-2 border-t border-line pt-4" data-testid="rc-rule-auto-excluded">
        <h3 className="text-[14px] font-bold text-ink">不加入自动排房的房间（房态优化需求 10）</h3>
        <p className="text-[12.5px] text-ink-3">开单不选房间时系统按房型挑一间空闲的；这里列的房间自动排房、排队等房都跳过（VIP 专用房、维修备用房之类），前台手动敲房号照样能开（待确认）。</p>
        <Field label="房号" htmlFor="rc-rule-excluded" hint="多个用顿号分开，例如 S301、S302；空 = 所有房间都参加自动排房" className="max-w-xl">
          <Input id="rc-rule-excluded" value={draft.excluded} onChange={(e) => set({ excluded: e.target.value })} placeholder="例如 S301、S302" data-testid="rc-rule-excluded" />
        </Field>
        {stale.length > 0 && <p className="text-[12.5px] text-warn">「{stale.join('、')}」在台账里找不到了（停用或改了房号），保存前删掉或改成现在的房号。</p>}
      </div>

      <div className="space-y-3 border-t border-line pt-4" data-testid="rc-rule-room-price">
        <h3 className="text-[14px] font-bold text-ink">按导入的房间价格结房费（店主 2026-12-11）</h3>
        <ConfirmCheck checked={draft.priceEnabled} onChange={(v) => set({ priceEnabled: v })}>
          房间结束（退房、自动转待清）时按价目表「房间价格」里这类房的价结房费：从开房到结束算时间，起步价含的时间以内收起步价，超时按超时价一段一段加、有封顶的不超封顶；
          退房时先把房费给前台看、确认了才退，房费记进先登记的那位客人的消费里。价目表里没有这类房间价格的，照下面「房间按时间计费」的规则（默认开，待确认）
        </ConfirmCheck>
        <p className="text-[12.5px] text-ink-3" data-testid="rc-rule-party-price">
          开单即占用的轰趴房、派对房也看这一项：房号写在价目表「轰趴房」里的，结束使用时按那几档（6 小时、12 小时、包天）收一条房费——盖得住用的时间的几档里收最便宜的一档，包天算 24
          小时，超出最长一档的一档一档收，宽限用下面这个分钟数（2026-12-11，待确认）
        </p>
        <Field label="超时宽限（分钟）" htmlFor="rc-rule-price-grace" hint="超出起步价含的时间不到这么多分钟不加收；超了的从起步时间满了开始算（默认 10，待确认）" className="max-w-xs">
          <Input
            id="rc-rule-price-grace"
            inputMode="numeric"
            className="num"
            value={draft.priceGrace}
            onChange={(e) => set({ priceGrace: digits(e.target.value) })}
            data-testid="rc-rule-price-grace"
          />
        </Field>
      </div>
      <div className="space-y-2 border-t border-line pt-4" data-testid="rc-rule-overnight">
        <h3 className="text-[14px] font-bold text-ink">今日过夜标准（店主 2026-12-15）</h3>
        <p className="text-[12.5px] text-ink-3">
          房费照上面的价照常算。退房、收银台结账时，系统把这间房客人的按摩（价目表按摩那几个板块，打折、改价以后的）加起来：到了这个数，前厅可以点「免房费（已达过夜标准）」把这间房的房费免掉；
          没到不能免，房费那一行也不能赠送、打折、改价。空着就是不设，一律不能免。
        </p>
        <Field label="按摩满多少（元）" htmlFor="rc-rule-overnight" hint="改了马上按新的算；已经免了的不变" className="max-w-xs">
          <MoneyInput id="rc-rule-overnight" value={draft.overnight} onChange={(e) => set({ overnight: e.target.value })} placeholder="不设" data-testid="rc-rule-overnight" />
        </Field>
        <UnpricedRooms />
      </div>
      <div className="space-y-3 border-t border-line pt-4" data-testid="rc-rule-inspect">
        <h3 className="text-[14px] font-bold text-ink">待查（店主 2026-12-14）</h3>
        <ConfirmCheck checked={draft.inspectStep} onChange={(v) => set({ inspectStep: v })}>
          清洁完成以后要查房：待清 → 清洁完成 → 待查 → 查房完成 →
          空闲。待清的派给清房员、待查的派给查房员（房态页上各有名单、一键分配）；查房完成以前不能开房。关掉以后清洁完成直接空闲（默认开，待确认）
        </ConfirmCheck>
      </div>
    </>
  );
}

/** 需求 2：技师房里在「房间价格」对不上价的（房费照旧规则算，没设的不收），提醒店主补价 */
function UnpricedRooms() {
  const q = useQuery({
    queryKey: ['admin', 'room-center-rules', 'unpriced-rooms'],
    queryFn: () => api.get<{ spaceId: number; code: string; category: string }[]>('/api/admin/room-center-rules/unpriced-rooms'),
  });
  if (!q.data?.length) return null;
  return (
    <Notice tone="warning" title={`${q.data.length} 间技师房在「房间价格」里对不上价`} data-testid="rc-rule-unpriced">
      {q.data.map((r) => `${r.code}（${r.category}）`).join('、')}：这些房退房时照「房间按时间计费」的规则收，没设的不收房费。请在价目表「房间价格」里补上这类房的价（房号或房型名对上就行）。
    </Notice>
  );
}
