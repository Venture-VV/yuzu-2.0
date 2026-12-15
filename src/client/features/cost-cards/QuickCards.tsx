// 快捷成本卡（店主 2026-12-14「成本卡第四次优化」，docs/COST_CARDS.md 第 13 节）：
//   · 一、原料货架旁一个独立的「快捷成本卡」按钮，点开面板：按菜品名称搜索、修改（原料、用量；能填单换价的还能改原料的采购价）、删除；
//     选中一张 → 跳到「我要建单」，原料货架只列这张卡的原料（带出用量），核对无误再「一键生成成本」；
//   · 二、「当日汇总」里把所有快捷成本卡排成卡片（QuickWall），当天直接看、点选，不用翻历史记录；
//   · 金额按原料现在的采购价算（与建卡同一个 itemLineCents），只作参考；生成的卡以服务端此刻算的为准。
// 以前建单页上方那一排快捷成本卡（店主 2026-12-12 加了搜索）去掉了：一排划不过来，改成面板。

import { useMemo, useState } from 'react';
import {
  baseUnitOf,
  COST_BOARD_LABELS,
  COST_BOARDS,
  itemLineCents,
  itemRefCents,
  MAX_PRICE_CENTS,
  refUnitOf,
  yuanText,
  type CostBoard,
  type CostCardLine,
  type CostItem,
  type CostQuick,
} from '@shared/cost-cards';
import { parseYuan } from '@shared/money';
import { composing } from '../../lib/keymap';
import { cn, uuid } from '../../lib/utils';
import { failText, unsettledText, useCc, useUnsettled, writeOp, type CcCtx } from './cc-context';
import { boardCls, ConfirmModal, DetailBox, Ic, LinesTable, Modal, useHost, yuan } from './cc-kit';
import { autoFocusOn } from '../../lib/keysMode';

/** 当日汇总里先排几张，其余「展开全部」 */
const WALL_FIRST = 12;

export interface QuickCost {
  /** 按现价的合计（分；删掉了的原料不算） */
  cents: number;
  /** 还在的原料（按卡里的先后） */
  live: { item: CostItem; qtyMilli: number; cents: number }[];
  /** 原料删掉了、带不进来的几样 */
  dropped: number;
}

/** 一张快捷成本卡按原料现在的采购价算（页面上的参考；建卡以服务端为准） */
export function quickCost(qk: CostQuick, byId: ReadonlyMap<number, CostItem>): QuickCost {
  const live = qk.lines.flatMap((l) => {
    const item = byId.get(l.itemId);
    return item && item.board === qk.board ? [{ item, qtyMilli: l.qtyMilli, cents: itemLineCents(l.qtyMilli, item.priceCents, item.sizeMilli) }] : [];
  });
  return { cents: live.reduce((n, l) => n + l.cents, 0), live, dropped: qk.lines.length - live.length };
}

/** 卡里有哪些原料（前几样的名字） */
const ingredientsText = (c: QuickCost, max = 6) =>
  c.live.length
    ? `${c.live
        .slice(0, max)
        .map((l) => l.item.name)
        .join('、')}${c.live.length > max ? ` 等 ${c.live.length} 样` : ''}`
    : '原料都已删除';

/** 板块 · 部门 · 几样原料（只管一个部门的人不写部门；只有一个板块的不写板块） */
function metaText(cc: CcCtx, qk: CostQuick, c: QuickCost): string {
  return [cc.boards.length > 1 ? COST_BOARD_LABELS[qk.board] : '', !cc.dept && qk.deptName ? qk.deptName : '', `${qk.lines.length} 样原料`, c.dropped ? `${c.dropped} 样已删除` : '']
    .filter(Boolean)
    .join(' · ');
}

/** 按菜品名称（不分大小写）与板块筛 */
function filterQuicks(list: readonly CostQuick[], query: string, board: CostBoard | 'all'): CostQuick[] {
  const q = query.trim().toLowerCase();
  return list.filter((qk) => (board === 'all' || qk.board === board) && (!q || qk.name.toLowerCase().includes(q)));
}

