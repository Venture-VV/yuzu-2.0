// 对客按摩双 APK 主页面（包房按摩 /guest-massage/room · 休息按摩 /guest-massage/lounge，店主 2026-12-19，方式 C）：
//   · 严格保持原 Figma 原型（汤崎 · 客房首页与按摩安排，1920 × 1080 深咖黑金）视觉风格；
//   · 接入系统真实项目分类（item_room_groups）与项目时长筛选，支持「按项目选」「按技师选」「项目详情」「技师资料」「仅看空闲」与分页；
//   · 两个 APK 均不内置「呼叫服务员」按钮（休息大厅与包房沿用独立呼叫服务）；
//   · 确认下单页默认下单按钮置灰锁定，下方固定提示「下单前需先呼叫服务员进行二次确认，由服务员刷权限卡解锁后再刷手牌下单」；
//   · 兼容原生 GeckoView USB HID 桥（window.onYuzuUsbCardRead）与键盘口读卡器（createWedgeRecognizer），
//     第一步员工刷固定权限卡解锁，第二步客人刷手牌直连系统下单（休息按摩直连挂账派钟；包房按摩 0.5 秒实时推送康美「项目安排」排房）。

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Check, ChevronLeft, ChevronRight, Clock3, CreditCard, Home, Info, LayoutGrid, Lock, Nfc, RefreshCw, TriangleAlert, UserRound } from 'lucide-react';
import { createWedgeRecognizer } from '@shared/devices';
import { normalizeCardUid } from '@shared/frontdesk-risk';
import {
  filterGuestMassageItems,
  GUEST_MASSAGE_DONE_RESET_SECONDS,
  GUEST_MASSAGE_IDLE_RESET_SECONDS,
  GUEST_MASSAGE_MODE_META,
  GUEST_MASSAGE_POLL_MS,
  type GuestMassageItem,
  type GuestMassageMode,
  type GuestMassageOrderView,
  type GuestMassageTech,
  type GuestMassageUnlockView,
  type GuestMassageView,
} from '@shared/guest-massage';
import { formatYuan } from '@shared/money';
import { ApiError, api, errorMessage, isRejected } from '../../lib/api';
import { useLivePoll } from '../../lib/livePoll';
import { useServerNow } from '../../lib/serverClock';
import { useSession } from '../../lib/session';
import { formatDate, formatTime } from '../../lib/utils';
import type { LocalOp } from '../../lib/localOps';
import { GuestMassageBindPanel } from './GuestMassageBindPanel';
import { guestMassageOpLabel, guestMassageOps, guestMassageOrderOp } from './guestMassageOps';

const PROJECTS_PER_PAGE = 7;
const TECHS_PER_PAGE_BY_PROJECT = 4;
const TECHS_PER_PAGE_BY_TECH = 6;
const SERVICES_PER_PAGE_BY_TECH = 4;

type Screen =
  | { kind: 'by_project' }
  | { kind: 'by_tech' }
  | { kind: 'project_detail'; itemId: number }
  | { kind: 'tech_profile'; techId: number }
  | { kind: 'unavailable'; itemId: number; techId: number }
  | { kind: 'confirm'; itemId: number; techId: number }
  | { kind: 'submitted'; order: GuestMassageOrderView };

declare global {
  interface Window {
    onYuzuUsbCardRead?: (uid: string, detail?: { deviceName?: string; source?: string }) => void;
    onYuzuUsbStatus?: (st: { connected: boolean; deviceName: string }) => void;
  }
}

