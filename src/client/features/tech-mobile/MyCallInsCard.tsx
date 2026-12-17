// 技师本人：钟房「叫来加班」（技师板块第 3 批，JF8）。今天叫我的，回「马上到 / 来不了」，服务端只认第一次。
// 结果待确认（AGENTS.md 开发约定，Codex 审查 94ef71b P1）：回复走 lib/localOps——发送前把操作编号与原请求存进本机并读回，
// 存不了就不发；没收到结果的留在本机（刷新、换页面也在），那一条只能按原回答原样重提，另一个回答不给点，直到核对出结果。

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CALL_IN_ANSWER_LABELS, CALL_IN_ANSWERS, type CallInAnswer, type CallInList } from '@shared/clockroom-alerts';
import { api, errorMessage } from '../../lib/api';
import { createLocalOps, type LocalOp } from '../../lib/localOps';
import { useLivePoll } from '../../lib/livePoll';
import { useSession } from '../../lib/session';
import { formatTime, uuid } from '../../lib/utils';
import { Badge, Button, Card, Notice, SectionTitle } from '../../components/ui';

const key = ['tech-mobile', 'call-ins'] as const;
const REPLY_URL = /^\/api\/tech-mobile\/call-ins\/(\d+)\/reply$/;

const isReplyBody = (b: unknown): b is { clientKey: string; answer: CallInAnswer } =>
  !!b &&
  typeof b === 'object' &&
  Object.keys(b).sort().join(',') === 'answer,clientKey' &&
  typeof (b as { clientKey: unknown }).clientKey === 'string' &&
  (CALL_IN_ANSWERS as readonly unknown[]).includes((b as { answer: unknown }).answer);

/** 只认「回复叫来加班」这一种请求（本机存储谁都能改，见 lib/localOps.ts） */
const replyOps = createLocalOps('yuzu.techCallIns.v1', {
  accept: (op) => op.method === 'POST' && REPLY_URL.test(op.url) && isReplyBody(op.body) && op.body.clientKey === op.key,
});
const callInIdOf = (op: LocalOp) => Number(REPLY_URL.exec(op.url)?.[1] ?? 0);

export function MyCallInsCard() {
  const qc = useQueryClient();
  const me = useSession().staff.id;
  const q = useQuery({ queryKey: key, queryFn: () => api.get<CallInList>('/api/tech-mobile/call-ins'), retry: false });
  useLivePoll(
    async () => {
      await q.refetch();
    },
    [],
    { intervalMs: 30_000 },
  );
  // 本人没收到结果的回复（同一台电脑换人登录的不列）
  const pending = replyOps.useOps().filter((op) => op.staffId === me);
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<{ id: number; text: string } | null>(null);
  // 没关联技师、没开手机端的不显示（接口会拒绝）
  if (!q.data || q.data.rows.length === 0) return null;

  const send = async (id: number, op: LocalOp | null, answer: CallInAnswer) => {
    setBusy(id);
    setError(null);
    try {
      if (op) await replyOps.send({ key: op.key, method: op.method, url: op.url, body: op.body, summary: op.summary, staffId: op.staffId });
      else {
        const clientKey = uuid();
        await replyOps.send({
          key: clientKey,
          method: 'POST',
          url: `/api/tech-mobile/call-ins/${id}/reply`,
          body: { clientKey, answer },
          summary: `回复叫来加班：${CALL_IN_ANSWER_LABELS[answer]}`,
          staffId: me,
        });
      }
    } catch (e) {
      setError({ id, text: errorMessage(e) });
    } finally {
      setBusy(null);
      await qc.invalidateQueries({ queryKey: key });
    }
  };

  return (
    <Card className="p-4" data-testid="my-call-ins">
      <SectionTitle>钟房叫我来加班</SectionTitle>
      <ul className="mt-2 divide-y divide-line/70">
        {q.data.rows.map((r) => {
          const op = pending.find((p) => callInIdOf(p) === r.id) ?? null;
          const opAnswer = op && isReplyBody(op.body) ? op.body.answer : null;
          return (
            <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
              <div className="min-w-[180px] flex-1">
                <p className="text-[14px] font-bold">
                  <span className="num">{formatTime(r.calledAt)}</span> {r.calledBy} 叫你来加班
                </p>
                {r.note && <p className="text-[12.5px] text-ink-3">{r.note}</p>}
                {opAnswer && <p className="text-[12.5px] text-ember">上次回「{CALL_IN_ANSWER_LABELS[opAnswer]}」没收到结果，请按原回答重提核对</p>}
                {error?.id === r.id && <Notice tone="error" title={error.text} className="mt-2" />}
              </div>
              {opAnswer ? (
                <Button variant="primary" disabled={busy === r.id} onClick={() => void send(r.id, op, opAnswer)} data-testid="call-in-resend">
                  按原回答重提
                </Button>
              ) : r.answer ? (
                <Badge tone={r.answer === 'coming' ? 'pine' : 'clay'}>
                  已回复：{CALL_IN_ANSWER_LABELS[r.answer]}
                  {r.answeredAt ? ` · ${formatTime(r.answeredAt)}` : ''}
                </Badge>
              ) : (
                <div className="flex gap-2">
                  {CALL_IN_ANSWERS.map((a) => (
                    <Button key={a} variant={a === 'coming' ? 'primary' : 'secondary'} disabled={busy === r.id} onClick={() => void send(r.id, null, a)} data-testid={`call-in-${a}`}>
                      {CALL_IN_ANSWER_LABELS[a]}
                    </Button>
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
