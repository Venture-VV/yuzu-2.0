-- 电子菜单第 E1 批「菜品图文」（店主 2026-12-14 确认，设计见 docs/EMENU_MENUS.md 第 5 节，MU4、MU15、MU28）：
--   Design → 电子菜单 → 菜品图文里，图文表 + 照片一次批量上传（只对现有的 SKU，绝不新建），一次改多道菜的图文。
--   · 菜品操作编号多一种 media_bulk（批量上传图文），在当时的约束上追加（写法同 927、929、947、955，不照旧名单重建）。
-- 不建表、不加列、不改已有的行。dish_ops 每次菜品操作一行，行数很少：约束删了马上加回、当场核对（同 955）。
-- 依赖的 dish_ops 是 189 建的；排在 929、955 前后都一样（各自在当时的表达式上追加）。
-- 回滚见 docs/rollback/898_dish_media_bulk_op.down.sql。
DO $$
DECLARE expression text;
BEGIN
  SELECT pg_get_expr(conbin, conrelid) INTO expression FROM pg_constraint
  WHERE conrelid = 'dish_ops'::regclass AND conname = 'dish_ops_op_type_check';
  IF expression IS NULL THEN RAISE EXCEPTION '菜品操作编号的类型约束 dish_ops_op_type_check 不存在'; END IF;
  ALTER TABLE dish_ops DROP CONSTRAINT dish_ops_op_type_check;
  EXECUTE format('ALTER TABLE dish_ops ADD CONSTRAINT dish_ops_op_type_check CHECK ((%s) OR op_type = ''media_bulk'')', expression);
END $$;