/** 选用、修改、删除（面板、卡片墙、明细三处共用）；back：取消确认时回到哪里（面板里点的回到面板） */
export function useQuickActions(back?: () => void) {
  const cc = useCc();
  const host = useHost();
  const removing = useUnsettled(cc, 'cost_card_quick');

  /** 单子里有东西、或正在修改别的，先确认（会被换掉） */
  const guard = (qk: CostQuick, mode: 'use' | 'edit', run: () => void) => {
    const d = cc.draft;
    const busy = d.editing || d.editingQuick || d.lines.length > 0 || (d.name.trim() !== '' && d.name.trim() !== qk.name);
    if (!busy || (mode === 'edit' && d.editingQuick?.id === qk.id)) return run();
    const text = d.editing
      ? `正在修改成本卡「${d.editing.name}」，换成快捷成本卡「${qk.name}」会放弃这次修改。`
      : d.editingQuick
        ? `正在修改快捷成本卡「${d.editingQuick.name}」，没保存的改动会丢掉。`
        : `「我要建单」里的品名和 ${d.lines.length} 项原料会换成「${qk.name}」的。`;
    host.open(<ConfirmModal title={mode === 'use' ? '换成这张快捷成本卡？' : '修改这张快捷成本卡？'} text={text} okText={mode === 'use' ? '换成这张' : '去修改'} onOk={run} onCancel={back} />);
  };

  const pick = (qk: CostQuick) =>
    guard(qk, 'use', () => {
      host.close();
      const r = cc.pickQuick(qk);
      host.toast(
        r.dropped ? `已带出「${qk.name}」的 ${r.lines} 样原料（${r.dropped} 样已删除，没带进来），核对后点「一键生成成本」` : `已带出「${qk.name}」的 ${r.lines} 样原料，核对后点「一键生成成本」`,
        r.dropped ? 'info' : 'ok',
      );
    });

  const edit = (qk: CostQuick) =>
    guard(qk, 'edit', () => {
      host.close();
      const r = cc.editQuick(qk);
      host.toast(r.dropped ? `正在修改「${qk.name}」：${r.dropped} 样原料已删除，没带进来` : `正在修改「${qk.name}」：改好原料与用量后点「保存快捷成本卡」`, 'info');
    });

  const remove = (qk: CostQuick) => {
    if (removing) return host.toast(unsettledText('修改或删除快捷成本卡'), 'info');
    host.open(
      <ConfirmModal
        title="删除快捷成本卡？"
        text={`「${qk.name}」从快捷成本卡里删掉，不再列出；已经建好的成本卡不受影响。`}
        okText="删除"
        onCancel={back}
        onOk={() => {
          writeOp(cc, { type: 'cost_card_quick', url: `/api/erp/cost-cards/quicks/${qk.id}/remove`, body: { clientKey: uuid() }, summary: `删除快捷成本卡 · ${qk.name}` })
            .then(() => host.toast(`已删除快捷成本卡「${qk.name}」`, 'info'))
            .catch((e: unknown) => host.toast(failText(e, '删除'), 'info'))
            .finally(() => {
              void cc.refresh();
              back?.();
            });
        }}
      />,
    );
  };

  return { pick, edit, remove };
}

/** 各板块的筛选（只管一个板块的人不显示） */
function BoardChips({ quicks, board, setBoard }: { quicks: readonly CostQuick[]; board: CostBoard | 'all'; setBoard: (b: CostBoard | 'all') => void }) {
  const cc = useCc();
  if (cc.boards.length < 2) return null;
  const has = COST_BOARDS.filter((b) => quicks.some((qk) => qk.board === b));
  if (has.length < 2) return null;
  return (
    <div className="filter-chips" role="group" aria-label="按板块筛">
      {(['all', ...has] as const).map((b) => (
        <button key={b} type="button" className={cn('fchip', board === b && 'on')} aria-pressed={board === b} onClick={() => setBoard(b)}>
          {b === 'all' ? '全部板块' : COST_BOARD_LABELS[b]}
        </button>
      ))}
    </div>
  );
}

/** 搜索框：只剩一张时回车直接选用（输入法选字的回车不算），Esc 清空 */
function QuickSearch({ value, onChange, onEnter, autoFocus, testId }: { value: string; onChange: (v: string) => void; onEnter?: () => void; autoFocus?: boolean; testId: string }) {
  return (
    <div className="search cc-qsearch">
      <Ic n="search" w={2} />
      <input
        type="text"
        placeholder="搜索菜品名称"
        aria-label="按菜品名称搜索快捷成本卡"
        enterKeyHint="search"
        // 面板一打开就能打字
        autoFocus={!!autoFocus && autoFocusOn()}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (composing(e)) return;
          if (e.key === 'Enter' && onEnter) {
            e.preventDefault();
            onEnter();
          } else if (e.key === 'Escape' && value) {
            e.preventDefault();
            e.stopPropagation();
            onChange('');
          }
        }}
        data-testid={testId}
      />
    </div>
  );
}

