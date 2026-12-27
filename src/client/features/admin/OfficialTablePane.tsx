// 价目与套餐 · 技师项目正式表（技师项目与提成 12.08 第 3 批，docs/TECH_COMMISSION_1208.md 第 6 节）：
//   · 有生效中的全品类价目表时（店主 2026-12-26，docs/PRICE_CATALOG.md 第 19 节）：照它的「按摩及助浴价格」核对。切换生效、改价目时已经自动同步，
//     都对得上时这里是空的；列出来的点「套用」照价目表再同步一次；分类认不准的选一个；次卡、兑换券没用完、先不停的能自己点停；
//   · 还没有生效的价目表时，按正式表核对项目：正式表一行对系统里的一个项目，列出要改的分类、时长、钟型与要新建的；点「套用」才改，已有项目的价格不动（TK15），
//     缺时长、价格的列为待补（TK16）。套用带核对时的摘要与操作编号：核对后有人改过项目就拒绝；
//     发出以前把编号与原请求存进本机并读回核对（lib/localOps.ts，存不了就不发），没收到回话的列在卡片上、刷新页面也在，按原内容重提（同一个编号不会重复建）；
//   · 分类的数字快捷键：选项目时按数字（房态问一句里敲「/数字」）只列那一类；没设过的按分类先后 1–9。

import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CATEGORY_HOTKEYS, CLOCK_KIND_LABELS, categoryTabName, itemCategoryTabs, type CategoryHotkeys } from '@shared/catalog';
import { planNames } from '@shared/price-item-sync';
import { TANGQI_CATEGORIES, type OfficialApplyResult, type OfficialPlan, type OfficialPlanRow } from '@shared/tangqi-items';
import { api, errorMessage, isRejected } from '../../lib/api';
import { createLocalOps } from '../../lib/localOps';
import { useCatalog } from '../../lib/queries';
import { formatDateTime, uuid } from '../../lib/utils';
import { invalidateDomain } from '../../lib/queryDomains';
import { DataTable, type DataColumn } from '../../components/DataTable';
import { Money } from '../../components/Money';
import { Dialog } from '../../components/Overlay';
import { useToast } from '../../components/Toast';
import { Badge, Button, Card, Notice, SectionTitle, Segmented, Select } from '../../components/ui';
import { DialogActions, optionList } from './formParts';
import { useSaving } from './useSaving';
import { PendingResend, useLocalOpSave } from './localOpSave';

const PLAN_KEY = ['admin', 'catalog-official'] as const;
const ACTION_LABELS: Record<OfficialPlanRow['action'], string> = { same: '已一致', update: '要改', create: '要新建', skip: '不处理', outside: '价目表里没有' };
const ACTION_TONES: Record<OfficialPlanRow['action'], 'moss' | 'ember' | 'lake' | 'neutral'> = { same: 'moss', update: 'ember', create: 'lake', skip: 'neutral', outside: 'ember' };

const OFFICIAL_URL = '/api/admin/catalog/official';
const STOP_URL = '/api/admin/item-room-groups/stop-outside';
type ApplyBody = { clientKey: string; planHash: string; itemCategories?: Record<string, string> };
const isTextMap = (v: unknown): v is Record<string, string> => typeof v === 'object' && v !== null && !Array.isArray(v) && Object.values(v).every((x) => typeof x === 'string');
const isApplyBody = (b: unknown): b is ApplyBody =>
  typeof b === 'object' &&
  b !== null &&
  !Array.isArray(b) &&
  ['clientKey,planHash', 'clientKey,itemCategories,planHash'].includes(Object.keys(b).sort().join(',')) &&
  ((b as ApplyBody).itemCategories === undefined || isTextMap((b as ApplyBody).itemCategories)) &&
  typeof (b as ApplyBody).clientKey === 'string' &&
  typeof (b as ApplyBody).planHash === 'string' &&
  /^[0-9a-f]{64}$/.test((b as ApplyBody).planHash);
/** 只认「套用」这一种请求（本机存储谁都能改，见 lib/localOps.ts）；列出来的说明照内容写，不用存着的 summary */
const officialOps = createLocalOps('yuzu.catalogOfficial.v1', {
  accept: (op) => op.method === 'POST' && op.url === OFFICIAL_URL && isApplyBody(op.body) && op.body.clientKey === op.key,
});
const APPLY_SUMMARY = '套用技师项目';

/** 一行要改的里，除了分类要选的那一样还有没有别的（没选分类时，只有这一样的不算要改） */
const onlyChoice = (r: OfficialPlanRow) => !!r.choose && !r.choose.must && r.changes.length <= 1;

