-- 回滚 993_room_terminal_device_validate.sql：VALIDATE 不用撤，只删登记（992 的回滚会连约束一起删）。先回滚它，再回滚 992。
DELETE FROM schema_migrations WHERE version = '993_room_terminal_device_validate.sql';
