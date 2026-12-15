import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import { CS_STATUS_LABELS, CS_STATUSES, type CsDepartment, type CsReviewPage, type CsStatus } from '@shared/cs-reviews';
import { api, errorMessage } from '../../lib/api';
import { useSession } from '../../lib/session';
import { PrintedAt, PrintFrame, stamp } from './PrintFrame';

// 差评公示单（代码包第二版 2026-12-14「打印公示单」，docs/CS_REVIEWS.md）：A4，打公示栏现在的筛选（日期、部门、状态、关键词），
// 或勾选的那几条（ids）。与公示栏同一个接口，一次最多 200 条，多的写明只列了前 200 条。
const KEYS = ['from', 'to', 'dept', 'status', 'q', 'ids'] as const;
const LIMIT = 200;

export function CsReviewsPrintPage() {
  const [params] = useSearchParams();
  const session = useSession();
  const query = new URLSearchParams();
  for (const k of KEYS) {
    const v = params.get(k);
    if (v) query.set(k, v);
  }
  query.set('limit', String(LIMIT));
  const q = useQuery({
    queryKey: ['print', 'cs-reviews', query.toString()],
    queryFn: () => api.get<CsReviewPage>(`/api/cs-reviews?${query.toString()}`),
    refetchOnWindowFocus: false,
  });
  const depts = useQuery({ queryKey: ['print', 'cs-departments'], queryFn: () => api.get<CsDepartment[]>('/api/cs-reviews/departments'), refetchOnWindowFocus: false });
  const status = params.get('status') ?? 'all';
  const statusText = status === 'open' ? '没闭环的' : (CS_STATUSES as readonly string[]).includes(status) ? CS_STATUS_LABELS[status as CsStatus] : '全部状态';
  const dept = params.get('dept');
  const deptText = dept ? (depts.data?.find((d) => d.key === dept)?.name ?? dept) : '全部部门';
  const ids = params.get('ids');
  const scope = ids
    ? `勾选的 ${ids.split(',').length} 条`
    : `差评日期 ${params.get('from') ?? '不限'} 至 ${params.get('to') ?? '不限'} · ${deptText} · ${statusText}${params.get('q') ? ` · 含「${params.get('q')}」` : ''}`;
  const rows = q.data?.items ?? [];
  return (
    <PrintFrame title="差评公示单" ready={!!q.data} error={q.error ? errorMessage(q.error) : null} paper="a4">
      {q.data && (
        <div data-testid="print-cs-reviews" className="text-[12px]">
          <h1 className="text-center text-[16px] font-bold">客服部 · 差评公示单</h1>
          <p className="mt-1 text-center">
            {scope} · 共 {rows.length} 条{q.data.nextCursor ? `（只列了前 ${LIMIT} 条，请缩小范围分几次打）` : ''}
          </p>
          <ol className="mt-3 border-t border-black">
            {rows.map((r, i) => (
              <li key={r.id} className="break-inside-avoid border-b border-black py-1.5">
                <p className="font-bold">
                  {i + 1}. {r.occurredOn} · {r.deptName} · 【{CS_STATUS_LABELS[r.status]}】{r.overdue ? '（超过 48 小时没闭环）' : ''}
                  {r.replyOverdue ? '（过了反馈时限没回复）' : ''}
                </p>
                <p className="break-words whitespace-pre-wrap">{r.content}</p>
                {r.summary && <p className="break-words">总结：{r.summary}</p>}
                <p className="break-words">
                  评查结论：{r.note || '—'} · 责任人：{r.ownerName || '—'}
                  {r.headCcs.length
                    ? ` · 负责人抄送：${r.headCcs.map((c) => (c.hasHead ? `${c.deptName} ${c.name}${c.readAt ? '（已读）' : '（未读）'}` : `${c.deptName} 没有负责人`)).join('；')}`
                    : r.headCc
                      ? ` · 负责人抄送：${r.headCc.hasHead ? `${r.headCc.name}${r.headCc.readAt ? '（已读）' : '（未读）'}` : '没有负责人'}`
                      : ''}
                </p>
                <p>
                  登记 {r.createdByName} {stamp(r.createdAt, session.timezone)} · 编号 #{r.id}
                  {r.images.length + r.reviewImages.length ? ` · 附图 ${r.images.length + r.reviewImages.length} 张（在系统里看）` : ''}
                </p>
              </li>
            ))}
          </ol>
          {rows.length === 0 && <p className="mt-3 text-center">这个范围里没有差评</p>}
          <PrintedAt />
        </div>
      )}
    </PrintFrame>
  );
}
