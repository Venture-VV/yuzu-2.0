-- 回滚 996_technician_extra_kinds.sql：删掉技师的兼做工种。
-- 已经有技师设了兼做工种时中止：回滚后这些人只留在主工种的队里，先在名册里导出留底（或清掉兼做工种）再回滚。
-- 排位（technician_status.queue_key）没有改过，回滚不用动。
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM technicians WHERE cardinality(extra_kinds) > 0) THEN
    RAISE EXCEPTION '已经有技师设了兼做工种，回滚前请先在名册里导出留底并清掉';
  END IF;
END $$;
ALTER TABLE technicians DROP CONSTRAINT technicians_extra_kinds_check;
ALTER TABLE technicians DROP COLUMN extra_kinds;
DELETE FROM schema_migrations WHERE version = '996_technician_extra_kinds.sql';