/** 搜不到 / 还没有快捷成本卡 */
function QuickEmpty({ total, query, clear }: { total: number; query: string; clear: () => void }) {
  return (
    <div className="empty cc-qempty" role="status">
      <div className="ic">
        <Ic n={total ? 'search' : 'bolt'} />
      </div>
      {total ? (
        <>
          <div className="t">没有菜品名称里带「{query.trim()}」的快捷成本卡</div>
          <button type="button" className="btn soft sm" onClick={clear} data-testid="cc-quick-clear">
            清除搜索
          </button>
        </>
      ) : (
        <>
          <div className="t">还没有快捷成本卡</div>
          <div className="s">建单时勾「设为快捷成本卡」，或在顶栏「导入成本卡表」导进来</div>
        </>
      )}
    </div>
  );
}

/** 一、原料货架旁「快捷成本卡」按钮点开的面板：搜索、选用、修改、删除 */
export function QuickPanel({ initialQuery = '', initialBoard }: { initialQuery?: string; initialBoard?: CostBoard | 'all' }) {
  const cc = useCc();
  const host = useHost();
  const [query, setQuery] = useState(initialQuery);
  const [board, setBoard] = useState<CostBoard | 'all'>(initialBoard ?? 'all');
  const reopen = () => host.open(<QuickPanel initialQuery={query} initialBoard={board} />);
  const act = useQuickActions(reopen);
  const byId = useMemo(() => new Map(cc.items.map((i) => [i.id, i])), [cc.items]);
  const shown = filterQuicks(cc.quicks, query, board);
  return (
    <Modal size="wide" badge="bolt" title="快捷成本卡" sub="选一张带到原料货架，核对无误后一键生成成本卡" testId="cc-quick-panel">
      <div className="cc-qp-tools">
        <QuickSearch value={query} onChange={setQuery} autoFocus onEnter={() => (shown.length === 1 && query.trim() ? act.pick(shown[0]!) : undefined)} testId="cc-quick-search" />
        <BoardChips quicks={cc.quicks} board={board} setBoard={setBoard} />
        <span className="cc-qp-count num" role="status" data-testid="cc-quick-count">
          {shown.length === cc.quicks.length ? `共 ${cc.quicks.length} 张` : `筛出 ${shown.length} / ${cc.quicks.length} 张`}
        </span>
      </div>
      {shown.length ? (
        <div className="cc-qp-list" role="list">
          {shown.map((qk) => {
            const c = quickCost(qk, byId);
            return (
              <div key={qk.id} className={cn('cc-qrow', boardCls(qk.board), cc.draft.from?.quickId === qk.id && 'on')} role="listitem" data-testid="cc-quick-row">
                <button type="button" className="cc-qrow-main" onClick={() => act.pick(qk)} aria-label={`选用快捷成本卡${qk.name}`}>
                  <span className="bar" />
                  <span className="txt">
                    <span className="nm">{qk.name}</span>
                    <span className="mt">{metaText(cc, qk, c)}</span>
                    <span className="ing">{ingredientsText(c)}</span>
                  </span>
                  <span className="amt num">{yuan(c.cents)}</span>
                  <span className="go">
                    选用
                    <Ic n="arrow" w={2.2} />
                  </span>
                </button>
                <button type="button" className="btn ghost sm" onClick={() => act.edit(qk)} aria-label={`修改快捷成本卡${qk.name}`} data-testid="cc-quick-edit">
                  <Ic n="edit" w={2} />
                  修改
                </button>
                <button type="button" className="icon-btn cc-qrow-del" onClick={() => act.remove(qk)} aria-label={`删除快捷成本卡${qk.name}`} data-testid="cc-quick-del">
                  <Ic n="trash" />
                </button>
              </div>
            );
          })}
        </div>
      ) : (
        <QuickEmpty total={cc.quicks.length} query={query} clear={() => setQuery('')} />
      )}
      <p className="form-note">金额按原料现在的采购价算，只作参考。「修改」只改这张快捷成本卡的原料与用量，已经建好的成本卡不动；「删除」只是不再列出。</p>
    </Modal>
  );
}

/** 原料货架旁的按钮 */
export function QuickButton() {
  const cc = useCc();
  const host = useHost();
  const n = cc.quicks.length;
  return (
    <button type="button" className="cc-qbtn" onClick={() => host.open(<QuickPanel initialBoard={cc.boards.length > 1 ? cc.draft.board : 'all'} />)} data-testid="cc-quick-open">
      <Ic n="bolt" w={2} />
      快捷成本卡
      {n ? <span className="cnt num">{n}</span> : null}
    </button>
  );
}

