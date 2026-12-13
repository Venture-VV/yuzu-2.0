// 按摩礼遇（店主 2026-12-12 至 12-13，AY15，docs/CASHIER_GIFTS.md）：会员按摩每满 ¥1600、非会员每满 ¥1800 减对应时长的裸票一张。
// 存在前台规则里（frontdesk_rules.massageGift），只改这一项（服务端在规则锁里合并）。改了以后下一笔结账起按新的算。
import { useEffect, useState } from 'react';
import type { FrontdeskRules } from '@shared/frontdesk';
import { MAX_MASSAGE_GIFT_BARE, MAX_MASSAGE_GIFT_EVERY } from '@shared/cashier-gifts';
import { centsToInput, parseYuan } from '@shared/money';
import { api, errorMessage } from '../../lib/api';
import { Button, Card, Field, MoneyInput, Notice, PendingBadge, SectionTitle, Segmented } from '../../components/ui';

const FIELDS = [
  { key: 'memberEvery', label: '会员每满', hint: '结账时这张手牌挂了会员', min: 100, max: MAX_MASSAGE_GIFT_EVERY },
  { key: 'guestEvery', label: '非会员每满', hint: '结账时这张手牌没挂会员', min: 100, max: MAX_MASSAGE_GIFT_EVERY },
  { key: 'bare12h', label: '12 小时裸票价', hint: '12 小时档每张最多减这么多（夜间票、6 小时票也按它）', min: 0, max: MAX_MASSAGE_GIFT_BARE },
  { key: 'bare24h', label: '24 小时裸票价', hint: '24 小时档每张最多减这么多', min: 0, max: MAX_MASSAGE_GIFT_BARE },
] as const;
type Key = (typeof FIELDS)[number]['key'];

export function MassageGiftCard({ rules, onSaved }: { rules: FrontdeskRules | undefined; onSaved: () => void }) {
  const [enabled, setEnabled] = useState<'on' | 'off'>('on');
  const [text, setText] = useState<Record<Key, string>>({ memberEvery: '', guestEvery: '', bare12h: '', bare24h: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const g = rules?.massageGift;
    if (!g) return;
    setEnabled(g.enabled ? 'on' : 'off');
    setText({ memberEvery: centsToInput(g.memberEvery), guestEvery: centsToInput(g.guestEvery), bare12h: centsToInput(g.bare12h), bare24h: centsToInput(g.bare24h) });
  }, [rules]);

  const values = Object.fromEntries(FIELDS.map((f) => [f.key, parseYuan(text[f.key])])) as Record<Key, number | null>;
  const bad = FIELDS.find((f) => {
    const v = values[f.key];
    return v === null || v < f.min || v > f.max;
  });
  const problem = bad ? `${bad.label}填 ¥${bad.min / 100}–¥${(bad.max / 100).toLocaleString('en-US')} 之间的金额` : null;

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.put('/api/frontdesk/rules', { massageGift: { enabled: enabled === 'on', ...values } });
      onSaved();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="p-5" data-testid="massage-gift-rules">
      <SectionTitle>
        <span className="flex items-center gap-1.5">
          按摩礼遇 <PendingBadge title="店主 2026-12-13 定的规则；这张卡上的金额可以改，默认 ¥1600 / ¥1800、¥499 / ¥599" />
        </span>
      </SectionTitle>
      <p className="mt-1 text-[12.5px] text-ink-3">
        结账时每张手牌的按摩（价目表「按摩及助浴」，按打完折的金额；次卡、券、团队套餐抵的不算）每满一档，减一张对应时长的裸票：先减自己的，多的减同一张结账单里同行的，抵不完的作废。含餐票只减裸票那部分，餐费照收；免票、团队套餐里的票、已经打过折的票不减。
      </p>
      <div className="mt-3">
        <Segmented
          ariaLabel="按摩礼遇"
          value={enabled}
          onChange={setEnabled}
          options={[
            { value: 'on', label: '送礼遇' },
            { value: 'off', label: '不送' },
          ]}
        />
      </div>
      <div className="mt-3 grid gap-4 sm:grid-cols-2">
        {FIELDS.map((f) => (
          <Field key={f.key} label={`${f.label}（元）`} hint={f.hint}>
            <MoneyInput
              value={text[f.key]}
              onChange={(e) => setText((t) => ({ ...t, [f.key]: e.target.value }))}
              invalid={values[f.key] === null}
              disabled={enabled === 'off'}
              aria-label={f.label}
              data-testid={`massage-gift-${f.key}`}
            />
          </Field>
        ))}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button variant="primary" disabled={!rules || !!problem} loading={busy} onClick={save} data-testid="massage-gift-save">
          保存按摩礼遇
        </Button>
        {problem && <span className="text-[13px] text-clay">{problem}</span>}
      </div>
      {error && <Notice tone="error" title={error} className="mt-3" />}
    </Card>
  );
}