export function GuestMassagePage({ mode }: { mode: GuestMassageMode }) {
  const { staff } = useSession();
  const staffId = staff.id;
  const meta = GUEST_MASSAGE_MODE_META[mode];

  const [view, setView] = useState<GuestMassageView | null>(null);
  const [needBind, setNeedBind] = useState(() => new URLSearchParams(window.location.search).has('bind'));
  const [loadError, setLoadError] = useState<string | null>(null);

  // 筛选与分页状态
  const [groupFilter, setGroupFilter] = useState<string | null>(null);
  const [durationFilter, setDurationFilter] = useState<number | null>(null);
  const [idleOnly, setIdleOnly] = useState(false);
  const [selectedItemId, setSelectedItemId] = useState<number | null>(null);
  const [selectedTechId, setSelectedTechId] = useState<number | null>(null);
  const [projPage, setProjPage] = useState(0);
  const [techPage, setTechPage] = useState(0);
  const [byTechPage, setByTechPage] = useState(0);
  const [byTechItemPage, setByTechItemPage] = useState(0);
  const [screen, setScreen] = useState<Screen>({ kind: 'by_project' });

  // 双刷卡解锁与下单状态
  const [unlock, setUnlock] = useState<GuestMassageUnlockView | null>(null);
  const [cardBusy, setCardBusy] = useState(false);
  const [cardMessage, setCardMessage] = useState<{ tone: 'error' | 'warning' | 'info'; text: string } | null>(null);
  const [usbStatus, setUsbStatus] = useState<{ connected: boolean; deviceName: string }>({ connected: true, deviceName: '' });

  // 结果待确认队列
  const allPending = guestMassageOps.useOps();
  const pending = useMemo(() => allPending.filter((o) => o.staffId === staffId), [allPending, staffId]);
  const [retryingKey, setRetryingKey] = useState<string | null>(null);
  const [pendingMsg, setPendingMsg] = useState<string | null>(null);

  const now = useServerNow(view?.serverTime, 1000);

  const load = useCallback(
    async (isLive: () => boolean = () => true) => {
      if (needBind) return;
      try {
        const v = await api.get<GuestMassageView>(`/api/room-terminal/guest-massage?mode=${mode}`);
        if (!isLive()) return;
        setView(v);
        setLoadError(null);
      } catch (e) {
        if (!isLive()) return;
        if (e instanceof ApiError && e.code === 'TERMINAL_NOT_BOUND') {
          setNeedBind(true);
          setLoadError(null);
        } else {
          setLoadError(errorMessage(e));
        }
      }
    },
    [mode, needBind],
  );
  useLivePoll(load, [load], { intervalMs: GUEST_MASSAGE_POLL_MS });

  // 撤销未用的解锁凭证
  const clearUnlock = useCallback((notifyServer: boolean, currentUnlock: GuestMassageUnlockView | null) => {
    setUnlock(null);
    if (notifyServer && currentUnlock) {
      void api.post('/api/room-terminal/guest-massage/lock', { unlockToken: currentUnlock.unlockToken }).catch(() => undefined);
    }
  }, []);

  // 解锁倒计时到期自动恢复灰态锁定
  const unlockLeftSec = useMemo(() => {
    if (!unlock) return 0;
    return Math.max(0, Math.ceil((new Date(unlock.expiresAt).getTime() - now) / 1000));
  }, [unlock, now]);

  useEffect(() => {
    if (unlock && unlockLeftSec <= 0) {
      setUnlock(null);
      setCardMessage({ tone: 'warning', text: '权限卡解锁已超时，下单功能已重新锁定；请服务员重新刷固定权限卡解锁。' });
    }
  }, [unlock, unlockLeftSec]);

  // 离开确认页时自动清除未使用的解锁凭证
  useEffect(() => {
    if (screen.kind !== 'confirm' && unlock) {
      clearUnlock(true, unlock);
    }
  }, [screen.kind, unlock, clearUnlock]);

  // 复位首页与无操作自动回首页
  const resetHome = useCallback(() => {
    setScreen({ kind: 'by_project' });
    setGroupFilter(null);
    setDurationFilter(null);
    setIdleOnly(false);
    setProjPage(0);
    setTechPage(0);
    setCardMessage(null);
  }, []);

  const touchedAt = useRef(Date.now());
  useEffect(() => {
    const bump = () => {
      touchedAt.current = Date.now();
    };
    window.addEventListener('pointerdown', bump, true);
    window.addEventListener('keydown', bump, true);
    return () => {
      window.removeEventListener('pointerdown', bump, true);
      window.removeEventListener('keydown', bump, true);
    };
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (cardBusy || needBind) return;
      const elapsedSec = (Date.now() - touchedAt.current) / 1000;
      if (screen.kind === 'submitted' && elapsedSec >= GUEST_MASSAGE_DONE_RESET_SECONDS) {
        resetHome();
      } else if (screen.kind !== 'by_project' && elapsedSec >= GUEST_MASSAGE_IDLE_RESET_SECONDS) {
        resetHome();
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cardBusy, needBind, screen.kind, resetHome]);

  // 当前过滤后的项目列表与技师列表
  const filteredItems = useMemo(() => {
    if (!view) return [];
    return filterGuestMassageItems(view.items, { group: groupFilter, duration: durationFilter });
  }, [view, groupFilter, durationFilter]);

  const currentItem: GuestMassageItem | null = useMemo(() => {
    if (filteredItems.length === 0) return null;
    return filteredItems.find((x) => x.id === selectedItemId) ?? filteredItems[0]!;
  }, [filteredItems, selectedItemId]);

  const techById = useMemo(() => new Map((view?.techs ?? []).map((t) => [t.id, t])), [view]);
  const itemById = useMemo(() => new Map((view?.items ?? []).map((i) => [i.id, i])), [view]);

  // 按项目选：该项目可做的技师（受「仅看空闲」过滤）
  const projectTechs = useMemo(() => {
    if (!currentItem) return [];
    const list = currentItem.techIds.map((id) => techById.get(id)).filter((t): t is GuestMassageTech => Boolean(t));
    return idleOnly ? list.filter((t) => t.status === 'idle') : list;
  }, [currentItem, techById, idleOnly]);

  // 按技师选：所有有可做项目的技师
  const allSelectableTechs = useMemo(() => {
    if (!view) return [];
    const list = view.techs.filter((t) => t.itemIds.length > 0);
    return idleOnly ? list.filter((t) => t.status === 'idle') : list;
  }, [view, idleOnly]);

  const currentByTech: GuestMassageTech | null = useMemo(() => {
    if (allSelectableTechs.length === 0) return null;
    return allSelectableTechs.find((t) => t.id === selectedTechId) ?? allSelectableTechs[0]!;
  }, [allSelectableTechs, selectedTechId]);

  const currentByTechItems = useMemo(() => {
    if (!currentByTech) return [];
    const raw = currentByTech.itemIds.map((id) => itemById.get(id)).filter((i): i is GuestMassageItem => Boolean(i));
    return filterGuestMassageItems(raw, { group: groupFilter, duration: durationFilter });
  }, [currentByTech, itemById, groupFilter, durationFilter]);

  // 进入确认安排或技师不可用页
  const openSelection = (itemId: number, techId: number) => {
    const tech = techById.get(techId);
    setCardMessage(null);
    if (!tech || tech.status !== 'idle') {
      setScreen({ kind: 'unavailable', itemId, techId });
      return;
    }
    setScreen({ kind: 'confirm', itemId, techId });
  };

  // 核心双刷卡处理逻辑（只在「确认安排」页面生效）
  const handleCardSwipe = useCallback(
    async (rawUid: string) => {
      if (screen.kind !== 'confirm' || cardBusy) return;
      const uid = normalizeCardUid(rawUid);
      if (!uid) return;
      touchedAt.current = Date.now();
      setCardMessage(null);

      // 步骤 1：未解锁时，刷入员工固定权限卡解锁
      if (!unlock) {
        setCardBusy(true);
        try {
          const got = await api.post<GuestMassageUnlockView>('/api/room-terminal/guest-massage/unlock', { cardUid: uid });
          setUnlock(got);
          setCardMessage(null);
        } catch (e) {
          setCardMessage({
            tone: 'error',
            text: isRejected(e) ? errorMessage(e) : '权限卡校验未收到结果，请重新刷员工固定权限卡',
          });
        } finally {
          setCardBusy(false);
        }
        return;
      }

      // 步骤 2：已解锁后，刷入客人手牌直连系统下单
      if (pending.length > 0) {
        setCardMessage({ tone: 'warning', text: '本机有上一笔「结果待确认」的订单，请先在顶部核对或重试后再下新单。' });
        return;
      }
      const item = itemById.get(screen.itemId);
      const quote = item?.priceByTech[screen.techId];
      if (!item || !quote) {
        setCardMessage({ tone: 'error', text: '项目价格信息缺失，请返回重新选择项目与技师。' });
        return;
      }

      const opDraft = guestMassageOrderOp(
        {
          mode,
          unlockToken: unlock.unlockToken,
          cardUid: uid,
          technicianId: screen.techId,
          itemId: screen.itemId,
          expectedTotal: quote.priceCents,
        },
        staffId,
      );

      setCardBusy(true);
      try {
        const order = await guestMassageOps.send<GuestMassageOrderView>(opDraft);
        setUnlock(null);
        setScreen({ kind: 'submitted', order });
        void load();
      } catch (e) {
        if (isRejected(e)) {
          if (e instanceof ApiError && (e.code === 'UNLOCK_REQUIRED' || e.code === 'UNLOCK_EXPIRED')) {
            setUnlock(null);
            setCardMessage({ tone: 'warning', text: errorMessage(e) });
          } else if (e instanceof ApiError && e.code === 'GUEST_MASSAGE_TECH_BUSY') {
            setUnlock(null);
            setScreen({ kind: 'unavailable', itemId: screen.itemId, techId: screen.techId });
          } else if (e instanceof ApiError && e.code === 'PRICE_CHANGED') {
            void load();
            setCardMessage({ tone: 'warning', text: errorMessage(e) });
          } else {
            setCardMessage({ tone: 'error', text: errorMessage(e) });
          }
        } else if (guestMassageOps.list().some((x) => x.key === opDraft.key)) {
          setCardMessage({
            tone: 'warning',
            text: '网络抖动未收到下单结果：已在顶部记入「结果待确认」，请点「查回 / 原样重提」，勿重复换单刷卡。',
          });
        } else {
          setCardMessage({ tone: 'error', text: errorMessage(e) });
        }
      } finally {
        setCardBusy(false);
      }
    },
    [screen, cardBusy, unlock, pending.length, itemById, mode, staffId, load],
  );

  // 挂载原生 GeckoView USB HID 桥与键盘口读卡器
  const swipeRef = useRef(handleCardSwipe);
  swipeRef.current = handleCardSwipe;

  useEffect(() => {
    window.onYuzuUsbCardRead = (uid) => {
      void swipeRef.current(uid);
    };
    window.onYuzuUsbStatus = (st) => setUsbStatus(st);
    return () => {
      if (window.onYuzuUsbCardRead) delete window.onYuzuUsbCardRead;
      if (window.onYuzuUsbStatus) delete window.onYuzuUsbStatus;
    };
  }, []);

  useEffect(() => {
    if (screen.kind !== 'confirm') return;
    const wedge = createWedgeRecognizer();
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const code = wedge.feed(e.key, e.timeStamp);
      if (code) {
        e.preventDefault();
        e.stopPropagation();
        void swipeRef.current(code);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [screen.kind]);

  // 结果待确认：查回或原样重提
  const checkPending = async (op: LocalOp) => {
    setRetryingKey(op.key);
    setPendingMsg(null);
    try {
      const order = await api.get<GuestMassageOrderView>(`/api/room-terminal/guest-massage/orders/${op.key}`);
      guestMassageOps.settle(op.key);
      setUnlock(null);
      setScreen({ kind: 'submitted', order });
      void load();
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        setPendingMsg('尚未查到已生效记录，请点击「原样重提」核对结果。');
      } else {
        setPendingMsg(errorMessage(e));
      }
    } finally {
      setRetryingKey(null);
    }
  };

  const retryPending = async (op: LocalOp) => {
    setRetryingKey(op.key);
    setPendingMsg(null);
    try {
      const order = await guestMassageOps.send<GuestMassageOrderView>(op);
      setUnlock(null);
      setScreen({ kind: 'submitted', order });
      void load();
    } catch (e) {
      if (!guestMassageOps.list().some((x) => x.key === op.key)) {
        setPendingMsg(`原单未生效（${errorMessage(e)}），已清除待确认记录，可重新刷权限卡下单。`);
      } else {
        setPendingMsg(`仍未收到结果（${errorMessage(e)}），请稍后重试或联系管理员。`);
      }
    } finally {
      setRetryingKey(null);
    }
  };

  if (needBind) {
    return (
      <GuestMassageBindPanel
        mode={mode}
        currentLabel={view?.space.label}
        onBound={() => {
          setNeedBind(false);
          void load();
        }}
        onCancel={view ? () => setNeedBind(false) : undefined}
      />
    );
  }

  const projTotalPages = Math.max(1, Math.ceil(filteredItems.length / PROJECTS_PER_PAGE));
  const safeProjPage = Math.min(projPage, projTotalPages - 1);
  const visibleProjects = filteredItems.slice(safeProjPage * PROJECTS_PER_PAGE, (safeProjPage + 1) * PROJECTS_PER_PAGE);

  const techTotalPages = Math.max(1, Math.ceil(projectTechs.length / TECHS_PER_PAGE_BY_PROJECT));
  const safeTechPage = Math.min(techPage, techTotalPages - 1);
  const visibleProjectTechs = projectTechs.slice(safeTechPage * TECHS_PER_PAGE_BY_PROJECT, (safeTechPage + 1) * TECHS_PER_PAGE_BY_PROJECT);

  const byTechTotalPages = Math.max(1, Math.ceil(allSelectableTechs.length / TECHS_PER_PAGE_BY_TECH));
  const safeByTechPage = Math.min(byTechPage, byTechTotalPages - 1);
  const visibleByTechs = allSelectableTechs.slice(safeByTechPage * TECHS_PER_PAGE_BY_TECH, (safeByTechPage + 1) * TECHS_PER_PAGE_BY_TECH);

  const byTechItemTotalPages = Math.max(1, Math.ceil(currentByTechItems.length / SERVICES_PER_PAGE_BY_TECH));
  const safeByTechItemPage = Math.min(byTechItemPage, byTechItemTotalPages - 1);
  const visibleByTechItems = currentByTechItems.slice(safeByTechItemPage * SERVICES_PER_PAGE_BY_TECH, (safeByTechItemPage + 1) * SERVICES_PER_PAGE_BY_TECH);

  return (
    <div
      className="flex h-dvh w-full flex-col overflow-hidden bg-gm-bg px-10 pb-6 text-gm-ink select-none"
      data-testid={`guest-massage-${mode}`}
      data-gm-busy={screen.kind === 'confirm' || unlock !== null || cardBusy || pending.length > 0 ? '1' : '0'}
    >
      {/* 全局顶栏（与原 Figma 保持一致） */}
      <header className="flex h-[74px] shrink-0 items-center justify-between border-b border-gm-gold/10">
        <div className="flex items-center gap-5">
          <span className="font-serif text-[26px] tracking-[0.18em] text-gm-ink">汤崎</span>
          <span className="h-5 w-px bg-gm-gold/20" />
          <span className="inline-flex items-center gap-2 rounded-full border border-gm-gold/15 bg-gm-card px-4 py-1 text-[15px] text-gm-ink-3">
            <span>{mode === 'lounge' ? '床位' : '房号'}</span>
            <strong className="text-[18px] font-semibold tracking-wider text-gm-ink">{view?.space.code ?? '—'}</strong>
          </span>
          <span className="text-[14px] tracking-[0.1em] text-gm-muted">都市新旅生活目的地</span>
        </div>
        <div className="flex items-center gap-5 text-[15px] text-gm-ink-3">
          <span>{formatDate(now)}</span>
          <span className="h-4 w-px bg-gm-gold/20" />
          <span className="text-[28px] font-medium tracking-wider text-gm-ink tabular-nums">{formatTime(now)}</span>
        </div>
      </header>

      {/* 结果待确认横幅 */}
      {pending.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gm-warn/45 bg-gm-warn/12 px-5 py-3 text-[14px] text-gm-gold-pale" data-testid="gm-pending-bar">
          <div className="flex items-center gap-2.5">
            <TriangleAlert className="size-4 shrink-0 text-gm-warn" aria-hidden />
            <span>
              有 {pending.length} 笔下单「结果待确认」：{guestMassageOpLabel(pending[0]!) ?? pending[0]!.summary}
              {pendingMsg ? ` · ${pendingMsg}` : ''}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={retryingKey !== null}
              onClick={() => void checkPending(pending[0]!)}
              className="tap relative rounded-full border border-gm-gold/35 bg-gm-card px-4 py-1.5 text-[13px] text-gm-gold-pale"
            >
              查回结果
            </button>
            <button
              type="button"
              disabled={retryingKey !== null}
              onClick={() => void retryPending(pending[0]!)}
              className="tap relative rounded-full bg-gradient-to-br from-gm-gold-hi to-gm-gold-lo px-4 py-1.5 text-[13px] font-semibold text-gm-ink-dark"
            >
              原样重提
            </button>
          </div>
        </div>
      )}

      {!view ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-4">
          {loadError ? (
            <>
              <p className="text-[18px] text-gm-danger-ink">{loadError}</p>
              <button
                type="button"
                onClick={() => void load()}
                className="tap relative inline-flex items-center gap-2 rounded-full bg-gradient-to-br from-gm-gold-hi to-gm-gold-lo px-6 py-2.5 text-[15px] font-semibold text-gm-ink-dark"
              >
                <RefreshCw className="size-4" aria-hidden />
                重新加载
              </button>
            </>
          ) : (
            <p className="text-[17px] text-gm-muted">正在连接门店系统读取项目与技师…</p>
          )}
        </div>
      ) : screen.kind === 'submitted' ? (
        /* 安排已提交（原 Figma 双栏完成页） */
        <div className="mt-4 grid flex-1 min-h-0 grid-cols-[38%_1fr] overflow-hidden rounded-3xl border border-gm-gold/15 bg-gm-card-lo" data-testid="gm-submitted">
          <div className="relative flex flex-col justify-end bg-gradient-to-br from-gm-warm via-gm-card to-gm-deep p-10">
            <div className="mb-4 flex gap-1.5">
              <span className="h-[3px] w-7 rounded bg-gm-slate" />
              <span className="h-[3px] w-7 rounded bg-gm-gold-mid" />
              <span className="h-[3px] w-7 rounded bg-gm-amber" />
            </div>
            <p className="text-[13px] tracking-[0.2em] text-gm-gold-mid uppercase">{meta.subtitle}</p>
            <h2 className="mt-2 font-serif text-[36px] font-medium text-gm-ink">{screen.order.itemName}</h2>
            <p className="mt-2 text-[15px] text-gm-ink-3">
              {screen.order.itemCategory}
              {screen.order.durationMinutes ? ` · ${screen.order.durationMinutes} 分钟` : ''}
            </p>
          </div>
          <div className="flex flex-col items-center justify-center px-12 text-center">
            <div className="flex size-20 items-center justify-center rounded-full border border-gm-gold/40 bg-gm-gold/10">
              <Check className="size-9 text-gm-gold" aria-hidden />
            </div>
            <h1 className="mt-6 font-serif text-[40px] font-medium text-gm-ink">安排已提交</h1>
            <p className="mt-3 text-[17px] text-gm-ink-3">
              {screen.order.mode === 'room' ? '订单已实时传达至康美安排包房，服务员将尽快引导您前往包房。' : '订单已直连系统派钟，技师将尽快前往您的床位为您服务。'}
            </p>
            <div className="mt-8 grid w-full max-w-2xl grid-cols-3 divide-x divide-gm-gold/12 rounded-2xl border border-gm-gold/15 bg-gm-bg py-5">
              <div>
                <div className="text-[13px] text-gm-muted">{mode === 'lounge' ? '床位' : '来源房号'}</div>
                <div className="mt-1 text-[20px] font-medium text-gm-ink">{screen.order.sourceSpaceLabel}</div>
              </div>
              <div>
                <div className="text-[13px] text-gm-muted">服务项目</div>
                <div className="mt-1 px-2 text-[20px] font-medium text-gm-ink">{screen.order.itemName}</div>
              </div>
              <div>
                <div className="text-[13px] text-gm-muted">指定技师</div>
                <div className="mt-1 text-[20px] font-medium text-gm-ink">
                  {screen.order.techName} {screen.order.techNo} 号
                </div>
              </div>
            </div>
            <p className="mt-4 text-[13px] text-gm-muted">
              手牌尾号 {screen.order.tagHint} · 二次确认解锁：{screen.order.unlockedByName}
            </p>
            <button
              type="button"
              onClick={resetHome}
              data-testid="gm-submitted-home"
              className="tap relative mt-8 rounded-full bg-gradient-to-br from-gm-gold-hi to-gm-gold-lo px-14 py-3.5 text-[18px] font-semibold text-gm-ink-dark"
            >
              返回首页
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* 子标题栏 */}
          <div className="flex h-[74px] shrink-0 items-center justify-between">
            <div className="flex items-baseline gap-4">
              <h1 className="font-serif text-[32px] font-medium tracking-wider text-gm-ink">
                {screen.kind === 'project_detail'
                  ? '项目详情'
                  : screen.kind === 'tech_profile'
                    ? '技师资料'
                    : screen.kind === 'confirm'
                      ? '确认安排'
                      : screen.kind === 'unavailable'
                        ? techById.get(screen.techId)?.status === 'busy'
                          ? '技师上钟中'
                          : '技师休息中'
                        : meta.title}
              </h1>
              <span className="text-[13px] tracking-[0.16em] text-gm-muted uppercase">
                {screen.kind === 'project_detail' ? 'TREATMENT' : screen.kind === 'tech_profile' ? 'THERAPIST' : screen.kind === 'confirm' ? `${meta.subtitle} · ORDER` : meta.subtitle}
              </span>
            </div>

            {(screen.kind === 'by_project' || screen.kind === 'by_tech') && (
              <div className="inline-flex items-center rounded-full border border-gm-gold/15 bg-gm-card-lo p-1">
                <button
                  type="button"
                  onClick={() => setScreen({ kind: 'by_project' })}
                  data-testid="gm-tab-project"
                  className={`tap relative inline-flex items-center gap-2 rounded-full px-7 py-2 text-[16px] font-medium transition ${
                    screen.kind === 'by_project' ? 'bg-gradient-to-br from-gm-gold-hi to-gm-gold-lo font-semibold text-gm-ink-dark' : 'text-gm-ink-3 hover:text-gm-ink'
                  }`}
                >
                  <LayoutGrid className="size-4" aria-hidden />
                  按项目选
                </button>
                <button
                  type="button"
                  onClick={() => setScreen({ kind: 'by_tech' })}
                  data-testid="gm-tab-tech"
                  className={`tap relative inline-flex items-center gap-2 rounded-full px-7 py-2 text-[16px] font-medium transition ${
                    screen.kind === 'by_tech' ? 'bg-gradient-to-br from-gm-gold-hi to-gm-gold-lo font-semibold text-gm-ink-dark' : 'text-gm-ink-3 hover:text-gm-ink'
                  }`}
                >
                  <UserRound className="size-4" aria-hidden />
                  按技师选
                </button>
              </div>
            )}

            <div className="flex items-center gap-3">
              {screen.kind !== 'by_project' && screen.kind !== 'by_tech' && (
                <button type="button" onClick={() => setScreen({ kind: 'by_project' })} className="tap relative inline-flex items-center gap-1.5 px-3 py-2 text-[15px] text-gm-ink-3 hover:text-gm-ink">
                  <ArrowLeft className="size-4" aria-hidden />
                  上一步
                </button>
              )}
              <button
                type="button"
                onClick={resetHome}
                data-testid="gm-btn-home"
                className="tap relative inline-flex items-center gap-2 rounded-full border border-gm-gold/18 bg-gm-card px-5 py-2 text-[15px] text-gm-ink-2 hover:border-gm-gold/45"
              >
                <Home className="size-4" aria-hidden />
                返回首页
              </button>
            </div>
          </div>

          {/* 精简一行系统项目分类 + 时长筛选条（仅列表页显示） */}
          {(screen.kind === 'by_project' || screen.kind === 'by_tech') && (
            <div className="mb-4 flex h-[48px] shrink-0 items-center justify-between gap-4 rounded-xl border border-gm-gold/12 bg-gm-card px-4" data-testid="gm-filter-strip">
              <div className="flex items-center gap-2 overflow-x-auto">
                <span className="mr-1 shrink-0 text-[13px] text-gm-muted">系统项目分类</span>
                <button
                  type="button"
                  onClick={() => {
                    setGroupFilter(null);
                    setProjPage(0);
                    setByTechItemPage(0);
                  }}
                  data-testid="gm-cat-all"
                  className={`shrink-0 rounded-full px-4 py-1 text-[14px] transition ${
                    groupFilter === null ? 'bg-gradient-to-br from-gm-gold-hi to-gm-gold-lo font-semibold text-gm-ink-dark' : 'border border-gm-gold/14 bg-white/[0.03] text-gm-ink-3'
                  }`}
                >
                  全部
                </button>
                {view.groups.map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => {
                      setGroupFilter(g);
                      setProjPage(0);
                      setByTechItemPage(0);
                    }}
                    data-testid={`gm-cat-${g}`}
                    className={`shrink-0 rounded-full px-4 py-1 text-[14px] transition ${
                      groupFilter === g ? 'bg-gradient-to-br from-gm-gold-hi to-gm-gold-lo font-semibold text-gm-ink-dark' : 'border border-gm-gold/14 bg-white/[0.03] text-gm-ink-3'
                    }`}
                  >
                    {g}
                  </button>
                ))}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span className="mr-1 text-[13px] text-gm-muted">按项目时长</span>
                <button
                  type="button"
                  onClick={() => {
                    setDurationFilter(null);
                    setProjPage(0);
                    setByTechItemPage(0);
                  }}
                  data-testid="gm-dur-all"
                  className={`rounded-full px-3.5 py-1 text-[14px] transition ${
                    durationFilter === null ? 'border border-gm-gold/55 bg-gm-gold/16 font-semibold text-gm-gold-hi' : 'border border-gm-gold/14 bg-white/[0.03] text-gm-ink-3'
                  }`}
                >
                  全部时长
                </button>
                {view.durations.map((mins) => (
                  <button
                    key={mins}
                    type="button"
                    onClick={() => {
                      setDurationFilter(mins);
                      setProjPage(0);
                      setByTechItemPage(0);
                    }}
                    data-testid={`gm-dur-${mins}`}
                    className={`rounded-full px-3.5 py-1 text-[14px] transition ${
                      durationFilter === mins ? 'border border-gm-gold/55 bg-gm-gold/16 font-semibold text-gm-gold-hi' : 'border border-gm-gold/14 bg-white/[0.03] text-gm-ink-3'
                    }`}
                  >
                    {mins} 分
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* 主内容区 */}
          {screen.kind === 'by_project' && (
            <div className="grid flex-1 min-h-0 grid-cols-[410px_minmax(0,1fr)] gap-6">
              {/* 左栏：项目清单 */}
              <div className="flex min-h-0 flex-col gap-2.5">
                {visibleProjects.length === 0 ? (
                  <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-gm-gold/12 bg-gm-card p-6 text-center text-[15px] text-gm-muted">
                    当前筛选条件下暂无可用项目，请切换分类或时长。
                  </div>
                ) : (
                  visibleProjects.map((it) => {
                    const active = it.id === currentItem?.id;
                    return (
                      <button
                        key={it.id}
                        type="button"
                        onClick={() => {
                          setSelectedItemId(it.id);
                          setTechPage(0);
                        }}
                        data-testid={`gm-item-${it.id}`}
                        className={`flex h-[84px] items-center justify-between gap-3 rounded-2xl border px-4 text-left transition ${
                          active ? 'border-gm-gold-mid bg-gradient-to-r from-gm-gold-mid/16 to-gm-card' : 'border-gm-gold/10 bg-gm-card hover:border-gm-gold/30'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[18px] font-medium text-gm-ink">{it.name}</div>
                          <div className="mt-1 flex items-center gap-2 text-[13px] text-gm-muted">
                            <span>{it.durationMinutes ? `${it.durationMinutes} 分钟` : '标准时长'}</span>
                            <span className="rounded bg-gm-gold/12 px-2 py-0.5 text-[12px] text-gm-gold-mid">{it.groupName}</span>
                          </div>
                        </div>
                        <ChevronRight className={`size-5 shrink-0 ${active ? 'text-gm-gold' : 'text-gm-muted'}`} aria-hidden />
                      </button>
                    );
                  })
                )}

                <div className="mt-auto flex items-center justify-between pt-2 text-[13px] text-gm-muted">
                  <span>共 {filteredItems.length} 项</span>
                  {projTotalPages > 1 && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={safeProjPage <= 0}
                        onClick={() => setProjPage((p) => Math.max(0, p - 1))}
                        className="rounded-full border border-gm-gold/16 bg-gm-card px-3 py-1 text-[13px] text-gm-ink-2 disabled:opacity-35"
                      >
                        上一页
                      </button>
                      <span>
                        {safeProjPage + 1} / {projTotalPages}
                      </span>
                      <button
                        type="button"
                        disabled={safeProjPage >= projTotalPages - 1}
                        onClick={() => setProjPage((p) => Math.min(projTotalPages - 1, p + 1))}
                        className="rounded-full border border-gm-gold/16 bg-gm-card px-3 py-1 text-[13px] text-gm-ink-2 disabled:opacity-35"
                      >
                        下一页
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* 右栏：项目头图 + 技师卡片墙 */}
              <div className="flex min-h-0 flex-col">
                {currentItem && (
                  <button
                    type="button"
                    onClick={() => setScreen({ kind: 'project_detail', itemId: currentItem.id })}
                    className="relative flex h-[200px] shrink-0 flex-col justify-center overflow-hidden rounded-2xl border border-gm-gold/14 bg-gradient-to-r from-gm-card via-gm-card-hi to-gm-warm px-9 text-left transition hover:border-gm-gold/40"
                  >
                    <div className="flex items-center gap-2.5 text-[13px] tracking-[0.16em] text-gm-gold-mid">
                      <span className="h-px w-6 bg-gm-gold-mid" />
                      <span>
                        {currentItem.groupName} · {currentItem.durationMinutes ? `${currentItem.durationMinutes} 分钟` : '门店标准服务'}
                      </span>
                    </div>
                    <h2 className="mt-2 font-serif text-[36px] font-medium text-gm-ink">{currentItem.name}</h2>
                    <p className="mt-2 text-[15px] text-gm-ink-3">
                      {mode === 'room' ? '包房专享疗愈体验，下单后实时传达至康美安排专属包房。' : '舒缓放松体验，员工权限卡解锁后刷手牌直连系统安排技师。'}
                    </p>
                    <span className="mt-3 inline-flex items-center gap-1.5 text-[15px] font-medium text-gm-gold">项目详情 →</span>
                  </button>
                )}

                <div className="mt-3 flex h-[52px] shrink-0 items-center justify-between">
                  <div className="flex items-baseline gap-3">
                    <h3 className="text-[22px] font-medium text-gm-ink">选择技师</h3>
                    <span className="text-[16px] text-gm-muted">{projectTechs.length} 位</span>
                  </div>
                  <div className="flex items-center gap-5">
                    <button
                      type="button"
                      onClick={() => {
                        setIdleOnly((v) => !v);
                        setTechPage(0);
                      }}
                      data-testid="gm-idle-toggle"
                      className="inline-flex items-center gap-2.5 text-[15px] text-gm-ink-3"
                    >
                      <span>仅看空闲</span>
                      <span
                        className={`flex h-7 w-12 items-center rounded-full border p-0.5 transition ${
                          idleOnly ? 'justify-end border-transparent bg-gm-gold-lo' : 'justify-start border-gm-gold/25 bg-gm-warm'
                        }`}
                      >
                        <span className="size-5 rounded-full bg-gm-ink" />
                      </span>
                    </button>
                    <div className="flex items-center gap-2.5 text-[14px] text-gm-ink-3">
                      <button
                        type="button"
                        disabled={safeTechPage <= 0}
                        onClick={() => setTechPage((p) => Math.max(0, p - 1))}
                        className="inline-flex items-center gap-1 rounded-full border border-gm-gold/16 bg-gm-card px-3.5 py-1.5 text-gm-ink-2 disabled:opacity-35"
                      >
                        <ChevronLeft className="size-4" aria-hidden />
                        上一页
                      </button>
                      <span>
                        {safeTechPage + 1} / {techTotalPages}
                      </span>
                      <button
                        type="button"
                        disabled={safeTechPage >= techTotalPages - 1}
                        onClick={() => setTechPage((p) => Math.min(techTotalPages - 1, p + 1))}
                        className="inline-flex items-center gap-1 rounded-full border border-gm-gold/16 bg-gm-card px-3.5 py-1.5 text-gm-ink-2 disabled:opacity-35"
                      >
                        下一页
                        <ChevronRight className="size-4" aria-hidden />
                      </button>
                    </div>
                  </div>
                </div>

                <div className="grid flex-1 min-h-0 grid-cols-4 gap-4">
                  {visibleProjectTechs.length === 0 ? (
                    <div className="col-span-4 flex items-center justify-center rounded-2xl border border-gm-gold/12 bg-gm-card text-[16px] text-gm-muted">
                      {idleOnly ? '当前暂无空闲技师，可关闭「仅看空闲」查看全部技师。' : '该项目暂无可展示的在岗技师。'}
                    </div>
                  ) : (
                    visibleProjectTechs.map((t, idx) => (
                      <TechPhotoCard key={t.id} tech={t} rank={safeTechPage * TECHS_PER_PAGE_BY_PROJECT + idx + 1} onClick={() => currentItem && openSelection(currentItem.id, t.id)} />
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {screen.kind === 'by_tech' && (
            <div className="flex flex-1 min-h-0 flex-col gap-4">
              <div className="flex items-center justify-between">
                <div className="flex items-baseline gap-3">
                  <h2 className="text-[22px] font-medium text-gm-ink">选择技师</h2>
                  <span className="text-[16px] text-gm-muted">{allSelectableTechs.length} 位</span>
                </div>
                <div className="flex items-center gap-3 text-[14px] text-gm-ink-3">
                  <button
                    type="button"
                    disabled={safeByTechPage <= 0}
                    onClick={() => setByTechPage((p) => Math.max(0, p - 1))}
                    className="rounded-full border border-gm-gold/16 bg-gm-card px-3.5 py-1.5 text-gm-ink-2 disabled:opacity-35"
                  >
                    ‹ 上一页
                  </button>
                  <span>
                    {safeByTechPage + 1} / {byTechTotalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safeByTechPage >= byTechTotalPages - 1}
                    onClick={() => setByTechPage((p) => Math.min(byTechTotalPages - 1, p + 1))}
                    className="rounded-full border border-gm-gold/16 bg-gm-card px-3.5 py-1.5 text-gm-ink-2 disabled:opacity-35"
                  >
                    下一页 ›
                  </button>
                </div>
              </div>

              <div className="grid flex-1 min-h-0 grid-cols-6 gap-4">
                {visibleByTechs.map((t, idx) => (
                  <TechPhotoCard
                    key={t.id}
                    tech={t}
                    rank={safeByTechPage * TECHS_PER_PAGE_BY_TECH + idx + 1}
                    selected={t.id === currentByTech?.id}
                    onClick={() => {
                      setSelectedTechId(t.id);
                      setByTechItemPage(0);
                    }}
                  />
                ))}
              </div>

              {currentByTech && (
                <div className="shrink-0">
                  <div className="mb-2.5 flex items-center justify-between">
                    <div className="flex items-center gap-4">
                      <h3 className="text-[20px] font-medium text-gm-ink">
                        {currentByTech.name}的服务项目 <span className="ml-1 text-[15px] text-gm-muted">{currentByTechItems.length} 项</span>
                      </h3>
                      <button type="button" onClick={() => setScreen({ kind: 'tech_profile', techId: currentByTech.id })} className="text-[14px] text-gm-gold hover:underline">
                        技师资料 ›
                      </button>
                    </div>
                    {byTechItemTotalPages > 1 && (
                      <div className="flex items-center gap-2.5 text-[14px] text-gm-ink-3">
                        <button
                          type="button"
                          disabled={safeByTechItemPage <= 0}
                          onClick={() => setByTechItemPage((p) => Math.max(0, p - 1))}
                          className="rounded-full border border-gm-gold/16 bg-gm-card px-3 py-1 text-gm-ink-2 disabled:opacity-35"
                        >
                          ‹ 上一页
                        </button>
                        <span>
                          {safeByTechItemPage + 1} / {byTechItemTotalPages}
                        </span>
                        <button
                          type="button"
                          disabled={safeByTechItemPage >= byTechItemTotalPages - 1}
                          onClick={() => setByTechItemPage((p) => Math.min(byTechItemTotalPages - 1, p + 1))}
                          className="rounded-full border border-gm-gold/16 bg-gm-card px-3 py-1 text-gm-ink-2 disabled:opacity-35"
                        >
                          下一页 ›
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="grid grid-cols-4 gap-4">
                    {visibleByTechItems.map((it) => (
                      <button
                        key={it.id}
                        type="button"
                        onClick={() => openSelection(it.id, currentByTech.id)}
                        className="flex h-[112px] items-end justify-between rounded-2xl border border-gm-gold/14 bg-gradient-to-br from-gm-card-hi to-gm-card-lo p-4 text-left transition hover:border-gm-gold-mid"
                      >
                        <div className="min-w-0">
                          <div className="truncate text-[18px] font-medium text-gm-ink">{it.name}</div>
                          <div className="mt-1 text-[13px] text-gm-muted">
                            {it.durationMinutes ? `${it.durationMinutes} 分钟` : '标准时长'} · {it.groupName}
                          </div>
                        </div>
                        <span className="flex size-8 shrink-0 items-center justify-center rounded-full border border-gm-gold/30 text-gm-gold">→</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {screen.kind === 'project_detail' &&
            (() => {
              const it = itemById.get(screen.itemId);
              if (!it) return null;
              const freeCount = it.techIds.filter((id) => techById.get(id)?.status === 'idle').length;
              return (
                <div className="grid flex-1 min-h-0 grid-cols-[44%_1fr] gap-7 pt-1">
                  <div className="flex flex-col justify-end rounded-3xl border border-gm-gold/14 bg-gradient-to-br from-gm-warm via-gm-card to-gm-deep p-10">
                    <p className="text-[13px] tracking-[0.18em] text-gm-gold-mid uppercase">{it.groupName}</p>
                    <h2 className="mt-2 font-serif text-[40px] font-medium text-gm-ink">{it.name}</h2>
                  </div>
                  <div className="flex flex-col rounded-3xl border border-gm-gold/14 bg-gm-card-lo p-10">
                    <h2 className="font-serif text-[36px] font-medium text-gm-ink">{it.name}</h2>
                    <div className="mt-3 inline-flex items-center gap-2 text-[16px] text-gm-gold-mid">
                      <Clock3 className="size-4" aria-hidden />
                      <span>{it.durationMinutes ? `${it.durationMinutes} 分钟` : '标准时长'}</span>
                      <span className="ml-2 rounded-full bg-gm-gold/12 px-3 py-0.5 text-[13px]">{it.groupName}</span>
                    </div>
                    <p className="mt-6 text-[16px] leading-relaxed text-gm-ink-3">
                      {mode === 'room'
                        ? '专业技师包房专享服务，结合门店标准理疗流程舒缓身心；选定技师并经服务员权限卡二次确认解锁后，实时通知康美安排包房。'
                        : '舒缓放松体验，选定技师并经服务员权限卡二次确认解锁后，刷客人手牌即直连系统为您安排技师。'}
                    </p>
                    <div className="mt-8 grid grid-cols-3 gap-3">
                      {['01 迎宾问询', '02 专属理疗', '03 静息放松'].map((st) => (
                        <div key={st} className="rounded-xl border border-gm-gold/12 bg-gm-card-hi px-4 py-3.5 text-[15px] text-gm-ink-2">
                          {st}
                        </div>
                      ))}
                    </div>
                    <div className="mt-auto flex items-center justify-between border-t border-gm-gold/10 pt-6">
                      <span className="text-[16px] text-gm-muted">{freeCount} 位技师空闲</span>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedItemId(it.id);
                          setScreen({ kind: 'by_project' });
                        }}
                        className="tap relative rounded-full bg-gradient-to-br from-gm-gold-hi to-gm-gold-lo px-12 py-3.5 text-[17px] font-semibold text-gm-ink-dark"
                      >
                        选择技师
                      </button>
                    </div>
                  </div>
                </div>
              );
            })()}

          {screen.kind === 'tech_profile' &&
            (() => {
              const tech = techById.get(screen.techId);
              if (!tech) return null;
              const list = tech.itemIds.map((id) => itemById.get(id)).filter((i): i is GuestMassageItem => Boolean(i));
              return (
                <div className="grid flex-1 min-h-0 grid-cols-[44%_1fr] gap-7 pt-1">
                  <div className="relative overflow-hidden rounded-3xl border border-gm-gold/14 bg-gm-card-lo">
                    {tech.photos[0] && <img src={tech.photos[0]} alt={tech.name} className="size-full object-cover object-top" />}
                    <span className="absolute top-5 left-5 inline-flex items-center gap-2 rounded-full bg-gm-deep/75 px-4 py-1.5 text-[14px] text-gm-ink">
                      <span className={`size-2 rounded-full ${tech.status === 'idle' ? 'bg-gm-ok' : tech.status === 'busy' ? 'bg-gm-warn' : 'bg-gm-locked-ink'}`} />
                      {tech.status === 'idle' ? '空闲' : tech.status === 'busy' ? '上钟中' : '休息中'}
                    </span>
                  </div>
                  <div className="flex flex-col rounded-3xl border border-gm-gold/14 bg-gm-card-lo p-10">
                    <div className="flex items-baseline gap-3">
                      <h2 className="font-serif text-[36px] text-gm-ink">{tech.name}</h2>
                      <span className="text-[19px] text-gm-muted">{tech.techNo} 号</span>
                    </div>
                    <div className="mt-2 text-[15px] text-gm-muted">
                      {tech.kind || '按摩'} · {tech.gradeLabel}
                      {tech.hiredDays !== null ? `  |  入职 ${tech.hiredDays} 天` : ''}
                    </div>
                    <p className="mt-5 text-[16px] text-gm-ink-3">{tech.intro || '手法专业细致，注重身心放松体验。'}</p>
                    <div className="mt-7 text-[15px] text-gm-muted">服务项目</div>
                    <div className="mt-3 grid grid-cols-2 gap-3 overflow-y-auto">
                      {list.map((it) => (
                        <button
                          key={it.id}
                          type="button"
                          onClick={() => openSelection(it.id, tech.id)}
                          className="flex items-center justify-between rounded-xl border border-gm-gold/14 bg-gm-card-hi px-4 py-3 text-[15px] text-gm-ink hover:border-gm-gold-mid"
                        >
                          <span className="truncate">{it.name}</span>
                          <ChevronRight className="size-4 shrink-0 text-gm-gold" aria-hidden />
                        </button>
                      ))}
                    </div>
                    <div className="mt-auto flex justify-end pt-6">
                      <button
                        type="button"
                        onClick={() => setScreen({ kind: 'by_tech' })}
                        className="tap relative rounded-full bg-gradient-to-br from-gm-gold-hi to-gm-gold-lo px-10 py-3 text-[16px] font-semibold text-gm-ink-dark"
                      >
                        查看服务项目
                      </button>
                    </div>
                  </div>
                </div>
              );
            })()}

          {screen.kind === 'unavailable' &&
            (() => {
              const it = itemById.get(screen.itemId);
              const tech = techById.get(screen.techId);
              if (!it || !tech) return null;
              return (
                <div className="grid flex-1 min-h-0 grid-cols-[44%_1fr] gap-7 pt-1">
                  <div className="flex flex-col justify-end rounded-3xl border border-gm-gold/14 bg-gradient-to-br from-gm-warm via-gm-card to-gm-deep p-10">
                    <h2 className="font-serif text-[36px] font-medium text-gm-ink">{it.name}</h2>
                    <p className="mt-2 text-[16px] text-gm-ink-3">
                      {it.groupName} {it.durationMinutes ? `· ${it.durationMinutes} 分钟` : ''}
                    </p>
                  </div>
                  <div className="flex flex-col rounded-3xl border border-gm-gold/14 bg-gm-card-lo p-10">
                    <div className="flex items-center gap-5 rounded-2xl border border-gm-gold/12 bg-gm-card-hi p-5">
                      {tech.photos[0] && <img src={tech.photos[0]} alt={tech.name} className="size-24 rounded-xl object-cover object-top" />}
                      <div>
                        <div className="flex items-center gap-3">
                          <span className="font-serif text-[28px] text-gm-ink">{tech.name}</span>
                          <span className="text-[16px] text-gm-muted">{tech.techNo} 号</span>
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-gm-deep/60 px-3 py-1 text-[13px] text-gm-ink-2">
                            <span className={`size-2 rounded-full ${tech.status === 'busy' ? 'bg-gm-warn' : 'bg-gm-locked-ink'}`} />
                            {tech.status === 'busy' ? '上钟中' : '休息中'}
                          </span>
                        </div>
                        <p className="mt-2 text-[14px] text-gm-muted">
                          {tech.kind || '按摩'} · {tech.gradeLabel}
                        </p>
                      </div>
                    </div>
                    <div className="mt-8 rounded-2xl border border-gm-gold/16 bg-gm-card-hi px-6 py-5 text-[16px] text-gm-gold">
                      {tech.status === 'busy'
                        ? tech.freeInMinutes
                          ? `预计 ${tech.freeInMinutes} 分钟后空闲，可先查看其他空闲技师。`
                          : '技师正在上钟服务中，可查看其他空闲技师。'
                        : '技师今日休息中，请选择其他空闲技师。'}
                    </div>
                    <div className="mt-auto grid grid-cols-2 gap-4 pt-8">
                      <button
                        type="button"
                        onClick={() => setScreen({ kind: 'by_project' })}
                        className="tap relative h-[60px] rounded-full border border-gm-gold/20 bg-gm-card-hi text-[17px] text-gm-ink-2"
                      >
                        返回列表
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setIdleOnly(true);
                          setTechPage(0);
                          setScreen({ kind: 'by_project' });
                        }}
                        className="tap relative h-[60px] rounded-full bg-gradient-to-br from-gm-gold-hi to-gm-gold-lo text-[17px] font-semibold text-gm-ink-dark"
                      >
                        查看空闲技师
                      </button>
                    </div>
                  </div>
                </div>
              );
            })()}

          {screen.kind === 'confirm' &&
            (() => {
              const it = itemById.get(screen.itemId);
              const tech = techById.get(screen.techId);
              if (!it || !tech) return null;
              const quote = it.priceByTech[tech.id];
              const isUnlocked = unlock !== null && unlockLeftSec > 0;
              return (
                <div className="grid flex-1 min-h-0 grid-cols-[42%_1fr] gap-7 pt-1" data-testid="gm-confirm-screen">
                  {/* 左侧项目展示卡 */}
                  <div className="relative flex flex-col justify-end overflow-hidden rounded-3xl border border-gm-gold/14 bg-gradient-to-br from-gm-warm via-gm-card to-gm-deep p-10">
                    <div className="mb-4 flex gap-1.5">
                      <span className="h-[3px] w-7 rounded bg-gm-slate" />
                      <span className="h-[3px] w-7 rounded bg-gm-gold-mid" />
                      <span className="h-[3px] w-7 rounded bg-gm-amber" />
                    </div>
                    <h2 className="font-serif text-[40px] font-medium text-gm-ink">{it.name}</h2>
                    <p className="mt-2 text-[16px] leading-relaxed text-gm-ink-3">
                      {it.groupName} {it.durationMinutes ? `· ${it.durationMinutes} 分钟` : ''} · {meta.badge}
                    </p>
                  </div>

                  {/* 右侧确认与双刷卡解锁区（不内置呼叫服务员按钮，仅保留灰态锁定按钮与底部文字提醒） */}
                  <div className="flex flex-col rounded-3xl border border-gm-gold/14 bg-gm-card-lo px-9 py-7">
                    <div className="flex items-center gap-5 rounded-2xl border border-gm-gold/12 bg-gm-card-hi px-5 py-4">
                      {tech.photos[0] && <img src={tech.photos[0]} alt={tech.name} className="size-20 rounded-xl object-cover object-top" />}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-3">
                          <span className="font-serif text-[26px] text-gm-ink">{tech.name}</span>
                          <span className="text-[16px] text-gm-muted">{tech.techNo} 号</span>
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-gm-gold/15 bg-gm-deep/60 px-3 py-0.5 text-[13px] text-gm-ink-2">
                            <span className="size-2 rounded-full bg-gm-ok" />
                            空闲
                          </span>
                        </div>
                        <div className="mt-1 text-[14px] text-gm-muted">
                          {tech.kind || '按摩'} · {tech.gradeLabel}
                          {tech.hiredDays !== null ? ` / 入职 ${tech.hiredDays} 天` : ''}
                        </div>
                        {tech.intro && <div className="mt-1 truncate text-[14px] text-gm-ink-3">{tech.intro}</div>}
                      </div>
                    </div>

                    <div className="mt-4 divide-y divide-gm-gold/10 text-[17px]">
                      <div className="flex items-center justify-between py-3">
                        <span className="w-32 text-gm-muted">服务项目</span>
                        <span className="flex-1 font-medium text-gm-ink">{it.name}</span>
                        <button type="button" onClick={() => setScreen({ kind: 'by_tech' })} className="text-[15px] text-gm-gold">
                          更换项目 ›
                        </button>
                      </div>
                      <div className="flex items-center py-3">
                        <span className="w-32 text-gm-muted">服务时长</span>
                        <span className="font-medium text-gm-ink">{it.durationMinutes ? `${it.durationMinutes} 分钟` : '标准时长'}</span>
                      </div>
                      <div className="flex items-center py-3">
                        <span className="w-32 text-gm-muted">{mode === 'lounge' ? '服务床位' : '当前房号'}</span>
                        <span className="font-medium text-gm-ink">
                          {view.space.label}
                          {mode === 'room' ? '（提交后由康美实时安排专属包房）' : ''}
                        </span>
                      </div>
                      {view.config.showPriceOnConfirm && quote && (
                        <div className="flex items-center py-3">
                          <span className="w-32 text-gm-muted">参考标价</span>
                          <span className="font-medium text-gm-gold-hi">
                            {formatYuan(quote.priceCents)}
                            <span className="ml-2 text-[14px] font-normal text-gm-muted">{quote.tierLabel ? `${quote.tierLabel} · ` : ''}记入手牌离店统一结算</span>
                          </span>
                        </div>
                      )}
                    </div>

                    {/* 两步解锁进度条 */}
                    <div className="mt-4 flex items-center gap-3">
                      <div
                        className={`flex flex-1 items-center gap-2.5 rounded-xl border px-4 py-2.5 text-[14px] ${
                          isUnlocked ? 'border-gm-ok/45 bg-gm-ok/12 font-medium text-gm-ok-ink' : 'border-gm-gold-mid bg-gm-gold/14 font-semibold text-gm-gold-pale'
                        }`}
                      >
                        <span
                          className={`inline-flex size-5 shrink-0 items-center justify-center rounded-full text-[12px] font-bold ${
                            isUnlocked ? 'bg-gm-ok text-gm-ok-bg' : 'bg-gm-gold text-gm-ink-dark'
                          }`}
                        >
                          {isUnlocked ? '✓' : '1'}
                        </span>
                        <span className="truncate">{isUnlocked ? `权限卡已解锁 · ${unlock.staffName}（剩余 ${unlockLeftSec}s）` : '呼叫服务员二次确认 · 刷权限卡解锁'}</span>
                      </div>
                      <span className="text-gm-muted">→</span>
                      <div
                        className={`flex flex-1 items-center gap-2.5 rounded-xl border px-4 py-2.5 text-[14px] ${
                          isUnlocked ? 'border-gm-gold-mid bg-gm-gold/14 font-semibold text-gm-gold-pale' : 'border-gm-gold/12 bg-gm-card-hi text-gm-muted'
                        }`}
                      >
                        <span
                          className={`inline-flex size-5 shrink-0 items-center justify-center rounded-full text-[12px] font-bold ${
                            isUnlocked ? 'bg-gm-gold text-gm-ink-dark' : 'bg-white/10 text-gm-muted'
                          }`}
                        >
                          2
                        </span>
                        <span className="truncate">{isUnlocked ? '请客人刷手牌完成下单' : '客人刷手牌完成下单（待解锁）'}</span>
                      </div>
                    </div>

                    {/* 刷卡感应引导框（纯提示，无呼叫服务员按钮） */}
                    <div
                      className={`mt-3 flex items-center gap-4 rounded-2xl border px-5 py-4 ${
                        isUnlocked ? 'border-gm-gold bg-gradient-to-br from-gm-gold-hi/18 to-gm-card' : 'border-gm-gold-mid/45 bg-gradient-to-br from-gm-gold/10 to-gm-card'
                      }`}
                    >
                      <div className="flex size-12 shrink-0 items-center justify-center rounded-xl border border-gm-gold/35 bg-gm-gold/12 text-gm-gold">
                        {isUnlocked ? <Nfc className="size-6" aria-hidden /> : <CreditCard className="size-6" aria-hidden />}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-[18px] font-semibold text-gm-gold-pale">
                          {cardBusy
                            ? isUnlocked
                              ? '正在提交订单…'
                              : '正在核验员工固定权限卡…'
                            : isUnlocked
                              ? '服务员已确认解锁 · 请客人轻贴手牌完成下单'
                              : '请先呼叫服务员二次确认，并由服务员刷权限卡解锁'}
                        </div>
                        <div className="mt-1 text-[14px] text-gm-ink-3">
                          {isUnlocked
                            ? mode === 'room'
                              ? `刷入客人手牌后将 0.5 秒实时传达至康美「项目安排」排房（${tech.name} ${tech.techNo} 号）。`
                              : `刷入客人手牌后将自动核对在店状态并直连系统挂账派钟（${tech.name} ${tech.techNo} 号 → ${view.space.label}）。`
                            : `服务员核对项目后将固定权限卡贴近感应区即可解锁下单（${usbStatus.connected ? 'USB 读卡器已就绪' : '请确认 USB 读卡器连接'}）。`}
                        </div>
                      </div>
                    </div>

                    {cardMessage && (
                      <div
                        className={`mt-3 rounded-xl border px-4 py-2.5 text-[14px] ${
                          cardMessage.tone === 'error' ? 'border-gm-danger/55 bg-gm-danger/15 text-gm-danger-ink' : 'border-gm-warn/50 bg-gm-warn/14 text-gm-gold-pale'
                        }`}
                        data-testid="gm-card-message"
                      >
                        {cardMessage.text}
                      </div>
                    )}

                    {/* 底部操作按钮：未解锁前为灰色禁用态 + 下方固定提醒话术 */}
                    <div className="mt-auto pt-4">
                      <div className="grid grid-cols-[210px_1fr] gap-4">
                        <button
                          type="button"
                          disabled={cardBusy}
                          onClick={() => {
                            if (isUnlocked) {
                              clearUnlock(true, unlock);
                              setCardMessage(null);
                            } else {
                              setScreen({ kind: 'by_project' });
                            }
                          }}
                          className="tap relative h-[58px] rounded-full border border-gm-gold/20 bg-gm-card-hi text-[17px] text-gm-ink-2"
                        >
                          {isUnlocked ? '重新锁定' : '更换技师'}
                        </button>

                        {!isUnlocked ? (
                          <button
                            type="button"
                            disabled
                            data-testid="gm-order-locked-btn"
                            className="flex h-[58px] cursor-not-allowed items-center justify-center gap-2 rounded-full border border-white/10 bg-gm-locked text-[18px] font-medium text-gm-locked-ink"
                          >
                            <Lock className="size-4" aria-hidden />
                            确认下单（待解锁）
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled
                            data-testid="gm-order-unlocked-btn"
                            className="flex h-[58px] items-center justify-center gap-2 rounded-full bg-gradient-to-br from-gm-gold-hi to-gm-gold-lo text-[18px] font-semibold text-gm-ink-dark shadow-[0_8px_24px_rgba(210,174,112,0.26)]"
                          >
                            <Nfc className="size-5" aria-hidden />
                            {cardBusy ? '正在提交…' : '已解锁 · 请刷客人手牌下单'}
                          </button>
                        )}
                      </div>

                      <div className={`mt-2.5 flex items-center justify-center gap-1.5 text-[14px] ${isUnlocked ? 'text-gm-ok-ink' : 'text-gm-gold-mid'}`} data-testid="gm-order-tip">
                        {!isUnlocked && <Info className="size-4 shrink-0 text-gm-gold" aria-hidden />}
                        <span>{isUnlocked ? '✓ 服务员二次确认已完成，请客人将手牌贴近感应区即可完成下单' : '下单前需先呼叫服务员进行二次确认，由服务员刷权限卡解锁后再刷手牌下单'}</span>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}
        </>
      )}
    </div>
  );
}

function TechPhotoCard({ tech, rank, selected = false, onClick }: { tech: GuestMassageTech; rank: number; selected?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid={`gm-tech-${tech.id}`}
      className={`flex min-h-0 flex-col overflow-hidden rounded-2xl border bg-gm-card text-left transition ${
        selected ? 'border-gm-gold-mid ring-1 ring-gm-gold-mid/60' : 'border-gm-gold/12 hover:border-gm-gold/45'
      }`}
    >
      <div className="relative flex-1 min-h-0 w-full overflow-hidden bg-gm-bg">
        {tech.photos[0] && <img src={tech.photos[0]} alt={tech.name} className="size-full object-cover object-top" />}
        <span className="absolute top-3 left-3 flex size-8 items-center justify-center rounded-full bg-gm-deep/75 text-[13px] font-medium text-gm-ink tabular-nums">
          {String(rank).padStart(2, '0')}
        </span>
        <span className="absolute top-3 right-3 inline-flex items-center gap-1.5 rounded-full bg-gm-deep/75 px-3 py-1 text-[12px] text-gm-ink">
          <span className={`size-2 rounded-full ${tech.status === 'idle' ? 'bg-gm-ok' : tech.status === 'busy' ? 'bg-gm-warn' : 'bg-gm-locked-ink'}`} />
          {tech.status === 'idle' ? '空闲' : tech.status === 'busy' ? '上钟中' : '休息中'}
        </span>
        {tech.isRecommended && tech.status === 'idle' && <span className="absolute bottom-3 left-3 rounded-full bg-gm-gold-hi px-3 py-1 text-[12px] font-semibold text-gm-ink-dark">店长推荐</span>}
        {tech.status === 'busy' && tech.freeInMinutes !== null && (
          <span className="absolute bottom-3 left-3 rounded-full bg-gm-deep/80 px-3 py-1 text-[12px] text-gm-gold-hi">约 {tech.freeInMinutes} 分钟后空闲</span>
        )}
      </div>
      <div className="shrink-0 px-4 py-3">
        <div className="flex items-baseline justify-between">
          <div className="min-w-0 truncate">
            <span className="text-[20px] font-medium text-gm-ink">{tech.name}</span>
            <span className="ml-2 text-[14px] text-gm-muted">{tech.techNo} 号</span>
          </div>
          {selected ? (
            <span className="flex size-5 items-center justify-center rounded-full bg-gm-gold text-gm-ink-dark">
              <Check className="size-3.5" aria-hidden />
            </span>
          ) : (
            <ChevronRight className="size-4 text-gm-muted" aria-hidden />
          )}
        </div>
        <div className="mt-1 flex items-center justify-between text-[13px] text-gm-muted">
          <span className="truncate">
            {tech.kind || '按摩'} · {tech.gradeLabel.replace('技师', '')}
          </span>
          {tech.hiredDays !== null && <span className="shrink-0">入职 {tech.hiredDays} 天</span>}
        </div>
      </div>
    </button>
  );
}
