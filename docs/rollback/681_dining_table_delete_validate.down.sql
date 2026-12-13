-- 回滚 681_dining_table_delete_validate.sql：VALIDATE 不用撤（680 的回滚连约束一起删），只删登记。先回滚它，再回滚 680。
DELETE FROM schema_migrations WHERE version = '681_dining_table_delete_validate.sql';
