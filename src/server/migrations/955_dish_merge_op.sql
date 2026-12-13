-- 菜品理顺第 4d 批：「同名菜」清单确认合并（店主 2026-12-13 LS4，设计见 docs/DISH_UNIFY.md 第 6 节）。
--   同一处、同名、价格每一档都一样的几道菜，店主或店总在菜品管理的「同名菜」清单里看过点确认，合成编号最小的那道，别的按删除处理。
--   · 菜品操作编号多一种 merge（合并同名菜），在当时的约束上追加（写法同 927、929、947，不照旧名单重建）。
-- 不建表、不加列、不改已有的行。dish_ops 每次菜品操作一行，行数很少：约束删了马上加回、当场核对（同 947）。
-- 回滚见 docs/rollback/955_dish_merge_op.down.sql。
DO $$
DECLARE expression text;
BEGIN
  SELECT pg_get_expr(conbin, conrelid) INTO expression FROM pg_constraint
  WHERE conrelid = 'dish_ops'::regclass AND conname = 'dish_ops_op_type_check';
  IF expression IS NULL THEN RAISE EXCEPTION '菜品操作编号的类型约束 dish_ops_op_type_check 不存在'; END IF;
  ALTER TABLE dish_ops DROP CONSTRAINT dish_ops_op_type_check;
  EXECUTE format('ALTER TABLE dish_ops ADD CONSTRAINT dish_ops_op_type_check CHECK ((%s) OR op_type = ''merge'')', expression);
END $$;
