-- 回滚 764_dish_purge_validate.sql：VALIDATE 不用撤（763 的回滚连约束一起删），只删登记。先回滚它，再回滚 763。
DELETE FROM schema_migrations WHERE version = '764_dish_purge_validate.sql';
