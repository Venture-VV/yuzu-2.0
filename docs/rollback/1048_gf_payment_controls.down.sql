-- 先停付款、特批及催办，核对在途、银行受理、部门锁和审批回执。已写入的环境需保留表和写保护，按前向修复处理。
BEGIN;
-- 1046 在本组之后回退。两类任务均须留存，不重置 gf_specials 共用序列。
LOCK TABLE suppliers, gf_erp_account_events, gf_erp_account_reviews, gf_payment_control_ops, gf_payment_authorities, gf_contract_tasks, gf_payment_contracts IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT FROM gf_erp_account_events) OR EXISTS (SELECT FROM gf_payment_contracts) OR EXISTS (SELECT FROM gf_contract_tasks)
      OR EXISTS (SELECT FROM gf_payment_authorities) OR EXISTS (SELECT FROM gf_payment_control_ops) OR EXISTS (SELECT FROM gf_erp_account_reviews) THEN
    RAISE EXCEPTION '存在付款控制历史，禁止删除，请保留表并前向修复';
  END IF;
END $$;
DROP TRIGGER gf_erp_bank_change ON suppliers;
DROP FUNCTION yuzu_gf_erp_account_change();
DROP TABLE gf_erp_account_reviews, gf_erp_account_events, gf_payment_control_ops, gf_contract_tasks, gf_payment_contracts;
DELETE FROM schema_migrations WHERE version = '1048_gf_payment_controls.sql';
COMMIT;
