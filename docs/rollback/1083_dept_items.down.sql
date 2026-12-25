-- 回滚 1083_dept_items.sql（虚拟资产登记、部门退库，docs/DEPT_ITEMS.md）。先停服务、先备份；先回滚 1084；只在回到这一版以前的版本时执行。
-- 会丢掉：虚拟资产与它的变动记录、部门退库申请。已经生效的退库（领料退回单与库存流水）留着，结存不变；
-- 这些单没有原领料单，「领料退回必须有原单」的约束按 NOT VALID 加回：以前的行不核对，新登记的照旧要有原单（这几张单回滚后不能再冲销）。
BEGIN;
ALTER TABLE idempotency_keys DISABLE TRIGGER idempotency_keys_append_only;
DELETE FROM idempotency_keys WHERE op_type IN ('virtual_asset', 'dept_return');
ALTER TABLE idempotency_keys ENABLE TRIGGER idempotency_keys_append_only;
ALTER TABLE op_fences DISABLE TRIGGER op_fences_append_only;
DELETE FROM op_fences WHERE op_type IN ('virtual_asset', 'dept_return');
ALTER TABLE op_fences ENABLE TRIGGER op_fences_append_only;
DO $$
DECLARE
  t text;
  expression text;
BEGIN
  FOREACH t IN ARRAY ARRAY['idempotency_keys', 'op_fences'] LOOP
    SELECT pg_get_expr(conbin, conrelid) INTO expression
      FROM pg_constraint
     WHERE conrelid = t::regclass AND conname = t || '_op_type_check';
    IF expression IS NOT NULL THEN
      expression := replace(expression, ' OR (op_type = ANY (ARRAY[''virtual_asset''::text, ''dept_return''::text]))', '');
      EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', t, t || '_op_type_check');
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I CHECK (%s)', t, t || '_op_type_check', expression);
    END IF;
  END LOOP;
END $$;
ALTER TABLE inv_docs DROP CONSTRAINT inv_docs_issue_return_source_check;
ALTER TABLE inv_docs DROP COLUMN dept_return_id;
ALTER TABLE inv_docs ADD CONSTRAINT inv_docs_check3 CHECK (doc_type <> 'issue_return' OR source_doc_id IS NOT NULL) NOT VALID;
DROP TABLE dept_return_lines;
DROP TABLE dept_returns;
DROP TABLE virtual_asset_events;
DROP TABLE virtual_assets;
DELETE FROM schema_migrations WHERE version = '1083_dept_items.sql';
COMMIT;