function OfficialTableCard() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: PLAN_KEY, queryFn: () => api.get<OfficialPlan>('/api/admin/catalog/official') });
  const [show, setShow] = useState<'todo' | 'all'>('todo');
  /** 分类认不准的选了哪个（行的键 → 分类） */
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [stopping, setStopping] = useState<OfficialPlanRow | null>(null);
  const applying = useLocalOpSave<OfficialApplyResult>(officialOps, {
    unsure: { title: '这次套用还不确定生效没有', body: '已记在这台电脑上：在卡片上按原内容重提核对，不会重复建。' },
    refused: '那一次没有套用',
    onSaved: (r) => {
      qc.setQueryData(PLAN_KEY, r.plan);
      void invalidateDomain(qc, 'prices', { keep: PLAN_KEY });
      setPicks({});
      toast({ tone: 'success', title: `${r.replayed ? '这一次之前已经套用过：' : '已套用：'}改了 ${r.updated} 个、新建 ${r.created} 个${r.stopped ? `、停用 ${r.stopped} 个` : ''}` });
    },
    // 服务端明确拒绝的（核对后有改动等）重新核对；本机存不了记录的没有发出去，只照原话写
    onRefused: (e, resent) => {
      if (resent || isRejected(e)) void q.refetch();
    },
  });
  const { pending, busy, resending, error } = applying;
  const plan = q.data;
  const rows = useMemo(() => (plan ? (show === 'all' ? plan.rows : plan.rows.filter((r) => r.action !== 'same')) : undefined), [plan, show]);
  const byPrice = plan?.source === 'price';
  const updates = plan ? plan.rows.filter((r) => r.action === 'update' && (!onlyChoice(r) || picks[r.key])).length : 0;
  const creates = plan?.counts.create ?? 0;
  const stops = plan?.toStop ?? 0;
  const todo = updates + creates + stops;
  const missing = plan?.rows.filter((r) => r.choose?.must && !picks[r.key]) ?? [];

  const apply = () => {
    if (!plan) return;
    const clientKey = uuid();
    // 只带这一份里真要选的（选完以后重新核对过、那一行没了的不带）
    const chosen = Object.fromEntries(plan.rows.filter((r) => r.choose && picks[r.key]).map((r) => [r.key, picks[r.key]!]));
    const body: ApplyBody = { clientKey, planHash: plan.planHash, ...(Object.keys(chosen).length ? { itemCategories: chosen } : {}) };
    return applying.send({ key: clientKey, method: 'POST', url: OFFICIAL_URL, body, summary: APPLY_SUMMARY });
  };

  const {
    busy: stopBusy,
    error: stopError,
    run: runStop,
  } = useSaving((e) => {
    setStopping(null);
    // 停过的再停一次什么都不改：没收到结果的重新核对就看得到停了没有
    void q.refetch();
    return isRejected(e) ? errorMessage(e) : `${errorMessage(e)}：没收到结果，可能已经停用了，看下面还在不在`;
  });
  const stop = (r: OfficialPlanRow) =>
    runStop(async () => {
      await api.post(STOP_URL, { itemIds: [r.itemId] });
      setStopping(null);
      await invalidateDomain(qc, 'prices');
      toast({ tone: 'success', title: `「${r.name}」已停用` });
    });

  const columns: DataColumn<OfficialPlanRow>[] = [
    { key: 'name', header: byPrice ? '项目' : '正式表项目', className: 'pl-4', cell: (r) => <span className="font-semibold">{r.name}</span> },
    { key: 'cat', header: '分类', cellClassName: 'text-ink-2', cell: (r) => r.category },
    {
      key: 'min',
      header: '时长',
      cellClassName: 'num text-ink-2',
      cell: (r) => (r.minutes ? `${r.minutes} 分钟${r.clockKind ? ` · ${CLOCK_KIND_LABELS[r.clockKind]}` : ''}` : byPrice ? '—' : '待补'),
    },
    {
      key: 'price',
      header: byPrice ? '价目表价格（专业 / 资深）' : '正式表价格（专业 / 资深）',
      cellClassName: 'text-ink-2',
      cell: (r) =>
        r.professional === null ? (
          '—'
        ) : (
          <span className="flex gap-1.5">
            <Money cents={r.professional} />
            {r.premium !== null && (
              <>
                / <Money cents={r.premium} />
              </>
            )}
          </span>
        ),
    },
    { key: 'action', header: '核对', cell: (r) => <Badge tone={ACTION_TONES[r.action]}>{ACTION_LABELS[r.action]}</Badge> },
    {
      key: 'changes',
      header: '要改的 / 说明',
      cellClassName: 'text-[12.5px] text-ink-2',
      cell: (r) => (
        <>
          {r.changes.join('；')}
          {r.note && <span className="block text-ink-4">{r.note}</span>}
          {r.choose && (
            <Select
              fullWidth={false}
              className="mt-1 h-9 text-[13px]"
              aria-label={`「${r.name}」的分类`}
              value={picks[r.key] ?? ''}
              disabled={busy}
              onChange={(e) => setPicks((p) => ({ ...p, [r.key]: e.target.value }))}
              data-testid={`official-choose-${r.name}`}
            >
              <option value="">{r.choose.must ? '选分类' : '先不改'}</option>
              {optionList(r.choose.options, (c) => [c, c])}
            </Select>
          )}
          {r.stop === 'ask' && (
            <Button size="sm" variant="ghost" className="mt-1" disabled={stopBusy || busy} onClick={() => setStopping(r)} data-testid={`official-stop-${r.name}`}>
              现在就停用
            </Button>
          )}
        </>
      ),
    },
  ];

  return (
    <Card className="p-5" data-testid="official-table">
      <SectionTitle
        aside={
          <Button
            variant="primary"
            size="sm"
            loading={busy}
            disabled={!plan || todo === 0 || missing.length > 0 || pending.length > 0 || resending !== null}
            onClick={() => void apply()}
            data-testid="official-apply"
          >
            {`套用（改 ${updates} 个、新建 ${creates} 个${byPrice ? `、停用 ${stops} 个` : ''}）`}
          </Button>
        }
      >
        {plan?.source === 'sheet' ? '按正式表核对技师项目' : '按价目表核对技师项目'}
      </SectionTitle>
      {plan &&
        (byPrice ? (
          <p className="mt-1 text-[12.5px] text-ink-3">
            照生效中的价目表「{plan.title}」里的「按摩及助浴价格」核对，共 {plan.rows.length - plan.counts.outside}{' '}
            项。切换生效、在「全品类价目表」里改项目时已经自动同步：名称、时长、价格照价目表，单钟 / 双钟按时长算，价目表里没有的停用（历史单据保留）。平时这里是空的；列出来的点「套用」再同步一次。
          </p>
        ) : (
          <p className="mt-1 text-[12.5px] text-ink-3">
            全品类价目表还没有生效，先按门店正式表《汤崎技师项目1.xlsx》（2026-12-08）共 {plan.rows.length} 项核对。名称不管空格对系统里的项目：已有的改分类、时长、钟型并标「需要技师」，
            <b>价格一律不动</b>
            （价格待定）；系统里没有的按正式表的价格新建；缺时长、价格的列为待补。由全品类价目表管的项目只改钟型。
          </p>
        ))}
      {plan && (
        <div className="mt-3 flex flex-wrap items-center gap-3 text-[13px] text-ink-2">
          <span>
            已一致 <b className="num">{plan.counts.same}</b> · 要改 <b className="num">{plan.counts.update}</b> · 要新建 <b className="num">{plan.counts.create}</b>
            {(!byPrice || plan.counts.skip > 0) && (
              <>
                {' '}
                · {byPrice ? '待定价' : '不处理'} <b className="num">{plan.counts.skip}</b>
              </>
            )}
            {byPrice && (
              <>
                {' '}
                · 价目表里没有 <b className="num">{plan.counts.outside}</b>
              </>
            )}
          </span>
          <Segmented
            ariaLabel="显示哪些"
            value={show}
            onChange={setShow}
            options={[
              { value: 'todo', label: '只看要处理的' },
              { value: 'all', label: '全部' },
            ]}
          />
          {plan.lastApplied && (
            <span className="text-ink-4">
              上次套用：{plan.lastApplied.staffName}，{formatDateTime(plan.lastApplied.at)}（改 {plan.lastApplied.updated} 个、新建 {plan.lastApplied.created} 个
              {plan.lastApplied.stopped ? `、停用 ${plan.lastApplied.stopped} 个` : ''}）
            </span>
          )}
        </div>
      )}
      <PendingResend
        save={applying}
        title="上次套用没收到结果"
        hint="网络断了或超时，不知道套用上没有：点「按原内容重提」核对（同一个编号，套用过的拿回那一次的结果，不会重复建）；核对完以前不能另外再套用。"
        describe={(op) => (
          <>
            {APPLY_SUMMARY}（{formatDateTime(op.createdAt)} 提交）
          </>
        )}
        testId="official"
      />
      {error && <Notice tone="error" title={error} className="mt-3" />}
      {stopError && <Notice tone="error" title={stopError} className="mt-3" />}
      {missing.length > 0 && (
        <p className="mt-3 text-[13px] text-clay" data-testid="official-missing">
          先给{planNames(missing, 5)}选分类再套用：同板块的老项目用着好几个分类，提成、技师技能按分类认。
        </p>
      )}
      <DataTable
        className="mt-3"
        testId="official-rows"
        caption="核对技师项目"
        tableClassName="min-w-[860px]"
        rows={q.isError ? [] : rows}
        failed={q.isError}
        onRetry={() => void q.refetch()}
        retrying={q.isFetching}
        failedTitle="核对结果没取回来"
        empty={byPrice ? '和价目表都一致了' : '和正式表都一致了'}
        rowKey={(r) => r.key}
        rowTestId={(r) => `official-row-${r.name}`}
        columns={columns}
      />
      <Dialog
        open={stopping !== null}
        onClose={() => setStopping(null)}
        title={`停用「${stopping?.name ?? ''}」`}
        footer={<DialogActions busy={stopBusy} onCancel={() => setStopping(null)} onConfirm={() => stopping && void stop(stopping)} label="停用" danger testId="official-stop-confirm" />}
      >
        <p className="text-[13px] text-ink-2">客人手里还有能用在它上面的次卡或兑换券没用完。停用以后前台开不了这个项目，那几张卡、券就抵不了它；历史单据照旧。以后加回价目表，恢复成原来这个项目。</p>
      </Dialog>
    </Card>
  );
}

