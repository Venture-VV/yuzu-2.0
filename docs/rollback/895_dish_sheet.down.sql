-- 回滚 895_dish_sheet.sql：删掉菜品表上传的留底表、档口「属于哪一处」一列，收回菜品操作编号的 sheet、sheet_rollback 两种类型。
-- 已经上传过菜品表的（dish_sheet_uploads 有记录）中止：回滚后就不能再「退回上一份」，先导出留底再手动处理。
-- 档口设过「属于哪一处」的，回滚会丢掉这一项（回滚后照名字推断，回滚前可在餐饮设置里记下）。
DO $$
DECLARE expression text;
BEGIN
  IF EXISTS (SELECT 1 FROM dish_sheet_uploads) THEN
    RAISE EXCEPTION '已经上传过菜品表（dish_sheet_uploads 有记录），回滚前请先导出留底';
  END IF;
  -- 菜品操作编号只追加、不删：已经记过这两种的库，类型约束保持放宽（只发一条提示）
  IF NOT EXISTS (SELECT 1 FROM dish_ops WHERE op_type IN ('sheet', 'sheet_rollback')) THEN
    SELECT pg_get_expr(conbin, conrelid) INTO expression FROM pg_constraint
    WHERE conrelid = 'dish_ops'::regclass AND conname = 'dish_ops_op_type_check';
    ALTER TABLE dish_ops DROP CONSTRAINT dish_ops_op_type_check;
    EXECUTE format('ALTER TABLE dish_ops ADD CONSTRAINT dish_ops_op_type_check CHECK (%s)',
      replace(replace(expression, ' OR (op_type = ''sheet_rollback''::text)', ''), ' OR (op_type = ''sheet''::text)', ''));
  ELSE
    RAISE NOTICE '已有上传菜品表的操作编号，dish_ops_op_type_check 保持放行 sheet、sheet_rollback';
  END IF;
END $$;
DROP TABLE dish_sheet_uploads;
ALTER TABLE kitchen_stations DROP CONSTRAINT kitchen_stations_outlet_check;
ALTER TABLE kitchen_stations DROP COLUMN outlet;
DELETE FROM schema_migrations WHERE version = '895_dish_sheet.sql';
