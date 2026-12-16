-- 回滚 703_pay_by_leave_op.sql（代付离场）：删掉 visit_pay_by_leave 的操作编号与「确认作废」记录，约束去掉 visit_pay_by_leave。先回滚 704。
-- 先停服务、先备份；只在回到加代付离场以前的版本时执行。会丢掉：代付离场的操作编号与「确认作废」登记
-- （离场本身记在来访的 team_left_at 上、审计照留；旧版本把它当成团员离场的那一行，账照旧由付钱的那张一起结）。
BEGIN;
ALTER TABLE op_fences DISABLE TRIGGER op_fences_append_only;
DELETE FROM op_fences WHERE op_type = 'visit_pay_by_leave';
ALTER TABLE op_fences ENABLE TRIGGER op_fences_append_only;
ALTER TABLE idempotency_keys DISABLE TRIGGER idempotency_keys_append_only;
DELETE FROM idempotency_keys WHERE op_type = 'visit_pay_by_leave';
ALTER TABLE idempotency_keys ENABLE TRIGGER idempotency_keys_append_only;
DO $$
DECLARE
  t text;
  expression text;
BEGIN
  FOREACH t IN ARRAY ARRAY['idempotency_keys', 'op_fences'] LOOP
    SELECT pg_get_expr(conbin, conrelid) INTO expression FROM pg_constraint WHERE conrelid = t::regclass AND conname = t || '_op_type_check';
    IF expression IS NOT NULL THEN
      expression := replace(expression, ' OR (op_type = ''visit_pay_by_leave''::text)', '');
      EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', t, t || '_op_type_check');
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I CHECK (%s)', t, t || '_op_type_check', expression);
    END IF;
  END LOOP;
END $$;
DELETE FROM schema_migrations WHERE version = '703_pay_by_leave_op.sql';
COMMIT;
