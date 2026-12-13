-- 回滚 928_list_clean_validate.sql：VALIDATE 不用撤（927 的回滚连约束一起删），只删登记。先回滚它，再回滚 927。
DELETE FROM schema_migrations WHERE version = '928_list_clean_validate.sql';
