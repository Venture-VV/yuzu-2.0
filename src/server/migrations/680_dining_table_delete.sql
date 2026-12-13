-- 桌台「删除」（店主 2026-12-13：空间台账导入《桌台列表》「能不能直接按我导入的桌台为准，其他覆盖（旧桌台删除）」，
-- docs/SPACES.md 第 14 节、docs/PENDING_DECISIONS.md TZ14）：导入选「以新表为准」时，表里没有的桌台删掉。
--   桌台挂着开台、转台、桌台事件、返台记录（外键），历史单据要照旧显示原桌号，不能物理删除；这里的「删除」= 从后台拿掉：
--   记下删除时刻与经办人，「餐饮 → 桌台」、分区的桌数都不再算；历史单据、报表照旧。删了的一定是停用的（CHECK），看板本来就不列停用的空桌。
--   以后导入或新建同一个桌号时按原来那一张恢复（桌号的唯一索引照旧管删了的，不另建）——任何一条路径把删了的桌改回在用，
--   触发器顺手清掉删除标记（dining_tables_undelete），照 987 空间的做法。
-- 只加列（可空、不重写表）、加触发器；不改现有数据，不加操作编号类型（导入整份在「分区」咨询锁里写，同一份再导一次不重复删）。
-- 外键、CHECK 先 NOT VALID，681 再 VALIDATE；外键建索引。
-- 风险已知：只加可空列与约束，现有的行 deleted_at 都是空，CHECK 成立。
-- 回滚：先 docs/rollback/681_dining_table_delete_validate.down.sql，再 docs/rollback/680_dining_table_delete.down.sql。

ALTER TABLE dining_tables ADD COLUMN deleted_at timestamptz;
ALTER TABLE dining_tables ADD COLUMN deleted_by bigint;
ALTER TABLE dining_tables ADD CONSTRAINT dining_tables_deleted_by_fkey FOREIGN KEY (deleted_by) REFERENCES staff (id) NOT VALID;
ALTER TABLE dining_tables ADD CONSTRAINT dining_tables_deleted_check CHECK ((deleted_at IS NULL) = (deleted_by IS NULL) AND (deleted_at IS NULL OR NOT active)) NOT VALID;
CREATE INDEX dining_tables_deleted_by_fk_idx ON dining_tables (deleted_by) WHERE deleted_by IS NOT NULL;
COMMENT ON COLUMN dining_tables.deleted_at IS '从后台删除的时刻（店主 2026-12-13，导入《桌台列表》以新表为准）：删了的一定停用，「餐饮 → 桌台」不列；历史单据照旧。改回在用时触发器清掉（导入或新建同一个桌号时恢复）';
COMMENT ON COLUMN dining_tables.deleted_by IS '谁删的（与 deleted_at 同有同无）';

CREATE FUNCTION yuzu_dining_table_undelete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.deleted_at := NULL;
  NEW.deleted_by := NULL;
  RETURN NEW;
END $$;
COMMENT ON FUNCTION yuzu_dining_table_undelete() IS '删了的桌台被改回在用（导入或新建同一个桌号）时清掉删除标记（680）';
CREATE TRIGGER dining_tables_undelete BEFORE UPDATE ON dining_tables
  FOR EACH ROW WHEN (NEW.active AND NEW.deleted_at IS NOT NULL) EXECUTE FUNCTION yuzu_dining_table_undelete();
