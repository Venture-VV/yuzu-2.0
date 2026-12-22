// 平板下单时的重复下单提醒（防并发 BK7，docs/PENDING_DECISIONS.md「防并发」）：别人、或另一处登录刚给这张手牌（这桌）点过同样的，
// 先问一句再下。平板可能在客人手里：只写点过什么、几分钟前，不写是哪位员工点的。
import { repeatsOf, REPEAT_ORDER_CODE, type RepeatLine } from '@shared/repeat-order';
import { answerRepeat, askRepeat, useRepeatAsk } from '../../lib/repeatAsk';
import { uuid } from '../../lib/utils';
import type { ApiError } from '../../lib/api';
import { useM } from './i18n';
import { ModalButton, SmallDialog } from './modals';

/** 弹窗放得下几样；多的写「等 N 样」 */
const SHOWN = 3;

export function EmenuRepeatAsk() {
  const ask = useRepeatAsk();
  const m = useM();
  if (!ask) return null;
  const items = ask.repeats.slice(0, SHOWN).map((r: RepeatLine) => m.repeatLine(r.name, r.quantity, r.minutesAgo));
  return (
    <SmallDialog
      title="刚点过同样的"
      subtitle="ALREADY ORDERED"
      testId="emenu-repeat"
      extra={36}
      actions={
        <>
          <ModalButton x={28} y={196} w={140} onClick={() => answerRepeat(false)} testId="emenu-repeat-no">
            {m.repeatNo}
          </ModalButton>
          <ModalButton x={192} y={196} w={140} primary onClick={() => answerRepeat(true)} testId="emenu-repeat-yes">
            {m.repeatYes}
          </ModalButton>
        </>
      }
    >
      {items.map((t, i) => (
        <div key={ask.repeats[i]!.lineId}>{t}</div>
      ))}
      <div>{m.repeatAsk(ask.repeats.length > SHOWN ? ask.repeats.length : 0)}</div>
    </SmallDialog>
  );
}

/**
 * 这一单被「刚点过同样的」挡回来：问一句。答再加一份的给出新的操作编号与看过的明细（上一次已经明确没有入账，不能沿用原编号）；
 * 答先不加的回 'stop'；不是这种拒绝的回 null
 */
export async function askRepeatAgain(error: ApiError | undefined, seen: readonly number[]): Promise<{ key: string; seen: number[] } | 'stop' | null> {
  const repeats = error?.code === REPEAT_ORDER_CODE ? repeatsOf(error.details) : [];
  if (!repeats.length) return null;
  return (await askRepeat(repeats)) ? { key: uuid(), seen: [...seen, ...repeats.map((r) => r.lineId)] } : 'stop';
}
