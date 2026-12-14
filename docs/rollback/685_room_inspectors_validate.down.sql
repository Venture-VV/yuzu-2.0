-- 回滚 685_room_inspectors_validate.sql：VALIDATE 不用撤，只删登记（684 的回滚会连约束一起删）。先回滚它，再回滚 684。
DELETE FROM schema_migrations WHERE version = '685_room_inspectors_validate.sql';
