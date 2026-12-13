-- yuzu:no-transaction
-- 943_pay_tx_team_leave.sql 的三条 CHECK 校验（已有的行都满足原约束，新约束只放宽）。
-- 风险已知：只放宽，VALIDATE 不会失败。
-- 回滚：docs/rollback/944_pay_tx_team_leave_validate.down.sql。

ALTER TABLE pay_transactions VALIDATE CONSTRAINT pay_transactions_consumed_kind_check;
ALTER TABLE pay_tx_events VALIDATE CONSTRAINT pay_tx_events_kind_check;
ALTER TABLE tag_deposits VALIDATE CONSTRAINT tag_deposits_pay_tx_chk;
