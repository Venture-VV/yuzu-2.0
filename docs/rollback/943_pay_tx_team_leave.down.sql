-- 回滚 943_pay_tx_team_leave.sql：扫码收款、用掉的记录去掉 team_leave，团员自己扫码付的预付不再放行，两列注释改回原来的。
-- 已经有被团员结账离场用掉的扫码收款（或这样记的预付）时中止：那几笔的钱记在团员的预付上，回滚前请先让这几个团一起结完账、导出留底，再手动处理。
DO $$
DECLARE expression text;
BEGIN
  IF EXISTS (SELECT 1 FROM pay_transactions WHERE consumed_kind = 'team_leave') OR EXISTS (SELECT 1 FROM pay_tx_events WHERE kind = 'team_leave')
     OR EXISTS (SELECT 1 FROM tag_deposits WHERE pay_tx_id IS NOT NULL AND paid_in_checkout_id IS NULL) THEN
    RAISE EXCEPTION '已经有被团员结账离场用掉的扫码收款，回滚前请先导出留底并手动处理';
  END IF;

  SELECT pg_get_expr(conbin, conrelid) INTO expression FROM pg_constraint
  WHERE conrelid = 'pay_transactions'::regclass AND conname = 'pay_transactions_consumed_kind_check';
  IF expression IS NULL OR position(' OR (consumed_kind = ''team_leave''::text)' IN expression) = 0 THEN
    RAISE EXCEPTION '约束里找不到 943 追加的 team_leave，请手动核对 pay_transactions_consumed_kind_check';
  END IF;
  ALTER TABLE pay_transactions DROP CONSTRAINT pay_transactions_consumed_kind_check;
  EXECUTE format('ALTER TABLE pay_transactions ADD CONSTRAINT pay_transactions_consumed_kind_check CHECK (%s)', replace(expression, ' OR (consumed_kind = ''team_leave''::text)', ''));

  SELECT pg_get_expr(conbin, conrelid) INTO expression FROM pg_constraint
  WHERE conrelid = 'pay_tx_events'::regclass AND conname = 'pay_tx_events_kind_check';
  IF expression IS NULL OR position(' OR (kind = ''team_leave''::text)' IN expression) = 0 THEN
    RAISE EXCEPTION '约束里找不到 943 追加的 team_leave，请手动核对 pay_tx_events_kind_check';
  END IF;
  ALTER TABLE pay_tx_events DROP CONSTRAINT pay_tx_events_kind_check;
  EXECUTE format('ALTER TABLE pay_tx_events ADD CONSTRAINT pay_tx_events_kind_check CHECK (%s)', replace(expression, ' OR (kind = ''team_leave''::text)', ''));

  ALTER TABLE tag_deposits DROP CONSTRAINT tag_deposits_pay_tx_chk;
  ALTER TABLE tag_deposits ADD CONSTRAINT tag_deposits_pay_tx_chk CHECK (pay_tx_id IS NULL OR (method IN ('wechat', 'alipay') AND paid_in_checkout_id IS NOT NULL));
END $$;
COMMENT ON COLUMN pay_transactions.consumed_kind IS NULL;
COMMENT ON COLUMN tag_deposits.pay_tx_id IS '收银台改版 CX12：这笔预付用的是哪笔扫码的钱（结账时替留下的手牌先付）；多出的、单独退的原路退回付款人（CX13）。空 = 不是扫码的钱';
DELETE FROM schema_migrations WHERE version = '943_pay_tx_team_leave.sql';
