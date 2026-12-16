-- 回滚 995_seat_screen_validate.sql：VALIDATE 不用撤，只删登记（994 的回滚会连约束一起删）。先回滚它，再回滚 994。
DELETE FROM schema_migrations WHERE version = '995_seat_screen_validate.sql';
