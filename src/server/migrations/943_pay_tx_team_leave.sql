-- 团员结账离场也能扫码收（店主 2026-12-13「团队非主手牌的其他人可以正常买单离场，而且只用付他自己该付的部分」、收款方式「和普通买单
-- 完全一样」，docs/PENDING_DECISIONS.md CX89、docs/CASHIER_REVAMP.md 第 15 节）：团员在收银台按「结账」走普通收款，自己付的那部分记成
-- 这张牌的「预付当前消费」，团队最后一起结账时照押金抵扣。扫码收的那一笔：
--   ① pay_transactions.consumed_kind 加 team_leave：记成被这次团员离场用掉（不再出现在「扫码到账未结」、不能再拿去结账），
--      consumed_id 是这次离场第一张牌的来访 id；用掉的记录 pay_tx_events.kind 同样加 team_leave；
--   ② tag_deposits_pay_tx_chk：原来带交易的预付一定是在结账单里替留下的手牌先付的（paid_in_checkout_id 不空）；
--      团员自己扫码付的「预付当前消费」不在结账单里收，也放行（只放行这一种预付，押金、团队主牌预付照旧不行）。
-- ①在当时的约束上追加（读出原表达式再 OR 上新类型，不照旧名单重建，写法见 990）；新约束都先 NOT VALID，944 再 VALIDATE。
-- 风险已知：三条 CHECK 都只放宽，不改数据、不重写表；已有的行都满足原约束，也就满足新约束。
-- 回滚：先 docs/rollback/944_pay_tx_team_leave_validate.down.sql，再 docs/rollback/943_pay_tx_team_leave.down.sql。

DO $$
DECLARE expression text;
BEGIN
  SELECT pg_get_expr(conbin, conrelid) INTO expression FROM pg_constraint
  WHERE conrelid = 'pay_transactions'::regclass AND conname = 'pay_transactions_consumed_kind_check';
  IF expression IS NULL THEN RAISE EXCEPTION '原约束 pay_transactions_consumed_kind_check 不存在'; END IF;
  ALTER TABLE pay_transactions DROP CONSTRAINT pay_transactions_consumed_kind_check;
  EXECUTE format('ALTER TABLE pay_transactions ADD CONSTRAINT pay_transactions_consumed_kind_check CHECK ((%s) OR consumed_kind = ''team_leave'') NOT VALID', expression);

  SELECT pg_get_expr(conbin, conrelid) INTO expression FROM pg_constraint
  WHERE conrelid = 'pay_tx_events'::regclass AND conname = 'pay_tx_events_kind_check';
  IF expression IS NULL THEN RAISE EXCEPTION '原约束 pay_tx_events_kind_check 不存在'; END IF;
  ALTER TABLE pay_tx_events DROP CONSTRAINT pay_tx_events_kind_check;
  EXECUTE format('ALTER TABLE pay_tx_events ADD CONSTRAINT pay_tx_events_kind_check CHECK ((%s) OR kind = ''team_leave'') NOT VALID', expression);

  SELECT pg_get_expr(conbin, conrelid) INTO expression FROM pg_constraint
  WHERE conrelid = 'tag_deposits'::regclass AND conname = 'tag_deposits_pay_tx_chk';
  IF expression IS NULL THEN RAISE EXCEPTION '原约束 tag_deposits_pay_tx_chk 不存在'; END IF;
  ALTER TABLE tag_deposits DROP CONSTRAINT tag_deposits_pay_tx_chk;
  EXECUTE format('ALTER TABLE tag_deposits ADD CONSTRAINT tag_deposits_pay_tx_chk CHECK ((%s) OR (pay_tx_id IS NOT NULL AND method IN (''wechat'', ''alipay'') AND paid_in_checkout_id IS NULL AND kind = ''current_bill_prepay'')) NOT VALID', expression);
END $$;

COMMENT ON COLUMN pay_transactions.consumed_kind IS '这笔扫码收款被什么用掉：checkout 结账（consumed_id 是结账单）、recharge 充值（充值单）、team_leave 团员结账离场（离场第一张牌的来访；钱记在 tag_deposits.pay_tx_id 指向它的预付上）';
COMMENT ON COLUMN tag_deposits.pay_tx_id IS '这笔预付用的是哪笔扫码的钱：收银台改版 CX12 结账时替留下的手牌先付（paid_in_checkout_id 是那张结账单），或 CX89 团员结账离场时自己扫码付的（paid_in_checkout_id 空）；多出的、单独退的原路退回付款人（CX13）。空 = 不是扫码的钱';
