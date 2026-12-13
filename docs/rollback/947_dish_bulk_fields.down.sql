-- 回滚 947_dish_bulk_fields.sql：菜品操作编号的 bulk_fields 类型收回。
-- 菜品操作编号只追加、不删：已经记过 bulk_fields 的库，类型约束保持放宽（只发一条提示）。
DO $$
DECLARE expression text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM dish_ops WHERE op_type = 'bulk_fields') THEN
    SELECT pg_get_expr(conbin, conrelid) INTO expression FROM pg_constraint
    WHERE conrelid = 'dish_ops'::regclass AND conname = 'dish_ops_op_type_check';
    ALTER TABLE dish_ops DROP CONSTRAINT dish_ops_op_type_check;
    EXECUTE format('ALTER TABLE dish_ops ADD CONSTRAINT dish_ops_op_type_check CHECK (%s)',
      replace(expression, ' OR (op_type = ''bulk_fields''::text)', ''));
  ELSE
    RAISE NOTICE '已有「批量改档口、餐段、分区」的操作编号，dish_ops_op_type_check 保持放行 bulk_fields';
  END IF;
END $$;
DELETE FROM schema_migrations WHERE version = '947_dish_bulk_fields.sql';
