-- 回滚 893_dish_print_stations_validate.sql：VALIDATE 不用撤，只删登记（892 的回滚会连约束一起删）。先回滚它，再回滚 892。
DELETE FROM schema_migrations WHERE version = '893_dish_print_stations_validate.sql';
