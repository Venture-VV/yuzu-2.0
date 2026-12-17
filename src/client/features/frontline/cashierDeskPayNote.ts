/**
 * 收银台结账流程（店主 2026-12-17，SY1、SY2、SY6、`docs/CASHIER_REVAMP.md` 第 21 节）：收款时要收银员看一眼的那一句写在结账区按钮正上方，
 * 不弹到屏幕顶上；⌥0「更多方式」就地问一句、加一笔。从 CashierDeskPage 拆出来（那个文件不超过 1500 行）。
 */
import { useCallback, useEffect, useState, type SetStateAction } from 'react';
import { formatYuan } from '@shared/money';
import { autoFocusField } from '../../lib/keysMode';
import type { usePayRows } from '../frontdesk/payments';
import { morePayOptions, type Ask, type PayNote } from './cashierDeskModel';

/**
 * 收款时选着的方式（null = 默认：能用的第一种）、输入框里敲的、按钮上方那一句。换方式、改输入框都清掉那一句；
 * 同一下里先清再写的（会员卡不够时换了方式、再写还差多少）留着后写的那句
 */
export function usePayEntry(paying: boolean) {
  const [payM, setPayMRaw] = useState<number | null>(null);
  const [payText, setPayTextRaw] = useState('');
  const [payNote, setPayNote] = useState<PayNote | null>(null);
  const setPayM = useCallback((x: SetStateAction<number | null>) => {
    setPayMRaw(x);
    setPayNote(null);
  }, []);
  const setPayText = useCallback((x: SetStateAction<string>) => {
    setPayTextRaw(x);
    setPayNote(null);
  }, []);
  useEffect(() => {
    if (!paying) setPayNote(null);
  }, [paying]);
  return { payM, setPayM, payText, setPayText, payNote, setPayNote };
}

/**
 * ⌥0「更多方式」（SY2）：底部那一排没有的团购券、券抵扣、优惠 / 免单、公司承担、其他。选了加一笔、展开中栏收款明细，
 * 光标落到这一笔上去填券码、原因、授权（原来在中栏那排按钮上，编号和底部那一排对不上）。外出收预付、团员结账不用这几种
 */
export function usePayMore(o: {
  paying: boolean;
  away: boolean;
  leave: boolean;
  due: number | null;
  pay: ReturnType<typeof usePayRows>;
  askFor: (a: Omit<Ask, 'resolve'>) => Promise<string | null>;
  setShowRows: (x: boolean) => void;
  note: (n: PayNote) => void;
}) {
  const ok = o.paying && !o.away && !o.leave;
  const open = async () => {
    if (!ok) return;
    const { pay } = o;
    const opts = morePayOptions({ ready: o.due !== null, hasDiscount: pay.hasDiscount, hasStoreCoupon: pay.hasStoreCoupon, hasCountCard: pay.hasCountCard, storeCoupons: true });
    const m = await o.askFor({
      title: '更多方式',
      prompt: '选一种加一笔，金额默认还差的；到中间收款明细里填券码、原因或授权',
      options: opts.map((x) => ({ value: x.method, label: x.label, sub: x.off ?? x.sub })),
    });
    const picked = opts.find((x) => x.method === m);
    if (!picked) return;
    if (picked.off) return o.note({ tone: 'error', title: `「${picked.label}」现在加不了`, body: picked.off });
    pay.addRow(picked.method);
    o.setShowRows(true);
    o.note({ tone: 'info', title: `加了一笔「${picked.label}」`, body: '在中间收款明细里填好这一笔，回车结清；不要了在那里删掉' });
    requestAnimationFrame(() => autoFocusField(document.querySelector<HTMLInputElement>('[data-testid="pay-extra"] ul > li:last-child input')));
  };
  /** ⌥0：能用就打开；外出收预付、团员结账只说一句 */
  const onKey = () => {
    if (ok) void open();
    else o.note({ tone: 'info', title: '这一笔只能用底部这几种方式', body: o.away ? '外出收预付不用券、优惠' : '团员结账只收自己付的，不用券、优惠' });
  };
  return { ok, open, onKey };
}

/** 会员卡不够（SY6）：写扣了多少、还差多少、剩下的换成了哪种；能充值的旁边给「去充值」（同中栏会员条） */
export function walletShortNote(w: { amount: number; short: number }, nextLabel: string | undefined, recharge: (() => void) | null): PayNote {
  return {
    tone: 'info',
    title: `会员卡先扣 ${formatYuan(w.amount)}，还差 ${formatYuan(w.short)}`,
    body: `剩下的换一种方式收（已换成「${nextLabel ?? '别的方式'}」，⌥数字 或 ↑↓ 可以再换），或者先给会员充值`,
    ...(recharge ? { action: { label: '去充值', run: recharge } } : {}),
  };
}
