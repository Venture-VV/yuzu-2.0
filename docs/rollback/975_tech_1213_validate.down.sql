-- 回滚 975_tech_1213_validate.sql：VALIDATE 不用撤，只删登记（974 的回滚会连约束一起删）。先回滚它，再回滚 974。
DELETE FROM schema_migrations WHERE version = '975_tech_1213_validate.sql';
