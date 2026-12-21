-- 停新旧入口后在事务中回退。只撤销派生字段，原始操作、签批和财务数据全部保留。
BEGIN;
ALTER TABLE gf_payment_control_ops DROP CONSTRAINT gf_ops_kind_check;
ALTER TABLE gf_payment_control_ops DROP COLUMN contract_doc_id;
ALTER TABLE gf_payment_control_ops DROP COLUMN request_id;
ALTER TABLE gf_payment_control_ops DROP COLUMN task_id;
COMMENT ON COLUMN gf_payment_control_ops.reference_no IS NULL;
ALTER TABLE gf_payment_control_ops RENAME COLUMN reference_no TO target_id;
ALTER TABLE gf_contract_tasks RENAME COLUMN id TO special_id;
DELETE FROM schema_migrations WHERE version='1056_gf_control_references.sql';
COMMIT;
