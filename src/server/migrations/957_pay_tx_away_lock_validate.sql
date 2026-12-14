-- yuzu:no-transaction
-- 956_pay_tx_away_lock.sql 的两条 CHECK 校验（已有的行都满足原约束，新约束只放宽）。
-- 风险已知：只放宽，VALIDATE 不会失败。
-- 回滚：docs/rollback/957_pay_tx_away_lock_validate.down.sql。

ALTER TABLE pay_transactions VALIDATE CONSTRAINT pay_transactions_consumed_kind_check;
ALTER TABLE pay_tx_events VALIDATE CONSTRAINT pay_tx_events_kind_check;
