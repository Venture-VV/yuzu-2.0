-- 回滚 955_dish_merge_op.sql：菜品操作编号的 merge 类型收回。
-- 菜品操作编号只追加、不删：已经记过 merge 的库，类型约束保持放宽（只发一条提示）。
DO $$
DECLARE expression text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM dish_ops WHERE op_type = 'merge') THEN
    SELECT pg_get_expr(conbin, conrelid) INTO expression FROM pg_constraint
    WHERE conrelid = 'dish_ops'::regclass AND conname = 'dish_ops_op_type_check';
    ALTER TABLE dish_ops DROP CONSTRAINT dish_ops_op_type_check;
    EXECUTE format('ALTER TABLE dish_ops ADD CONSTRAINT dish_ops_op_type_check CHECK (%s)',
      replace(expression, ' OR (op_type = ''merge''::text)', ''));
  ELSE
    RAISE NOTICE '已有「合并同名菜」的操作编号，dish_ops_op_type_check 保持放行 merge';
  END IF;
END $$;
DELETE FROM schema_migrations WHERE version = '955_dish_merge_op.sql';
