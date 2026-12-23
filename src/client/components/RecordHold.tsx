/**
 * 「打开一条记录做一件事」的先占住（防并发 BK29，店主 2026-12-23）：预约、排队等房、客诉、会员充值这些弹窗共用。
 *   · 打开就替自己占着，列表上别处写「小王 正在处理」；
 *   · 别处先打开了：当场问「先不处理 / 我来接手」；被接手了、又还没提交：这个弹窗收起来，写明是谁。
 * 占不上、取不到、后台关了都照常往下走，提交时照旧由服务端核对。
 */
import { Hand } from 'lucide-react';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { holdShort, holdText, type DeskHold, type HoldAct, type HoldKind } from '@shared/desk-hold';
import { presenceWho } from '@shared/desk-presence';
import { useDeskHolds, useHoldsByKey } from '../lib/deskHold';
import { serverNowMs } from '../lib/serverClock';
import { Dialog } from './Overlay';
import { useToast } from './Toast';
import { Button } from './ui';

/** 「换一个 / 接着做」的窗口：默认换；关掉也算换 */
export function AskDialog(p: { open: boolean; title: string; swap: string; take: string; onSwap: () => void; onTake: () => void; testId: string; children: ReactNode }) {
  return (
    <Dialog
      open={p.open}
      onClose={p.onSwap}
      title={p.title}
      footer={
        <>
          <Button onClick={p.onTake} data-testid={`${p.testId}-take`}>
            {p.take}
          </Button>
          <Button variant="primary" onClick={p.onSwap} data-testid={`${p.testId}-swap`}>
            {p.swap}
          </Button>
        </>
      }
    >
      {p.children && (
        <p className="text-[14px]" data-testid={p.testId}>
          {p.children}
        </p>
      )}
    </Dialog>
  );
}

/** 格子、列表一行上写的「小王 正在开台」 */
export function HeldMark({ text, testId }: { text: string | undefined; testId: string }) {
  if (!text) return null;
  return (
    <span className="mt-0.5 flex w-full items-start gap-1 text-[12px] font-medium text-yuzu-deep" data-testid={testId}>
      <Hand className="mt-0.5 size-3 shrink-0" aria-hidden />
      <span className="min-w-0">{text}</span>
    </span>
  );
}

/** 列表上每一行别处谁在处理；没有变化时是同一个对象 */
export function useHeldTexts(kind: HoldKind, refetch: () => Promise<unknown>, on = true): ReadonlyMap<string, string> {
  const by = useHoldsByKey(kind, refetch, on);
  return useMemo(() => new Map([...by].map(([k, hs]) => [k, holdShort(hs)] as const)), [by]);
}

export function useRecordHold(c: {
  kind: HoldKind;
  act: HoldAct;
  /** 哪一条；null 是没打开、已经做完 */
  id: number | null;
  /** 「预约 YY0012」「会员 王女士」 */
  name: string;
  /** 让给他的那个按钮（默认「先不处理」）、为什么要等（接在「谁、什么时候开始」后面） */
  swap?: string;
  why: string;
  /** 正在提交、结果待确认：照旧占着，但不收起来，也不再问 */
  locked: boolean;
  onDrop: () => void;
}): ReactNode {
  const toast = useToast();
  const latest = useRef(c);
  latest.current = c;
  const [asking, setAsking] = useState<{ id: string; by: DeskHold } | null>(null);
  const take = useDeskHolds(c.id === null ? [] : [{ kind: c.kind, act: c.act, keys: [String(c.id)], party: null, seats: null }], ([x]) => {
    const cur = latest.current;
    if (cur.locked || String(cur.id) !== x!.key) return;
    if (!x!.taken) return setAsking({ id: x!.key, by: x!.by });
    setAsking(null);
    cur.onDrop();
    toast({ tone: 'error', title: `${cur.name} 被 ${presenceWho(x!.by)} 接手了`, body: '这边没有提交，什么都没改' });
  });
  const swap = () => {
    setAsking(null);
    c.onDrop();
  };
  const now = asking && String(c.id) === asking.id ? asking : null;
  return (
    <AskDialog
      open={now !== null}
      title={now ? `${c.name} 别处正在处理` : ''}
      swap={c.swap ?? '先不处理'}
      take="我来接手"
      onSwap={swap}
      onTake={() => {
        if (now) take(now.id);
        setAsking(null);
      }}
      testId="record-held"
    >
      {now && `${holdText(now.by, serverNowMs())}。${c.why}他走开了、或者跟他说好了，再接手；接手以后他那边马上收到提示。`}
    </AskDialog>
  );
}
