-- 回滚 709_technician_profile_validate.sql：VALIDATE 不用撤，只删登记（708 的回滚会连约束一起删）。先回滚它，再回滚 708。
DELETE FROM schema_migrations WHERE version = '709_technician_profile_validate.sql';
