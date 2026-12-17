-- 回滚 1001_room_price_table_validate.sql：VALIDATE 不用撤，只删登记（1000 的回滚会连约束一起删）。先回滚它，再回滚 1000。
DELETE FROM schema_migrations WHERE version = '1001_room_price_table_validate.sql';
