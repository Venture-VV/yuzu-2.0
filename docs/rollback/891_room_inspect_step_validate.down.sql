-- 回滚 891_room_inspect_step_validate.sql：VALIDATE 不用撤，只删登记（890 的回滚会连约束一起删）。先回滚它，再回滚 890。
DELETE FROM schema_migrations WHERE version = '891_room_inspect_step_validate.sql';
