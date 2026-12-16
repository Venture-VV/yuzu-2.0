/**
 * 收银台（CashierDeskPage）底部的两块：左边命令栏（项目 / 命令匹配、就地问一句、输入框、F 键一排、更多），右边结账区（主按钮跟着步骤走）。
 * 只管画：状态、处理函数、按键（连输入框里的按键）都在 CashierDeskPage 里，这里全靠 props。
 */
import { serviceFeeText } from '@shared/table-charges';
import type { ChangeEvent, Dispatch, KeyboardEvent as ReactKeyboardEvent, RefObject, SetStateAction } from 'react';
import { Hash } from 'lucide-react';
import { checkoutReceivedOf, type CheckoutDetail } from '@shared/checkout';
import type { VisitDetail } from '@shared/frontdesk';
import { collectSplitOf, dueWithStays, payScopeLabel, skipCodesOf, type CollectSplit, type DoneSplit, type StayLine } from './cashierDeskStay';
import { codesText, goLabelOf } from './cashierDeskGoLabel';
import { formatYuan } from '@shared/money';
import { pinyinInitials } from '@shared/pinyin-initials';
import type { ServiceItem } from '@shared/types';
import { cn } from '../../lib/utils';
import { Money } from '../../components/Money';
import { Button, Kbd } from '../../components/ui';
import type { CashierDeskScan } from './cashierDeskActions';
import { itemDirect, rowLabel, type Ask, type Cmd, type Mate, type PayMethod, type PayMethods, type PayStep } from './cashierDeskModel';
import type { usePayRows } from '../frontdesk/payments';
import type { useFrontdeskOp } from '../frontdesk/pending';
import { collectNowOf, settleDeltaNote } from './cashierDeskPrepay';
import type { TeamLeavePlan } from '@shared/group-reception';
import { leaveCollectOf, leaveDueNote, leaveRoundOffText, type LeaveDone } from './cashierDeskTeamLeave';
import { awayCodes, awayMinutesLabel, awayPlanLine, type AwayDone, type AwayPlan } from './cashierDeskAway';
import { DeskStatusRow, type DeskStatus } from './CashierDeskStatus';
import { CashierDeskAllCmds } from './CashierDeskAllCmds';
import { HeldPayNote, type HeldPay } from './cashierDeskHeld';
import type { DeskFix, PayByLeaveView } from './cashierDeskPayByLeave';

