-- yuzu:no-transaction
-- 付款控制回执。撤销见 docs/rollback/1057_gf_control_references_validate.down.sql。
ALTER TABLE gf_payment_control_ops VALIDATE CONSTRAINT gf_ops_kind_check;
ALTER TABLE gf_payment_control_ops VALIDATE CONSTRAINT gf_ops_contract_doc_fk;
ALTER TABLE gf_payment_control_ops VALIDATE CONSTRAINT gf_ops_request_fk;
ALTER TABLE gf_payment_control_ops VALIDATE CONSTRAINT gf_ops_task_fk;
