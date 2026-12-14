-- 回滚 896_dish_sheet_validate.sql：VALIDATE 不用撤，只删登记（895 的回滚会连约束一起删）。先回滚它，再回滚 895。
DELETE FROM schema_migrations WHERE version = '896_dish_sheet_validate.sql';
