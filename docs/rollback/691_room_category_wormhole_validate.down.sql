-- 回滚 691_room_category_wormhole_validate.sql：VALIDATE 不用撤，只删登记（690 的回滚会换回原来的约束）。先回滚它，再回滚 690。
DELETE FROM schema_migrations WHERE version = '691_room_category_wormhole_validate.sql';
