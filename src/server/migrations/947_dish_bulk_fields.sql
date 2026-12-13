-- 菜品理顺第 3c 批：菜品管理里勾选多道菜，一次改档口、售卖餐段、能点的分区（店主 2026-12-13，设计见 docs/DISH_UNIFY.md 第 5 节，LS1）。
--   「菜品管理只在餐饮里的菜品管理模块这一个地方就可以了」——别处改档口、改餐段的入口第 3b 批已收走，成批改的活搬进菜品管理。
--   · 菜品操作编号多一种 bulk_fields（批量改档口、餐段、分区），在当时的约束上追加（写法同 927、929，不照旧名单重建）。
-- 不建表、不加列、不改已有的行。dish_ops 每次菜品操作一行，行数很少：约束删了马上加回、当场核对（同 927、929 的 dish_ops 那一段）。
-- 回滚见 docs/rollback/947_dish_bulk_fields.down.sql。
DO $$
DECLARE expression text;
BEGIN
  SELECT pg_get_expr(conbin, conrelid) INTO expression FROM pg_constraint
  WHERE conrelid = 'dish_ops'::regclass AND conname = 'dish_ops_op_type_check';
  IF expression IS NULL THEN RAISE EXCEPTION '菜品操作编号的类型约束 dish_ops_op_type_check 不存在'; END IF;
  ALTER TABLE dish_ops DROP CONSTRAINT dish_ops_op_type_check;
  EXECUTE format('ALTER TABLE dish_ops ADD CONSTRAINT dish_ops_op_type_check CHECK ((%s) OR op_type = ''bulk_fields'')', expression);
END $$;
