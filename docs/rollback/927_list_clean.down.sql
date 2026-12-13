-- 回滚 927_list_clean.sql：去掉价目表条目的删除标记；改价留痕的 delete、菜品操作编号的 cleanup 两种类型收回。
-- 删掉的价目表条目回滚以后变成「停用」（照样在价目表里列着，能再启用）。
-- 改价留痕与菜品操作编号只追加、不删：已经记过 delete 或 cleanup 的库，这两个类型约束保持放宽（只发一条提示），其余照常回滚。
DO $$
DECLARE expression text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM price_catalog_changes WHERE action = 'delete') THEN
    SELECT pg_get_expr(conbin, conrelid) INTO expression FROM pg_constraint
    WHERE conrelid = 'price_catalog_changes'::regclass AND conname = 'price_catalog_changes_action_check';
    ALTER TABLE price_catalog_changes DROP CONSTRAINT price_catalog_changes_action_check;
    EXECUTE format('ALTER TABLE price_catalog_changes ADD CONSTRAINT price_catalog_changes_action_check CHECK (%s)',
      replace(expression, ' OR (action = ''delete''::text)', ''));
  ELSE
    RAISE NOTICE '已有删除价目表条目的留痕，price_catalog_changes_action_check 保持放行 delete';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM dish_ops WHERE op_type = 'cleanup') THEN
    SELECT pg_get_expr(conbin, conrelid) INTO expression FROM pg_constraint
    WHERE conrelid = 'dish_ops'::regclass AND conname = 'dish_ops_op_type_check';
    ALTER TABLE dish_ops DROP CONSTRAINT dish_ops_op_type_check;
    EXECUTE format('ALTER TABLE dish_ops ADD CONSTRAINT dish_ops_op_type_check CHECK (%s)',
      replace(expression, ' OR (op_type = ''cleanup''::text)', ''));
  ELSE
    RAISE NOTICE '已有「要清理的菜」的操作编号，dish_ops_op_type_check 保持放行 cleanup';
  END IF;
END $$;
ALTER TABLE price_catalog_entries DROP CONSTRAINT price_catalog_entries_deleted_check;
ALTER TABLE price_catalog_entries DROP CONSTRAINT price_catalog_entries_deleted_by_fkey;
DROP INDEX price_catalog_entries_deleted_by_fk_idx;
ALTER TABLE price_catalog_entries DROP COLUMN deleted_by, DROP COLUMN deleted_at;
DELETE FROM schema_migrations WHERE version = '927_list_clean.sql';
