// 技师本人：钟房「叫来加班」（技师板块第 3 批，JF8）。今天叫我的，回「马上到 / 来不了」，只认第一次。
// 一条叫来加班一个操作编号（按条记住）：超时、断网后原样重提，服务端按编号返回第一次的结果，不会变成两次回复。

import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CALL_IN_ANSWER_LABELS, CALL_IN_ANSWERS, type CallInAnswer, type CallInList } from '@shared/clockroom-alerts';
import { api, errorMessage } from '../../lib/api';
import { useLivePoll } from '../../lib/livePoll';
import { formatTime, uuid } from '../../lib/utils';
import { Badge, Button, Card, Notice, SectionTitle } from '../../components/ui';

const key = ['tech-mobile', 'call-ins'] as const;

export function MyCallInsCard() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: key, queryFn: () => api.get<CallInList>('/api/tech-mobile/call-ins'), retry: false });
  useLivePoll(
    async () => {
      await q.refetch();
    },
    [],
    { intervalMs: 30_000 },
  );
  const keys = useRef(new Map<number, { answer: CallInAnswer; clientKey: string }>());
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<{ id: number; text: string } | null>(null);
  // 没关联技师、没开手机端的不显示（接口会拒绝）
  if (!q.data || q.data.rows.length === 0) return null;

  const reply = async (id: number, answer: CallInAnswer) => {
    // 同一条换了回答才换编号；同一回答重提用原编号
    const prev = keys.current.get(id);
    const clientKey = prev && prev.answer === answer ? prev.clientKey : uuid();
    keys.current.set(id, { answer, clientKey });
    setBusy(id);
    setError(null);
    try {
      await api.post(`/api/tech-mobile/call-ins/${id}/reply`, { clientKey, answer });
      await qc.invalidateQueries({ queryKey: key });
    } catch (e) {
      setError({ id, text: `${errorMessage(e)}（结果待确认：可以按同一个回答再点一次）` });
      await qc.invalidateQueries({ queryKey: key });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card className="p-4" data-testid="my-call-ins">
      <SectionTitle>钟房叫我来加班</SectionTitle>
      <ul className="mt-2 divide-y divide-line/70">
        {q.data.rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
            <div className="min-w-[180px] flex-1">
              <p className="text-[14px] font-bold">
                <span className="num">{formatTime(r.calledAt)}</span> {r.calledBy} 叫你来加班
              </p>
              {r.note && <p className="text-[12.5px] text-ink-3">{r.note}</p>}
              {error?.id === r.id && <Notice tone="error" title={error.text} className="mt-2" />}
            </div>
            {r.answer ? (
              <Badge tone={r.answer === 'coming' ? 'pine' : 'clay'}>
                已回复：{CALL_IN_ANSWER_LABELS[r.answer]}
                {r.answeredAt ? ` · ${formatTime(r.answeredAt)}` : ''}
              </Badge>
            ) : (
              <div className="flex gap-2">
                {CALL_IN_ANSWERS.map((a) => (
                  <Button key={a} variant={a === 'coming' ? 'primary' : 'secondary'} disabled={busy === r.id} onClick={() => void reply(r.id, a)} data-testid={`call-in-${a}`}>
                    {CALL_IN_ANSWER_LABELS[a]}
                  </Button>
                ))}
              </div>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}
