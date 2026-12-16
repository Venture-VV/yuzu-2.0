-- 回滚 997_technician_extra_kinds_validate.sql：VALIDATE 不用撤，只删登记（996 的回滚会连约束一起删）。先回滚它，再回滚 996。
DELETE FROM schema_migrations WHERE version = '997_technician_extra_kinds_validate.sql';
