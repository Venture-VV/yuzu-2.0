-- 回滚 1085_request_line_stops.sql（申请后终止，docs/DEPT_ITEMS.md 第 4 节）。先停服务、先备份；先回滚 1086；只在回到这一版以前的版本时执行。
-- 会丢掉：终止申请与处理记录、采购单行已终止的数量。回滚以后，没下单时终止的需求行会重新出现在「待转采购单」，
-- 已下单后终止的数量会重新算成「未到」；因为都终止了而关闭的采购单保持关闭。
BEGIN;
ALTER TABLE idempotency_keys DISABLE TRIGGER idempotency_keys_append_only;
DELETE FROM idempotency_keys WHERE op_type = 'request_stop';
ALTER TABLE idempotency_keys ENABLE TRIGGER idempotency_keys_append_only;
ALTER TABLE op_fences DISABLE TRIGGER op_fences_append_only;
DELETE FROM op_fences WHERE op_type = 'request_stop';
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
      expression := replace(expression, ' OR (op_type = ''request_stop''::text)', '');
      EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', t, t || '_op_type_check');
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I CHECK (%s)', t, t || '_op_type_check', expression);
    END IF;
  END LOOP;
END $$;
-- 采购单行的守卫恢复成 003 的写法
CREATE OR REPLACE FUNCTION yuzu_po_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  po_status text;
BEGIN
  SELECT status INTO po_status FROM purchase_orders WHERE id = COALESCE(NEW.po_id, OLD.po_id);
  IF po_status IN ('approved', 'closed', 'cancelled') THEN
    RAISE EXCEPTION '采购单当前状态不能修改明细' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END $$;
ALTER TABLE purchase_order_lines DROP COLUMN stopped_milli;
DROP TABLE request_line_stops;
DROP FUNCTION yuzu_request_line_stop_guard();
DELETE FROM schema_migrations WHERE version = '1085_request_line_stops.sql';
COMMIT;
