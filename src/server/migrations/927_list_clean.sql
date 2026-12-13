-- 菜品理顺第 1 批「列表干净」（店主 2026-12-13，设计见 docs/DISH_UNIFY.md 第 3 节，docs/PENDING_DECISIONS.md LS6、LS12、LS13）：
--   「包括之前我所有菜品信息都删除了，这里就不应该还有这些菜品显示」——删掉的不进任何列表；停用的默认不列。
--   · price_catalog_entries 加 deleted_at、deleted_by：价目表的一项可以删掉（店主、店总在菜品管理的「要清理的菜」里删）。
--     删了的一定是停用的（CHECK）；列表、条数、导出、切换生效与回滚同步收银项目、对接都不再有它（代码里读条目的地方都按它过滤）。
--     条目不物理删：改价留痕（price_catalog_changes）的外键挂着它，删了留痕就跟着没了；项目编码照旧留在登记里不给别的用。
--   · 改价留痕的动作多一种 delete（删掉的那一项记一条，改前是删之前的整项）。
--   · 菜品操作编号多一种 cleanup（「要清理的菜」成批删除）。
--   两个类型约束都在当时的表达式上追加（几个分支的迁移谁先跑不一定，不照旧名单重建）。
-- 只加可空列、约束与一个部分索引，不改现有数据。外键、CHECK 先 NOT VALID，928 再 VALIDATE；外键建索引。
-- 风险已知：只加可空列与约束，现有的行 deleted_at 都是空，CHECK 成立；两个类型约束只是多放行一种值，现有的行照旧满足。
-- 回滚：先 docs/rollback/928_list_clean_validate.down.sql，再 docs/rollback/927_list_clean.down.sql。

ALTER TABLE price_catalog_entries ADD COLUMN deleted_at timestamptz;
ALTER TABLE price_catalog_entries ADD COLUMN deleted_by bigint;
ALTER TABLE price_catalog_entries ADD CONSTRAINT price_catalog_entries_deleted_by_fkey FOREIGN KEY (deleted_by) REFERENCES staff (id) NOT VALID;
ALTER TABLE price_catalog_entries ADD CONSTRAINT price_catalog_entries_deleted_check
  CHECK ((deleted_at IS NULL) = (deleted_by IS NULL) AND (deleted_at IS NULL OR NOT active)) NOT VALID;
CREATE INDEX price_catalog_entries_deleted_by_fk_idx ON price_catalog_entries (deleted_by) WHERE deleted_by IS NOT NULL;
COMMENT ON COLUMN price_catalog_entries.deleted_at IS '删掉的时刻（菜品理顺 LS6、LS12，店主 2026-12-13）：删了的一定停用；列表、条数、导出、同步收银项目都不再有它，改价留痕照旧';
COMMENT ON COLUMN price_catalog_entries.deleted_by IS '谁删的（与 deleted_at 同有同无）';

DO $$
DECLARE expression text;
BEGIN
  SELECT pg_get_expr(conbin, conrelid) INTO expression FROM pg_constraint
  WHERE conrelid = 'price_catalog_changes'::regclass AND conname = 'price_catalog_changes_action_check';
  IF expression IS NULL THEN RAISE EXCEPTION '价目表改价留痕的动作约束 price_catalog_changes_action_check 不存在'; END IF;
  ALTER TABLE price_catalog_changes DROP CONSTRAINT price_catalog_changes_action_check;
  EXECUTE format('ALTER TABLE price_catalog_changes ADD CONSTRAINT price_catalog_changes_action_check CHECK ((%s) OR action = ''delete'')', expression);

  SELECT pg_get_expr(conbin, conrelid) INTO expression FROM pg_constraint
  WHERE conrelid = 'dish_ops'::regclass AND conname = 'dish_ops_op_type_check';
  IF expression IS NULL THEN RAISE EXCEPTION '菜品操作编号的类型约束 dish_ops_op_type_check 不存在'; END IF;
  ALTER TABLE dish_ops DROP CONSTRAINT dish_ops_op_type_check;
  EXECUTE format('ALTER TABLE dish_ops ADD CONSTRAINT dish_ops_op_type_check CHECK ((%s) OR op_type = ''cleanup'')', expression);
END $$;