/** 分类的数字快捷键：分类名 → 1–9（一个数字一个分类）；都不设 = 按分类先后 1–9 */
function CategoryKeysCard() {
  const qc = useQueryClient();
  const toast = useToast();
  const catalog = useCatalog(true);
  const saved = catalog.data?.categoryKeys;
  const names = useMemo(() => itemCategoryTabs((catalog.data?.items ?? []).filter((i) => i.active && i.technicianRequired)).map(categoryTabName), [catalog.data]);
  const [draft, setDraft] = useState<CategoryHotkeys | null>(null);
  const cur = draft ?? saved ?? {};
  const { busy, error, run } = useSaving((e) => {
    // 没收到回话的（断网、超时、服务器出错）可能已经存上了：草稿留着，原样再点一次结果一样
    return isRejected(e) ? errorMessage(e) : `${errorMessage(e)}：没收到结果，可能已经存上了。再点一次「保存」（整份覆盖，重复保存结果一样）`;
  });
  const used = new Set(Object.values(cur));
  const setKey = (name: string, k: string) => {
    const next = Object.fromEntries(Object.entries(cur).filter(([n, v]) => n !== name && v !== k));
    setDraft(k ? { ...next, [name]: k } : next);
  };
  const save = () =>
    run(async () => {
      // 设置是整份覆盖（同一份原样再存结果一样），没收到回话的再点一次即可
      await api.put('/api/admin/catalog/category-keys', cur);
      setDraft(null);
      await invalidateDomain(qc, 'prices');
      toast({ tone: 'success', title: '分类快捷键已保存' });
    });
  const official = () => setDraft(Object.fromEntries(TANGQI_CATEGORIES.slice(0, CATEGORY_HOTKEYS.length).map((n, i) => [n, CATEGORY_HOTKEYS[i]!])));

  return (
    <Card className="mt-4 p-5" data-testid="category-keys">
      <SectionTitle
        aside={
          <span className="flex gap-2">
            <Button size="sm" variant="ghost" disabled={busy} onClick={official} data-testid="category-keys-official">
              按正式表的顺序
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setDraft({})}>
              都不设（按先后）
            </Button>
            <Button size="sm" variant="primary" loading={busy} disabled={draft === null} onClick={() => void save()} data-testid="category-keys-save">
              保存
            </Button>
          </span>
        }
      >
        分类的数字快捷键
      </SectionTitle>
      <p className="mt-1 text-[12.5px] text-ink-3">
        收银台「新增项目」：按数字（或 Alt + 数字）只看这一类，0 是全部；房态加钟、加项目问项目时敲「/数字」（数字键在那里是选第几个，加「/」隔开）。都不设时按分类先后给 1–9。
      </p>
      {error && <Notice tone="error" title={error} className="mt-3" />}
      {/* 保存在路上时选择框一起锁住（R37）：回来以后不拿旧回应盖掉新改的 */}
      <div className="mt-3 grid gap-2 sm:grid-cols-3">
        {names.map((n) => (
          <label key={n} className="flex items-center gap-2 text-[13px]">
            <span className="min-w-0 flex-1 truncate font-semibold">{n}</span>
            <Select
              value={cur[n] ?? ''}
              disabled={busy}
              onChange={(e) => setKey(n, e.target.value)}
              aria-label={`${n} 的快捷键`}
              fullWidth={false}
              className="h-9 w-24 shrink-0"
              data-testid={`category-key-${n}`}
            >
              <option value="">不设</option>
              {optionList(CATEGORY_HOTKEYS, (k) => [k, `${k}${used.has(k) && cur[n] !== k ? '（换过来）' : ''}`])}
            </Select>
          </label>
        ))}
      </div>
    </Card>
  );
}

export function OfficialTablePane() {
  return (
    <>
      <OfficialTableCard />
      <CategoryKeysCard />
    </>
  );
}