/** 快捷成本卡的明细：每样原料按现价、合计；选用、修改、删除 */
export function QuickDetailModal({ qk }: { qk: CostQuick }) {
  const cc = useCc();
  const act = useQuickActions();
  const byId = useMemo(() => new Map(cc.items.map((i) => [i.id, i])), [cc.items]);
  const c = quickCost(qk, byId);
  const lines: CostCardLine[] = [
    ...c.live.map((l) => ({
      itemId: l.item.id,
      name: l.item.name,
      qtyMilli: l.qtyMilli,
      qtyUnit: baseUnitOf(l.item),
      refCents: itemRefCents(l.item),
      refUnit: refUnitOf(l.item),
      subCents: l.cents,
      deleted: false,
    })),
    ...Array.from({ length: c.dropped }, () => ({ itemId: null, name: '（原料已删除）', qtyMilli: 0, qtyUnit: '', refCents: 0, refUnit: '', subCents: 0, deleted: true })),
  ];
  return (
    <Modal size="wide" badge="bolt" title={qk.name} sub={`${metaText(cc, qk, c)} · ${qk.updatedBy} 设于 ${cc.fmt.full(qk.updatedAt)}`} testId="cc-quick-detail">
      <div className="result-total">
        <span className="lb">按现价的成本</span>
        <i>每份 · 参考</i>
        <b className="num">{yuan(c.cents)}</b>
      </div>
      <DetailBox title="原料明细" count={`${qk.lines.length} 项`} asDetails>
        <LinesTable lines={lines} />
      </DetailBox>
      <div className="confirm-actions">
        <button type="button" className="btn ghost" onClick={() => act.remove(qk)}>
          <Ic n="trash" w={2} />
          删除
        </button>
        <button type="button" className="btn ghost" onClick={() => act.edit(qk)}>
          <Ic n="edit" w={2} />
          修改
        </button>
        <button type="button" className="btn primary" onClick={() => act.pick(qk)} data-testid="cc-quick-detail-use">
          <Ic n="arrow" w={2.2} />
          带到原料货架
        </button>
      </div>
    </Modal>
  );
}

