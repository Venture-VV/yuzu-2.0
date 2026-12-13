-- 外出收预付也能扫码收（店主 2026-12-13「收钱方式跟收银一样就行」，docs/PENDING_DECISIONS.md AW3、docs/CASHIER_REVAMP.md 第 16 节）：
-- 锁牌外出在收银台的收款区收预付（和结账一样：扫码、现金找零、POS 机、微信、支付宝），收齐才锁牌，钱记成各张自己的「预付当前消费」，
-- 结账时照押金抵扣。扫码收的那一笔：
--   pay_transactions.consumed_kind 加 away_lock：记成被这次锁牌外出用掉（不再出现在「扫码到账未结」、不能再拿去结账），
--   consumed_id 是这次外出第一张牌（来访 id 最小的那张）的来访；用掉的记录 pay_tx_events.kind 同样加 away_lock。
-- 扫码的「预付当前消费」不在结账单里收，tag_deposits_pay_tx_chk 在 943 已经放开这一种，这里不再改。
-- 在当时的约束上追加（读出原表达式再 OR 上新类型，不照旧名单重建，写法同 943）；新约束都先 NOT VALID，957 再 VALIDATE。
-- 风险已知：两条 CHECK 都只放宽，不改数据、不重写表；已有的行都满足原约束，也就满足新约束。
-- 回滚：先 docs/rollback/957_pay_tx_away_lock_validate.down.sql，再 docs/rollback/956_pay_tx_away_lock.down.sql。

DO $$
DECLARE expression text;
BEGIN
  SELECT pg_get_expr(conbin, conrelid) INTO expression FROM pg_constraint
  WHERE conrelid = 'pay_transactions'::regclass AND conname = 'pay_transactions_consumed_kind_check';
  IF expression IS NULL THEN RAISE EXCEPTION '原约束 pay_transactions_consumed_kind_check 不存在'; END IF;
  ALTER TABLE pay_transactions DROP CONSTRAINT pay_transactions_consumed_kind_check;
  EXECUTE format('ALTER TABLE pay_transactions ADD CONSTRAINT pay_transactions_consumed_kind_check CHECK ((%s) OR consumed_kind = ''away_lock'') NOT VALID', expression);

  SELECT pg_get_expr(conbin, conrelid) INTO expression FROM pg_constraint
  WHERE conrelid = 'pay_tx_events'::regclass AND conname = 'pay_tx_events_kind_check';
  IF expression IS NULL THEN RAISE EXCEPTION '原约束 pay_tx_events_kind_check 不存在'; END IF;
  ALTER TABLE pay_tx_events DROP CONSTRAINT pay_tx_events_kind_check;
  EXECUTE format('ALTER TABLE pay_tx_events ADD CONSTRAINT pay_tx_events_kind_check CHECK ((%s) OR kind = ''away_lock'') NOT VALID', expression);
END $$;

COMMENT ON COLUMN pay_transactions.consumed_kind IS '这笔扫码收款被什么用掉：checkout 结账（consumed_id 是结账单）、recharge 充值（充值单）、team_leave 团员结账离场（离场第一张牌的来访）、away_lock 锁牌外出收预付（这次外出第一张牌的来访）；后两种的钱记在 tag_deposits.pay_tx_id 指向它的预付上';
COMMENT ON COLUMN tag_deposits.pay_tx_id IS '这笔预付用的是哪笔扫码的钱：收银台改版 CX12 结账时替留下的手牌先付（paid_in_checkout_id 是那张结账单），或 CX89 团员结账离场、AW3 锁牌外出时自己扫码付的（paid_in_checkout_id 空）；多出的、单独退的原路退回付款人（CX13）。空 = 不是扫码的钱';
