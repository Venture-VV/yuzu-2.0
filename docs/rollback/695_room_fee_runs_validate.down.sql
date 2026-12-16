-- 回滚 695_room_fee_runs_validate.sql：VALIDATE 不用撤，只删登记（694 的回滚会连约束一起删）。先回滚它，再回滚 694。
DELETE FROM schema_migrations WHERE version = '695_room_fee_runs_validate.sql';