/** 二、「当日汇总」里的快捷成本卡卡片：当天直接看、点一张带到原料货架 */
export function QuickWall({ query, setQuery }: { query: string; setQuery: (q: string) => void }) {
  const cc = useCc();
  const host = useHost();
  const act = useQuickActions();
  const [board, setBoard] = useState<CostBoard | 'all'>('all');
  const [more, setMore] = useState(false);
  const byId = useMemo(() => new Map(cc.items.map((i) => [i.id, i])), [cc.items]);
  const all = filterQuicks(cc.quicks, query, board);
  const folded = !more && !query.trim() && all.length > WALL_FIRST;
  const shown = folded ? all.slice(0, WALL_FIRST) : all;
  return (
    <div className="bill-panel cc-qwall" data-testid="cc-quick-wall">
      <div className="bill-head">
        <span className="t cc-qwall-t">
          <Ic n="bolt" w={2} />
          快捷成本卡
        </span>
        <span className="s">{cc.quicks.length ? `共 ${cc.quicks.length} 张 · 点一张带到原料货架，核对后一键生成成本卡` : '还没有快捷成本卡'}</span>
        {cc.quicks.length ? (
          <div className="right">
            <QuickSearch value={query} onChange={setQuery} onEnter={() => (all.length === 1 && query.trim() ? act.pick(all[0]!) : undefined)} testId="cc-wall-search" />
          </div>
        ) : null}
      </div>
      {cc.quicks.length ? (
        <div className="cc-qwall-filter">
          <BoardChips quicks={cc.quicks} board={board} setBoard={setBoard} />
        </div>
      ) : null}
      {shown.length ? (
        <div className="cc-qgrid" role="list">
          {shown.map((qk) => {
            const c = quickCost(qk, byId);
            return (
              <div key={qk.id} className={cn('cc-qtile', boardCls(qk.board))} role="listitem" data-testid="cc-quick-tile">
                <button type="button" className="cc-qtile-main" onClick={() => act.pick(qk)} aria-label={`选用快捷成本卡${qk.name}，带到原料货架`}>
                  <span className="hd">
                    {cc.boards.length > 1 ? <span className="cat-pill">{COST_BOARD_LABELS[qk.board]}</span> : null}
                    {!cc.dept && qk.deptName ? <span className="dp">{qk.deptName}</span> : null}
                  </span>
                  <span className="nm">{qk.name}</span>
                  <span className="ing">{ingredientsText(c, 4)}</span>
                  <span className="ft">
                    <span className="amt num">{yuan(c.cents)}</span>
                    <span className="n">
                      {qk.lines.length} 样{c.dropped ? ` · ${c.dropped} 样已删除` : ''}
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  className="icon-btn cc-qtile-info"
                  aria-label={`看快捷成本卡${qk.name}的明细`}
                  onClick={() => host.open(<QuickDetailModal qk={qk} />)}
                  data-testid="cc-quick-tile-info"
                >
                  <Ic n="list" w={2} />
                </button>
              </div>
            );
          })}
        </div>
      ) : (
        <QuickEmpty total={cc.quicks.length} query={query} clear={() => setQuery('')} />
      )}
      {all.length > WALL_FIRST && !query.trim() ? (
        <div className="cc-qwall-more">
          <button type="button" className="btn ghost sm" aria-expanded={more} onClick={() => setMore((m) => !m)} data-testid="cc-quick-more">
            {more ? '收起' : `展开全部 ${all.length} 张`}
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** 价格（填单换价同一个接口）：改的是这样原料的采购价，用到它的卡都跟着变；只有能填单换价的人用得到 */
export function PriceEditModal({ item }: { item: CostItem }) {
  const cc = useCc();
  const host = useHost();
  const pending = useUnsettled(cc, 'cost_item_price');
  const [value, setValue] = useState(yuanText(item.priceCents));
  const [saving, setSaving] = useState(false);
  const [bad, setBad] = useState<string | null>(null);
  const save = async () => {
    const cents = parseYuan(value);
    if (cents === null || cents < 0 || cents > MAX_PRICE_CENTS) return setBad('请填正确的价钱（元，最多两位小数）');
    if (cents === item.priceCents) return host.close();
    if (pending) return setBad(unsettledText('改价'));
    setSaving(true);
    setBad(null);
    try {
      const r = await writeOp<{ cards: number }>(cc, {
        type: 'cost_item_price',
        method: 'PUT',
        url: `/api/erp/cost-cards/items/${item.id}/price`,
        body: { clientKey: uuid(), priceCents: cents, expectedPriceCents: item.priceCents },
        summary: `${COST_BOARD_LABELS[item.board]} · ${item.name} ¥${yuanText(item.priceCents)} → ¥${yuanText(cents)}`,
      });
      host.close();
      host.toast(`${item.name} ¥${yuanText(item.priceCents)} → ¥${yuanText(cents)}，已记入价格浮动${r.cards ? `，${r.cards} 张成本卡已重算` : ''}`, 'ok');
    } catch (e) {
      setBad(failText(e, '这次改价'));
    } finally {
      setSaving(false);
      void cc.refresh();
    }
  };
  return (
    <Modal width={440} badge="tag" title={`改采购价 · ${item.name}`} sub="与「填单换价」同一个价：所有用到它的成本卡、快捷成本卡都按新价算" testId="cc-price-edit">
      <div className="field">
        <label htmlFor="cc-price-edit-input">
          采购价（元 / {item.pack}
          {item.unit === 'pc' && item.sizeMilli === 1000 ? '' : `，每${item.pack}含 ${item.sizeMilli / 1000}${baseUnitOf(item)}`}）
        </label>
        <input
          id="cc-price-edit-input"
          inputMode="decimal"
          autoFocus={autoFocusOn()}
          value={value}
          aria-invalid={bad ? true : undefined}
          aria-describedby={bad ? 'cc-price-edit-err' : undefined}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (!composing(e) && e.key === 'Enter') void save();
          }}
          data-testid="cc-price-edit-input"
        />
      </div>
      {bad ? (
        <p id="cc-price-edit-err" className="cc-price-bad" role="alert">
          {bad}
        </p>
      ) : (
        <p className="form-note">现在 ¥{yuanText(item.priceCents)}；每次改价都记一条价格浮动。</p>
      )}
      <div className="confirm-actions">
        <button type="button" className="btn ghost" onClick={host.close}>
          取消
        </button>
        <button type="button" className="btn primary" disabled={saving} onClick={() => void save()} data-testid="cc-price-edit-save">
          {saving ? '正在保存…' : '保存新价'}
        </button>
      </div>
    </Modal>
  );
}
