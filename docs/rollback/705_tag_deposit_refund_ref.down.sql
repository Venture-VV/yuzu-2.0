-- 回滚 705_tag_deposit_refund_ref.sql（非现金押金、预付原路退的退款参考号）：删掉 tag_deposits.refund_ref。
-- 先停服务、先备份；只在回到加这一列以前的版本时执行。会丢掉：已登记的退款参考号（审计日志里照留）。
BEGIN;
ALTER TABLE tag_deposits DROP COLUMN IF EXISTS refund_ref;
DELETE FROM schema_migrations WHERE version = '705_tag_deposit_refund_ref.sql';
COMMIT;
