import { useEffect } from 'react';
import { repeatAgo } from '@shared/repeat-order';
import { onAuthError } from '../lib/api';
import { answerRepeat, useRepeatAsk } from '../lib/repeatAsk';
import { Dialog } from './Overlay';
import { Button } from './ui';

const no = () => answerRepeat(false);

/**
 * 「刚有人点过同样的，还要再加一份吗」（防并发 BK7）。光标先放在「先不加」上：连按回车不会顺手多加一份；
 * 选了先不加，页面上填好的内容都还在。登录失效时按先不加收掉，不替下一位登录的人提交。
 */
export function RepeatOrderAsk({ path }: { path: string }) {
  const ask = useRepeatAsk();
  useEffect(() => onAuthError(no), []);
  // 平板点餐用自己的弹窗（跟着平板的版式、中英文，features/emenu/repeat.tsx）
  if (path.startsWith('/emenu')) return null;
  return (
    <Dialog
      open={ask !== null}
      onClose={no}
      title="刚有人点过同样的"
      description="这一次还没有加上。看一眼是不是重复了，客人确实要两份再加。"
      footer={
        <>
          <Button variant="secondary" onClick={no} data-autofocus data-testid="repeat-order-no">
            先不加
          </Button>
          <Button variant="primary" onClick={() => answerRepeat(true)} data-testid="repeat-order-yes">
            再加一份
          </Button>
        </>
      }
    >
      <ul className="divide-y divide-line" data-testid="repeat-order-ask">
        {ask?.repeats.map((r) => (
          <li key={r.lineId} className="flex items-baseline gap-3 py-2 first:pt-0 last:pb-0">
            <span className="min-w-0 flex-1 text-[16px] font-semibold text-ink">
              {r.name} <span className="num">×{r.quantity}</span>
            </span>
            <span className="shrink-0 text-[13px] text-ink-2">
              {r.by}
              {r.sameStaff && '（另一处登录）'} · {repeatAgo(r.minutesAgo)}
            </span>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