/** 底部左边：命令栏（敲牌号、「/」敲命令、敲项目名加项目、就地问一句）+ F 键一排 + 全部功能（CX84：分组、有说明、能搜） */
export function CashierDeskCommandBar({
  inputRef,
  onSearchChange,
  onSearchKeyDown,
  v,
  q,
  cmd,
  cmdMatches,
  cmdPick,
  runCmd,
  itemQ,
  itemMatches,
  itemPick,
  addItem,
  ask,
  askCur,
  askText,
  askDone,
  paying,
  payText,
  payStep,
  payRemain,
  payMethod,
  barCmds,
  moreCmds,
  pinned,
  savePinned,
  movePinned,
  barEdit,
  setBarEdit,
  moreOpen,
  setMoreOpen,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  onSearchChange: (e: ChangeEvent<HTMLInputElement>) => void;
  onSearchKeyDown: (e: ReactKeyboardEvent<HTMLInputElement>) => void;
  v: VisitDetail | null;
  q: string;
  cmd: string;
  cmdMatches: Cmd[];
  cmdPick: Cmd | undefined;
  runCmd: (id: string) => void;
  itemQ: string;
  itemMatches: ServiceItem[];
  itemPick: ServiceItem | undefined;
  addItem: (i: ServiceItem) => Promise<void>;
  ask: Ask | null;
  askCur: number;
  askText: string;
  askDone: (value: string | null) => void;
  paying: boolean;
  payText: string;
  payStep: PayStep | null;
  payRemain: number;
  payMethod: PayMethod;
  barCmds: Cmd[];
  moreCmds: Cmd[];
  pinned: string[];
  savePinned: (next: string[]) => void;
  movePinned: (id: string, delta: number) => void;
  barEdit: boolean;
  setBarEdit: (x: boolean) => void;
  moreOpen: boolean;
  setMoreOpen: Dispatch<SetStateAction<boolean>>;
}) {
  return (
    <div className="relative min-w-0 flex-1 basis-full lg:basis-[420px]">
      {itemQ && (
        <div className="mb-2 flex flex-wrap items-center gap-1.5 text-[12.5px]" data-testid="item-matches">
          {itemMatches.length ? (
            itemMatches.map((i) => (
              <button
                key={i.id}
                type="button"
                onClick={() => void addItem(i)}
                className={cn('flex h-9 items-center gap-2 rounded-full border px-3 font-semibold', i.id === itemPick?.id ? 'border-pine bg-pine text-paper' : 'border-line bg-card text-ink-2')}
              >
                {i.name} <span className="num opacity-80">{formatYuan(i.price)}</span>
                {!itemDirect(i) && <span className="opacity-70">进补单台</span>}
              </button>
            ))
          ) : (
            <span className="font-semibold text-clay">没有叫「{itemQ}」的项目</span>
          )}
          <span className="text-ink-3">
            <Kbd>↑</Kbd> <Kbd>↓</Kbd> 选 · <Kbd>Enter</Kbd> 加到 {v?.tag.code} · <Kbd>Esc</Kbd> 取消
          </span>
        </div>
      )}
      {cmd && (
        <div className="mb-2 flex flex-wrap items-center gap-1.5 text-[12.5px]" data-testid="cmd-matches">
          {cmdMatches.length ? (
            cmdMatches.slice(0, 10).map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => runCmd(c.id)}
                className={cn('h-8 rounded-full border px-3 font-semibold', c.id === cmdPick?.id ? 'border-pine bg-pine text-paper' : 'border-line bg-card text-ink-2')}
              >
                /{pinyinInitials(c.name)} {c.name} {c.key && <span className="num opacity-70">{c.key}</span>}
              </button>
            ))
          ) : (
            <span className="font-semibold text-clay">没有「{cmd}」这个命令</span>
          )}
        </div>
      )}
      {ask && (
        <div className="mb-2 rounded-[14px] border border-pine bg-card px-3.5 py-3 shadow-lift" role="group" aria-label={ask.title} data-testid="ask-panel">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="text-[14px] font-bold">{ask.title}</span>
            <span className="text-[13px] text-ink-2">{ask.prompt}</span>
            <span className="ml-auto text-[12px] text-ink-3">
              {ask.options?.length ? (
                <>
                  <Kbd>↑</Kbd> <Kbd>↓</Kbd> 或数字键选 ·{' '}
                </>
              ) : null}
              <Kbd>Enter</Kbd> 确定 · <Kbd>Esc</Kbd> 取消
            </span>
          </div>
          {ask.live && (
            <p className="num mt-1.5 text-[13px] font-semibold text-ink" data-testid="ask-live">
              {ask.live(askText)}
            </p>
          )}
          {!!ask.options?.length && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {ask.options.slice(0, 9).map((o, i) => (
                <button
                  key={o.value}
                  type="button"
                  onClick={() => askDone(o.value)}
                  className={cn(
                    'flex min-h-9 items-center gap-2 rounded-[10px] border px-3 py-1 text-left text-[13px]',
                    i === askCur && !askText ? 'border-pine bg-pine-tint' : 'border-line bg-paper-2',
                  )}
                >
                  <span className="num text-ink-3">{i + 1}</span>
                  <span>
                    <span className="block font-semibold">{o.label}</span>
                    {o.sub && <span className="block text-[12px] text-ink-3">{o.sub}</span>}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      <div className="relative">
        <Hash className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-ink-3" />
        <input
          ref={inputRef}
          value={ask ? askText : paying ? payText : cmd || itemQ || q}
          onChange={onSearchChange}
          onKeyDown={onSearchKeyDown}
          placeholder={
            ask
              ? (ask.placeholder ?? (ask.options?.length ? '按数字键选，或 ↑ ↓ 再回车' : ''))
              : !paying
                ? '敲牌号回车或滴卡打开 · 敲项目名加项目 · 敲 / 输命令'
                : payStep
                  ? payStep.kind === 'scan'
                    ? '等待扫码：扫客人的付款码'
                    : '收完照 POS 小票或支付凭证输参考号 / 单号（4–32 位，必填），回车'
                  : payRemain <= 0
                    ? '已收齐，回车结清'
                    : payMethod.id === 'cash'
                      ? '敲客人给的钱，回车自动算找零；直接回车 = 收刚好'
                      : payMethod.id === 'hkd'
                        ? '敲客人给的港元，回车'
                        : payMethod.id === 'wechat' || payMethod.id === 'alipay'
                          ? '收款机或扫码牌上到账了再回车登记；要分开收就敲这一笔的金额'
                          : '直接回车收全部；要分开收就敲这一笔的金额'
          }
          aria-label={paying ? '这一笔的金额、付款码或参考号' : '牌号或命令'}
          inputMode="text"
          autoComplete="off"
          className="num h-14 w-full rounded-[14px] border border-line-strong bg-card pr-4 pl-12 text-[20px] font-bold outline-none placeholder:text-[14px] placeholder:font-normal placeholder:text-ink-4 focus:border-pine"
          data-testid="cashier-search"
        />
      </div>
      <div className="mt-2 hidden flex-wrap items-center gap-1.5 md:flex" data-testid="fkey-bar">
        {barCmds.map((c, i) => (
          <span key={c.id} className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => runCmd(c.id)}
              className="flex h-8 items-center gap-1.5 rounded-full border border-line bg-card px-2.5 text-[12.5px] font-semibold text-ink-2 hover:border-line-strong"
            >
              {c.key && <Kbd>{c.key}</Kbd>} {c.name}
            </button>
            {barEdit && (
              <>
                <button type="button" onClick={() => movePinned(c.id, -1)} disabled={i === 0} aria-label={`${c.name} 往前挪`} className="h-8 w-6 text-[13px] text-ink-3 disabled:opacity-30">
                  ←
                </button>
                <button
                  type="button"
                  onClick={() => movePinned(c.id, 1)}
                  disabled={i === barCmds.length - 1}
                  aria-label={`${c.name} 往后挪`}
                  className="h-8 w-6 text-[13px] text-ink-3 disabled:opacity-30"
                >
                  →
                </button>
                <button type="button" onClick={() => savePinned(pinned.filter((x) => x !== c.id))} className="h-8 px-1 text-[12px] font-semibold text-ink-3">
                  收起
                </button>
              </>
            )}
          </span>
        ))}
        <button
          type="button"
          onClick={() => setMoreOpen((x) => !x)}
          aria-expanded={moreOpen}
          className="flex h-8 items-center gap-1.5 rounded-full border border-pine bg-pine-tint px-3 text-[12.5px] font-bold text-pine"
          data-testid="cmd-more"
        >
          全部功能 <span className="num">{barCmds.length + moreCmds.length}</span>
        </button>
        {barEdit && (
          <button
            type="button"
            onClick={() => setBarEdit(false)}
            className="flex h-8 items-center rounded-full border border-pine px-2.5 text-[12.5px] font-semibold text-pine"
            data-testid="bar-edit-done"
          >
            完成
          </button>
        )}
      </div>
      {/* 窄屏、平板上 F 键那一排不显示：常显一个「命令」按钮，点开是全部命令（CX59 G6） */}
      <button
        type="button"
        onClick={() => setMoreOpen((x) => !x)}
        aria-expanded={moreOpen}
        className="mt-2 flex h-11 w-full items-center justify-center gap-2 rounded-[12px] border border-line bg-card text-[14px] font-semibold text-ink-2 md:hidden"
        data-testid="cmd-narrow"
      >
        全部功能 <span className="num text-ink-3">{barCmds.length + moreCmds.length}</span>
      </button>
      {barEdit && <p className="mt-1 text-[12px] text-ink-3">用 ← → 调顺序，可以收起或放到外面；F 键跟着命令走，不跟位置。设置存在这台电脑上。</p>}
      {moreOpen && <CashierDeskAllCmds cmds={[...barCmds, ...moreCmds]} runCmd={runCmd} close={() => setMoreOpen(false)} barEdit={barEdit} pinned={pinned} savePinned={savePinned} />}
    </div>
  );
}

/** 前台体验 02：一走一留这一笔怎么分的几行（核对和完成页同一套）：离场结清、买单不离场（留场预付）、本次不结 */
function CollectSplitRows({ split, at, total = false }: { split: CollectSplit; at: 'settle' | 'done'; total?: boolean }) {
  return (
    <>
      {total && (
        <div className="flex justify-between gap-3 font-bold text-ink" data-testid={`${at}-collect`}>
          <dt>本次一共收</dt>
          <dd className="num">{formatYuan(split.total)}</dd>
        </div>
      )}
      {split.rows.map((r) => (
        <div key={r.text} className={cn('flex justify-between gap-3', r.kind === 'stay' && 'text-lake', r.kind === 'skip' && 'text-ink-3')} data-testid={`${at}-split-${r.kind}`}>
          <dt>{r.text}</dt>
          <dd className="num font-semibold">{r.amount === null ? '不收' : r.kind === 'stay' && r.amount === 0 ? '已先付够了' : formatYuan(r.amount)}</dd>
        </div>
      ))}
    </>
  );
}

/** 底部右边：结账区，主按钮跟着步骤走（结账 → 一笔笔收 → 下一位） */
export function CashierDeskCheckout({
  v,
  open,
  mates,
  payIds,
  due,
  dueShown,
  serviceFee,
  block,
  startPay,
  result,
  doneChange,
  doneOffset,
  nextGuest,
  cmdUnreturned,
  setRecordsId,
  viewCheckout,
  paying,
  op,
  pay,
  change,
  payM,
  setPayM,
  payMs,
  payMethod,
  payRemain,
  payTyped,
  payThis,
  payStep,
  payGo,
  payEsc,
  reviewing,
  depositOffset,
  depositLabel,
  showRows,
  setShowRows,
  scanOn,
  scan,
  scanWaiting,
  scanLookup,
  scanCancel,
  walletLeft,
  status,
  stays,
  invoice,
  leave = null,
  leaveDone = null,
  away = null,
  awayDone = null,
  awayBusy = false,
  unticked = [],
  tickOnly,
  tickAlso,
  held = null,
  onDropHeld,
  doneSplit = null,
  fetching = false,
  payBy = null,
}: {
  v: VisitDetail | null;
  open: boolean;
  mates: Mate[];
  payIds: number[];
  due: number | null;
  dueShown: number | null;
  /** 服务费（CX04：结账区常显「服务费 10%（自动）」；按优惠扣完以后算，收款中随登记的优惠变）；不收为 null */
  serviceFee: { bp: number; amount: number; base: number } | null;
  block: string | null;
  startPay: () => void;
  result: CheckoutDetail | null;
  doneChange: number;
  /** CX96：这次结清里押金、预付抵掉的（大字只写这次收的钱） */
  doneOffset: number;
  nextGuest: () => void;
  cmdUnreturned: (detail: CheckoutDetail) => Promise<void>;
  setRecordsId: (id: number | null) => void;
  /** 打开的手牌已结账：去历史账单里看那张结账单；没有结账单是 null */
  viewCheckout: (() => void) | null;
  paying: boolean;
  op: ReturnType<typeof useFrontdeskOp<CheckoutDetail>>;
  pay: ReturnType<typeof usePayRows>;
  change: number;
  payM: number;
  setPayM: (i: number) => void;
  payMs: PayMethods;
  payMethod: PayMethod;
  payRemain: number;
  payTyped: number | null;
  payThis: number;
  payStep: PayStep | null;
  payGo: () => void;
  payEsc: () => void;
  /** 收齐了、正在看结清汇总（CX41）：再按一次回车才结清；wait 是刚出来、回车还不算，ripe 是停够了 */
  reviewing: false | 'wait' | 'ripe';
  /** 结账时抵的押金、预付（现金类）合计 */
  depositOffset: number;
  /** 押着的是押金、预付还是都有（depositWord），写在「应收 − 预付 = 本次补」那一行 */
  depositLabel: string;
  showRows: boolean;
  setShowRows: Dispatch<SetStateAction<boolean>>;
  scanOn: boolean;
  scan: CashierDeskScan['scan'];
  scanWaiting: boolean;
  scanLookup: CashierDeskScan['scanLookup'];
  scanCancel: CashierDeskScan['scanCancel'];
  /** 会员卡这次还能扣多少（几位会员合计，已扣掉登记了的）；没会员是 null */
  walletLeft: number | null;
  /** 常驻的状态：应收变了、加入本单、锁单中、补录中、结果待确认（CX59 G2） */
  status: DeskStatus[];
  /** CX12：同组里「买单不离场」的几张此刻的全额（和离场的一起收） */
  stays: StayLine[];
  /** CX14：结清以后的发票几行 */
  invoice: string[];
  /** CX82：只勾了团员、走团员离场时的核对（还在取是 loading）；照常结账为 null */
  leave?: TeamLeavePlan | 'loading' | null;
  /** CX89：团员结账刚收完（收了多少、牌收回了、转给主手牌多少）；没有是 null */
  leaveDone?: LeaveDone | null;
  /** 外出改版 AW3：F2 进来的外出收预付（收这几张此刻的应收，收齐了锁牌）；不是为 null */
  away?: AwayPlan | null;
  /** 外出刚办完（锁了哪几张、收了多少、放在哪）；没有是 null */
  awayDone?: AwayDone | null;
  /** 外出正在提交 */
  awayBusy?: boolean;
  /** CX79：勾了主手牌、团里还没勾的在店团员：给「去办」按钮 */
  unticked?: readonly Mate[];
  /** 「去办」：只勾这几张 / 把这几张也勾上（cashierDeskTeam.ts useMateTicks） */
  tickOnly?: (ids: readonly number[]) => void;
  tickAlso?: (ids: readonly number[]) => void;
  /** 前台体验 01：这一组留着的登记过的收款（没在收款时写在按钮上面）；没有是 null */
  held?: HeldPay | null;
  onDropHeld?: () => void;
  /** 前台体验 02：刚结清的这一笔里有买单不离场的——一共收了多少、怎么分的（doneSplitOf）；没有是 null */
  doneSplit?: DoneSplit | null;
  /** 前台体验 09：结清后按了「下一位」，下一张的账还没取回来（屏上先不显示结账前的旧名单、旧金额，结账停用） */
  fetching?: boolean;
  /** 代付离场（店主 2026-12-16，cashierDeskPayByLeave.tsx）：view 是只勾了被代付的、不收钱先走时画的；fixes 是付钱的离场、被代付的没跟上时的「去办」 */
  payBy?: { view: PayByLeaveView | null; fixes: DeskFix[] } | null;
}) {
  const staysTotal = stays.reduce((n, l) => n + (l.amount ?? 0), 0);
  // 收款前的大字连买单不离场的一起算（店主 2026-12-12：原来只算离场的，看着像没收那几张的钱）
  const dueAll = dueWithStays(dueShown, payIds.length, stays);
  // 收银改版第一批：大按钮只写这一下做什么（店主 12-13「按钮上的文字太多了」，CX83）；办不了是灰的，原因在大字上面，旁边给「去办」
  const pbv = payBy?.view ?? null;
  const go = goLabelOf({ open: !!v && open, block, leave, mates, payIds, stayCodes: stays.map((l) => l.tagCode), payBy: !!pbv });
  // CX79：勾了主手牌、团里还有在店的没勾：原因写在大字上面那一行（按钮只写「还不能结」）
  const untickedNote = v && open && !leave && unticked.length > 0 ? `${codesText(unticked.map((m) => m.tagCode))} 还在店，没勾` : null;
  // CX89：团员结账收的只是自己付的：结清按钮写这个数，不写整张单的应收
  const payTotal = away ? away.total : leave && leave !== 'loading' ? leaveCollectOf(leave) : dueShown;
  // 前台体验 02：有买单不离场的，收款前、核对、按钮都写这一笔一共收多少（离场结清 + 留场预付），不只写离场的那一半
  const split =
    !away && !leave && stays.length > 0 && dueAll !== null
      ? collectSplitOf({
          leaveCodes: mates.filter((m) => payIds.includes(m.visitId)).map((m) => m.tagCode),
          leaveDue: dueShown ?? 0,
          offset: depositOffset,
          stays,
          skipCodes: skipCodesOf(mates, [...payIds, ...stays.map((l) => l.visitId)]),
        })
      : null;
  const goTotal = split ? split.total : payTotal;
  const done = result && doneSplit?.id === result.id ? doneSplit : null;
  const me = v ? mates.find((m) => m.visitId === v.id) : undefined;
  const fixes: DeskFix[] =
    !v || !open || leave
      ? []
      : payBy?.fixes.length
        ? payBy.fixes
        : unticked.length > 0
          ? [
              { key: 'tick-also', text: `把 ${codesText(unticked.map((m) => m.tagCode))} 也勾上`, run: () => tickAlso?.(unticked.map((m) => m.visitId)) },
              { key: 'tick-only', text: `先让 ${codesText(unticked.map((m) => m.tagCode))} 走`, run: () => tickOnly?.(unticked.map((m) => m.visitId)) },
            ]
          : payIds.length === 0 && stays.length === 0 && me && !me.teamLeft
            ? [{ key: 'tick-me', text: `勾上开着的这张 ${me.tagCode}`, run: () => tickAlso?.([me.visitId]) }]
            : [];
  return (
    <div className="w-full min-w-0 lg:w-[420px] lg:min-w-[320px]" data-testid="checkout-area" aria-label="结账区">
      {!result && !leaveDone && !awayDone && <DeskStatusRow items={status} />}
      {awayDone ? (
        // AW3：外出办好了：大字写收了多少预付，下面写锁了哪几张、锁多久、牌放在哪；回车下一位
        <div data-testid="pay-done" data-route="away">
          <div className="mb-2 flex items-end justify-between gap-3">
            <span className="text-[12.5px] text-ink-3">{awayDone.paid > 0 ? `已收预付${awayDone.change > 0 ? ` · 找零 ${formatYuan(awayDone.change)}` : ''}` : '没收预付'}</span>
            <Money cents={awayDone.paid} className="text-[26px] leading-none font-bold" />
          </div>
          <p className="mb-0.5 text-[13px] font-bold text-pine" data-testid="pay-done-tag">
            手牌 {awayDone.codes.join('、')} 已外出锁牌（{awayMinutesLabel(awayDone.minutes)}）
          </p>
          <p className="mb-2 text-[12.5px] text-ink-2">
            手牌放{awayDone.keepAt}；锁着期间不能挂账，客人回来打开手牌按 F2 解锁{awayDone.paid > 0 ? '，预付结账时抵' : ''}
          </p>
          <Button variant="primary" size="lg" className="h-14 w-full text-[16px]" onClick={() => nextGuest()}>
            下一位 <Kbd>Enter</Kbd>
          </Button>
        </div>
      ) : leaveDone ? (
        // CX89：团员结账收好了：和普通买单收完一样，大字写收了多少，下面写牌收回了、挂主的转给谁；回车下一位
        <div data-testid="pay-done" data-route={leaveDone.payBy ? 'pay_by_leave' : 'leave'}>
          <div className="mb-2 flex items-end justify-between gap-3">
            <span className="text-[12.5px] text-ink-3">{leaveDone.paid > 0 ? `已收款${leaveDone.change > 0 ? ` · 找零 ${formatYuan(leaveDone.change)}` : ''}` : '不用收钱'}</span>
            <Money cents={leaveDone.paid} className="text-[26px] leading-none font-bold" />
          </div>
          <p className="mb-0.5 text-[13px] font-bold text-pine" data-testid="pay-done-tag">
            手牌 {leaveDone.codes.join('、')} 已收回，可以发给下一位客人
          </p>
          <p className="mb-2 text-[12.5px] text-ink-2">
            {leaveDone.payBy
              ? `代付离场：${formatYuan(leaveDone.masterAmount)} 记到 ${leaveDone.masterTagCode ?? ''}，${leaveDone.masterTagCode ?? ''} 结账时一起付`
              : `挂主的 ${formatYuan(leaveDone.masterAmount)} 转给主手牌 ${leaveDone.masterTagCode ?? ''}，最后一起结`}
          </p>
          <Button variant="primary" size="lg" className="h-14 w-full text-[16px]" onClick={() => nextGuest()}>
            下一位 <Kbd>Enter</Kbd>
          </Button>
        </div>
      ) : result ? (
        <div data-testid="pay-done">
          <div className="mb-2 flex items-end justify-between gap-3">
            <span className="text-[12.5px] text-ink-3">已收款{doneChange > 0 ? ` · 找零 ${formatYuan(doneChange)}` : ''}</span>
            {/* CX96：大字是这次收的钱（不含押金、预付抵的，不含套餐抵扣、抹零、优惠） */}
            <span data-testid="pay-done-amount">
              <Money cents={done ? done.total : Math.max(0, checkoutReceivedOf(result.payments) - doneOffset)} className="text-[26px] leading-none font-bold" />
            </span>
          </div>
          {/* 前台体验 02：一走一留的，大字是这一笔一共收的，下面写怎么分的 */}
          {done && (
            <dl className="mb-2 space-y-0.5 text-[13px] text-ink-2" data-testid="pay-done-split">
              <CollectSplitRows split={done} at="done" />
            </dl>
          )}
          {doneOffset > 0 && (
            <p className="mb-2 text-right text-[12.5px] text-ink-3" data-testid="pay-done-offset">
              押金、预付抵了 {formatYuan(doneOffset)} · 实收 {formatYuan(checkoutReceivedOf(result.payments))}
            </p>
          )}
          {invoice.length > 0 && (
            <ul className="mb-2 space-y-0.5 text-[12.5px] text-ink-2" data-testid="pay-invoice">
              {invoice.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          )}
          <Button variant="primary" size="lg" className="h-14 w-full text-[16px]" onClick={() => nextGuest()}>
            下一位 <Kbd>Enter</Kbd>
          </Button>
          <button
            type="button"
            onClick={() => void cmdUnreturned(result)}
            className="mt-2 mr-4 h-8 text-[12.5px] font-semibold text-ink-3 underline-offset-2 hover:underline"
            data-testid="pay-unreturned"
          >
            手牌没收回？按 <Kbd>R</Kbd> 登记未交回
          </button>
          <button type="button" onClick={() => setRecordsId(result.id)} className="mt-2 h-8 text-[12.5px] font-semibold text-ink-3 underline-offset-2 hover:underline" data-testid="pay-reverse">
            结账有误，反结账（需店长授权）
          </button>
        </div>
      ) : paying ? (
        <div data-testid="pay-dock">
          {payStep ? (
            <div role="status" className="rounded-[14px] border border-pine bg-pine-tint px-3.5 py-3" data-testid="pay-wait">
              <div className="flex items-end justify-between gap-3">
                <span className="text-[14px] font-bold">{payStep.kind === 'scan' ? '等待扫码' : `等待 ${payStep.label} 收款`}</span>
                <Money cents={payStep.amount} className="text-[22px] leading-none font-bold" />
              </div>
              {payStep.kind === 'pos' ? (
                <p className="mt-1.5 text-[12.5px] text-ink-2" data-testid="pay-pos-hint">
                  {payStep.method === 'wechat' || payStep.method === 'alipay'
                    ? `用收款机或扫码牌收${payStep.label}，到账后照支付凭证在左边输入框输单号（4–32 位）再按 Enter；没输单号不记这一笔、不结账`
                    : payStep.refRequired
                      ? `${payStep.label}的参考号 / 交易号必填：照 POS 小票或支付凭证在左边输入框输（4–32 位）再按 Enter；没输不记这一笔、不结账`
                      : '在 POS 机上刷卡或扫码。收完照 POS 小票在左边输入框输参考号（4–32 位，必填）再按 Enter'}
                </p>
              ) : scan.uncertain ? (
                <p className="mt-1.5 text-[12.5px] font-semibold text-clay" data-testid="scan-uncertain">
                  这一笔{scan.uncertain.amountCents !== payStep.amount ? `（${formatYuan(scan.uncertain.amountCents)}）` : ''}
                  发出去了，没收到结果，不能断定扣没扣客人的钱。先查回；查不到再撤销这次扫码（撤销以后才能换收款方式）。
                </p>
              ) : scan.busy ? (
                <p className="mt-1.5 text-[12.5px] text-ink-2">正在向支付方收款，请稍等…</p>
              ) : scan.tx ? (
                <p className="mt-1.5 text-[12.5px] text-ink-2" data-testid="scan-paying">
                  客人正在手机上输密码，每 3 秒查一次，最多等 1 分钟{Date.now() > scan.pollUntil ? '。等太久了，按 Enter 再查一次' : '…'}
                </p>
              ) : (
                <p className="mt-1.5 text-[12.5px] text-ink-2">{scanOn ? '金额已定，不用再输，请扫客人付款码' : '扫码通道没开：这一笔不能扫码收，按 Esc 换方式'}</p>
              )}
              {payStep.kind === 'scan' && scan.error && (
                <p className="mt-1.5 text-[12.5px] font-semibold text-clay" data-testid="scan-error">
                  {scan.error}
                </p>
              )}
              <div className="mt-2.5 flex gap-2">
                {payStep.kind === 'scan' && scan.uncertain ? (
                  <>
                    <Button variant="primary" className="min-w-0 flex-1" onClick={() => void scanLookup()} disabled={scan.busy} data-testid="scan-lookup">
                      查回 <Kbd>Enter</Kbd>
                    </Button>
                    <Button variant="accent" onClick={() => void scanCancel()} disabled={scan.busy} data-testid="scan-cancel">
                      撤销这次扫码
                    </Button>
                  </>
                ) : (
                  <>
                    <Button variant="primary" className="min-w-0 flex-1" onClick={payGo} disabled={payStep.kind === 'scan' && scan.busy} data-pay-confirm>
                      {payStep.kind === 'pos' ? '记下交易号' : scan.tx ? '再查一次' : '确认付款码'} <Kbd>Enter</Kbd>
                    </Button>
                    {payStep.kind === 'scan' && scan.tx ? (
                      <Button variant="accent" onClick={() => void scanCancel()} disabled={scan.busy} data-testid="scan-cancel">
                        撤销这次扫码
                      </Button>
                    ) : (
                      <Button variant="secondary" onClick={payEsc} disabled={payStep.kind === 'scan' && scanWaiting}>
                        改金额 <Kbd>Esc</Kbd>
                      </Button>
                    )}
                  </>
                )}
              </div>
            </div>
          ) : (
            <>
              <div className="mb-2 flex items-end justify-between gap-3">
                <span className="text-[12.5px] text-ink-3">
                  {payRemain <= 0 && (pay.rows.length > 0 || due === 0) ? (change > 0 ? `已收齐 · 找零 ${formatYuan(change)}` : '已收齐') : '待收'} · <Kbd>↑</Kbd> <Kbd>↓</Kbd> 或 <Kbd>⌥</Kbd>{' '}
                  数字换方式
                </span>
                <span data-testid="checkout-due">
                  <Money cents={payRemain} className="text-[26px] leading-none font-bold" />
                </span>
              </div>
              {/* 团员结账：服务费已在自己付的里（CX94），不写整张单的服务费那一行（原来写「基数 ¥0.00」看不懂） */}
              {v && open && serviceFee && !leave && <ServiceFeeNote fee={serviceFee} />}
              {/* AW3：外出收预付只收这几张此刻的应收，收齐了锁牌 */}
              {away && (
                <p className="mb-2 text-[13px] font-semibold text-pine" data-testid="pay-away-note">
                  外出收预付 · {codesText(awayCodes(away))} · {awayPlanLine(away)} · 收齐了锁牌
                </p>
              )}
              {/* CX89：团员结账只收他自己付的，挂主的不收 */}
              {leave && leave !== 'loading' && (
                <p className="mb-2 text-[13px] font-semibold text-pine" data-testid="pay-leave-note">
                  只收 {codesText(leave.splits.map((x) => x.tagCode))} 自己付的{leaveRoundOffText(leave)} · 挂主的 {formatYuan(leave.masterAmount)} 转给主手牌 {leave.splits[0]?.masterTagCode ?? ''}
                </p>
              )}
              {/* CX12：买单不离场的几张另起一节，要收的 = 离场的应收 + 买单不离场的全额 */}
              {v && open && stays.length > 0 && (
                <div className="mb-2 rounded-[10px] border border-lake/40 bg-lake-soft px-3 py-2 text-[13px]" data-testid="stay-lines">
                  <p className="font-bold text-lake">买单不离场</p>
                  {stays.map((l) => (
                    <p key={l.visitId} className="flex justify-between gap-3">
                      <span className="num">{l.tagCode}</span>
                      <span className="num font-semibold">{l.amount === null ? '算着…' : l.amount > 0 ? formatYuan(l.amount) : '已先付够了'}</span>
                    </p>
                  ))}
                  {dueShown !== null && (
                    <p className="mt-1 flex justify-between gap-3 border-t border-lake/30 pt-1 font-bold" data-testid="stay-total">
                      <span>一共要收</span>
                      <span className="num">{formatYuan(dueShown + staysTotal)}</span>
                    </p>
                  )}
                </div>
              )}
              <div className="mb-2 flex flex-wrap gap-1.5" data-testid="pay-methods">
                {payMs.list.map((m, i) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setPayM(i)}
                    disabled={!!payMs.offOf(m)}
                    title={payMs.offOf(m) ?? undefined}
                    aria-pressed={i === payM}
                    data-pay={m.id}
                    className={cn(
                      'flex h-9 items-center gap-1.5 rounded-full border px-3 text-[13px] font-semibold disabled:cursor-not-allowed disabled:border-dashed disabled:bg-paper-2 disabled:text-ink-4',
                      i === payM ? 'border-pine bg-pine text-paper' : 'border-line bg-card text-ink-2',
                    )}
                  >
                    <span className="num opacity-70">{i + 1}</span> {m.label}
                    {/* 会员卡上标这次还能扣多少（I14）；扣不了的淡下来，点了说原因 */}
                    {m.id === 'wallet' && walletLeft !== null && (
                      <span className={cn('num text-[12px]', walletLeft > 0 ? 'opacity-80' : 'opacity-50')} data-testid="pay-wallet-left" data-left={walletLeft}>
                        · {walletLeft > 0 ? `可扣 ${formatYuan(walletLeft)}` : '余额不足 ¥0'}
                      </span>
                    )}
                  </button>
                ))}
              </div>
              {/* 通道没开（还在查、没查到也算）：扫码支付是灰的，写明为什么、钱怎么收（需求方 2026-12-01「修」） */}
              {payMs.scanOff && (
                <p className="mb-2 text-xs text-ink-3" data-testid="pay-scan-off">
                  {payMs.scanOff}
                </p>
              )}
              {/* 收银台改版 CX74：通道开着但出了故障，服务端自动放开了手工登记微信 / 支付宝 */}
              {payMs.faultNote && (
                <p className="mb-2 text-xs font-semibold text-clay" data-testid="pay-scan-fault">
                  {payMs.faultNote}
                </p>
              )}
              {reviewing && (
                <div role="status" className="mb-2 rounded-[14px] border border-pine bg-pine-tint px-3.5 py-3" data-testid="settle-summary" data-ripe={reviewing === 'ripe'}>
                  <p className="text-[14px] font-bold text-ink">收齐了，核对一下再结清</p>
                  <dl className="mt-1.5 space-y-0.5 text-[13px] text-ink-2">
                    {split ? (
                      <CollectSplitRows split={split} at="settle" total />
                    ) : (
                      <div className="flex justify-between gap-3">
                        {/* CX89：团员结账只收自己付的，不写整张单的应收 */}
                        <dt>{away ? '外出预付' : leave && leave !== 'loading' ? '自己付的' : '应收'}</dt>
                        <dd className="num font-semibold text-ink">{formatYuan(payTotal ?? 0)}</dd>
                      </div>
                    )}
                    {pay.rows.map((r, i) => (
                      <div key={r.id} className="flex justify-between gap-3">
                        <dt>{rowLabel(r)}</dt>
                        <dd className="num">{formatYuan(pay.rowCents[i] ?? 0)}</dd>
                      </div>
                    ))}
                    {pay.overScan > 0 && (
                      <div className="flex justify-between gap-3 font-bold text-clay" data-testid="settle-overscan">
                        <dt>多扫，结清后自动原路退回</dt>
                        <dd className="num">{formatYuan(pay.overScan)}</dd>
                      </div>
                    )}
                    {change > 0 && (
                      <div className="flex justify-between gap-3 font-bold text-ink" data-testid="settle-change">
                        <dt>找零</dt>
                        <dd className="num">{formatYuan(change)}</dd>
                      </div>
                    )}
                  </dl>
                  <p className="mt-1.5 text-[12px] text-ink-3">
                    <Kbd>Enter</Kbd> {away ? '锁牌' : '结清'} · <Kbd>Esc</Kbd> 回去改收款
                  </p>
                </div>
              )}
              {pay.rows.length > 0 && !reviewing && (
                <p className="mb-2 flex flex-wrap items-center gap-x-2 text-[12.5px] text-ink-3" data-testid="pay-got">
                  已收：
                  {pay.rows.map((r, i) => (
                    <span key={r.id} className="font-semibold text-ink-2">
                      {rowLabel(r)} {pay.rowCents[i] !== null && pay.rowCents[i] !== undefined ? formatYuan(pay.rowCents[i]!) : '没填'}
                    </span>
                  ))}
                  <button type="button" onClick={() => setShowRows((x) => !x)} className="font-semibold text-pine underline-offset-2 hover:underline">
                    {showRows ? '收起' : '改这几笔'}
                  </button>
                </p>
              )}
              {/* 结果待确认时收款锁住，大字写清（CX47）：查回或确认作废以后才放开 */}
              {op.locked ? (
                <div role="alert" className="rounded-[14px] border border-clay bg-clay-soft px-3.5 py-3 text-center" data-testid="pay-locked">
                  <p className="text-[18px] font-bold text-clay">先查回，不要再收钱</p>
                  <p className="mt-1 text-[12.5px] text-ink-2">这一单结账结果待确认：在上面「结果待确认」里查回或确认作废以后才能再收</p>
                </div>
              ) : (
                <Button variant="primary" size="lg" className="h-14 w-full text-[16px]" onClick={payGo} disabled={op.busy || awayBusy || reviewing === 'wait'} data-testid="pay-go">
                  {op.busy || awayBusy
                    ? away
                      ? '正在锁牌…'
                      : '正在结账…'
                    : reviewing
                      ? `${away ? '收预付并锁牌' : '结清'} ${goTotal !== null ? formatYuan(goTotal) : ''}`
                      : payRemain <= 0 && (pay.rows.length > 0 || due === 0)
                        ? `${away ? '收预付并锁牌' : '确认结账'} ${goTotal !== null ? formatYuan(goTotal) : ''}`
                        : payMethod.id === 'cash' && payTyped !== null && payTyped > payRemain
                          ? `人民币现金 收 ${formatYuan(payTyped)} · 找零 ${formatYuan(payTyped - payRemain)}`
                          : payMethod.id === 'wechat' || payMethod.id === 'alipay'
                            ? `${payMethod.label} 到账登记 ${formatYuan(payThis)}`
                            : `${payMethod.label} 收 ${formatYuan(payThis)}`}{' '}
                  <Kbd>Enter</Kbd>
                </Button>
              )}
            </>
          )}
        </div>
      ) : (
        <>
          {v && open && leave ? (
            // CX82：团员离场：大字是这次收的（这几张自己付的、扣掉已预付的），下面写本人应付与转给主手牌；不写单独结清的数
            <>
              <div className="mb-2 flex items-end justify-between gap-3">
                <span className="text-[12.5px] text-ink-3">{leave === 'loading' ? '这次收' : `手牌 ${leave.splits.map((x) => x.tagCode).join('、')} · 这次收`}</span>
                {leave === 'loading' ? (
                  <span className="text-[13px] text-ink-3">算着…</span>
                ) : (
                  <span data-testid="checkout-due" data-leave="1">
                    <Money cents={leaveCollectOf(leave)} size="key" className="text-[26px] leading-none" />
                  </span>
                )}
              </div>
              {leave !== 'loading' && (
                <p className="mb-2 text-right text-[12.5px] text-ink-3" data-testid="checkout-leave-split">
                  {leaveDueNote(leave)}
                </p>
              )}
            </>
          ) : v && open && pbv ? (
            // 代付离场：不收钱，大字写记到付钱那张上的（这几张此刻应收扣掉自己押着的），下面写牌当场收回
            <>
              <div className="mb-2 flex items-end justify-between gap-3">
                <span className="text-[12.5px] text-ink-3">
                  手牌 {codesText(pbv.codes)} · 记到 {pbv.payerCodes.join('、')}
                </span>
                {pbv.amount === null ? (
                  <span className="text-[13px] text-ink-3">算着…</span>
                ) : (
                  <span data-testid="checkout-due" data-pay-by-leave="1">
                    <Money cents={pbv.amount} size="key" className="text-[26px] leading-none" />
                  </span>
                )}
              </div>
              <p className="mb-2 text-right text-[12.5px] text-ink-3" data-testid="checkout-pay-by-leave">
                不收钱，{pbv.payerCodes.join('、')} 结账时一起付；手牌当场收回，可以再发
              </p>
            </>
          ) : (
            <>
              <div className="mb-2 flex items-end justify-between gap-3">
                <span
                  className={untickedNote ? 'text-[13px] font-bold text-clay' : 'text-[12.5px] text-ink-3'}
                  role={untickedNote ? 'status' : undefined}
                  data-testid={untickedNote ? 'checkout-unticked' : fetching && !v ? 'checkout-fetching' : undefined}
                >
                  {untickedNote
                    ? untickedNote
                    : v && !open && viewCheckout
                      ? '这张手牌已结账'
                      : !v || !open
                        ? fetching && !v
                          ? '正在取下一位的账，取到了再结'
                          : '还没打开手牌'
                        : payScopeLabel({ mates: mates.length, leaveCodes: mates.filter((m) => payIds.includes(m.visitId)).map((m) => m.tagCode), stayCodes: stays.map((l) => l.tagCode) })}
                </span>
                {v && open && dueAll !== null && go.amount && (
                  // 店主 2026-12-14 验收（CX96）：押着押金、预付的，大字写这次还要收的（应收减掉押着的），不写抵扣以前的数；怎么算的写在下面一行
                  <span data-testid="checkout-due" data-stays={staysTotal} data-offset={depositOffset}>
                    <Money cents={collectNowOf(dueAll, dueShown, depositOffset)} size="key" className="text-[26px] leading-none" />
                  </span>
                )}
              </div>
              {/* 有买单不离场的：大字下面拆开写，买单不离场的记成那几张的预付、离场时抵（CX12） */}
              {v && open && split && (
                <p className="mb-2 text-right text-[12.5px] text-ink-3" data-testid="checkout-due-split">
                  {/* 留场预付记成那张手牌的预付、离场时抵：右边小票「买单不离场」一节写着 */}
                  {split.rows.map((r, i) => `${i === 0 ? '' : r.kind === 'skip' ? ' · ' : ' + '}${r.text}${r.amount === null ? '' : ` ${formatYuan(r.amount)}`}`).join('')}
                </p>
              )}
              {v && open && serviceFee && <ServiceFeeNote fee={serviceFee} />}
              {/* 押着押金、预付的：写清怎么算的——应收减押着的，这次补多少、退多少（CX08、CX96） */}
              {v && open && dueShown !== null && depositOffset > 0 && (
                <p className="mb-2 text-right text-[13px] font-bold text-lake" data-testid="checkout-delta">
                  {settleDeltaNote(dueShown, depositOffset, depositLabel)}
                </p>
              )}
            </>
          )}
          {/* 不能结账的原因（只有买单不离场的 F12 收那几张的全额，CX11；一张都没勾的写在按钮上、还有团员没勾的写在大字上面那一行，这里不写，免得收银机 1280×720 上把三栏挤矮），下面是「去办」 */}
          {block && v && open && payIds.length > 0 && !(unticked.length > 0 && !leave) && (
            <p role="status" className="mb-2 rounded-[10px] bg-clay-soft px-3 py-2 text-[13px] leading-snug font-semibold text-clay" data-testid="checkout-block">
              {block}
            </p>
          )}
          {fixes.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-2" data-testid="checkout-fixes">
              {fixes.map((f) => (
                <Button key={f.key} variant="secondary" className="min-w-0 flex-1 basis-[150px]" onClick={f.run} data-testid={`checkout-fix-${f.key}`}>
                  <span className="min-w-0 truncate">{f.text}</span>
                </Button>
              ))}
            </div>
          )}
          {/* 前台体验 01：登记过的收款留着，写清已登记多少、还差多少（不按全额再收一遍） */}
          {held && v && open && (
            <HeldPayNote
              held={held}
              due={leave ? (leave === 'loading' ? null : leaveCollectOf(leave)) : dueAll === null ? null : collectNowOf(dueAll, dueShown, depositOffset)}
              onDrop={() => onDropHeld?.()}
            />
          )}
          {v && !open && viewCheckout ? (
            <Button variant="primary" size="lg" className="h-14 w-full text-[16px]" onClick={viewCheckout} data-testid="checkout-view">
              看结账单 <Kbd>Enter</Kbd>
            </Button>
          ) : (
            <Button
              variant="primary"
              size="lg"
              className="h-14 w-full text-[16px]"
              onClick={startPay}
              disabled={go.off}
              title={go.text}
              data-testid="checkout-start"
              data-route={leave ? 'leave' : pbv ? 'pay_by_leave' : payIds.length === 0 && stays.length > 0 ? 'stay' : 'pay'}
            >
              <span className="min-w-0 truncate">{held && !go.off ? '接着收' : go.text}</span> <Kbd>F12</Kbd>
            </Button>
          )}
        </>
      )}
    </div>
  );
}

/** 结账区常显的服务费（CX04、CX05）：「服务费 10%（自动）¥x · 基数 ¥y」，基数是优惠都扣完以后的消费（CX03） */
function ServiceFeeNote({ fee }: { fee: { bp: number; amount: number; base: number } }) {
  return (
    <p className="mb-2 flex justify-between gap-2 text-[12.5px] text-ink-3" data-testid="checkout-service-fee">
      <span>
        {serviceFeeText(fee.bp)}（自动）· 基数 {formatYuan(fee.base)}
      </span>
      <Money cents={fee.amount} />
    </p>
  );
}
