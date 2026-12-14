-- 回滚 683_team_leave_round_off_validate.sql：VALIDATE 不用撤，只删登记（682 的回滚会把约束连列一起删掉）。先回滚它，再回滚 682。
DELETE FROM schema_migrations WHERE version = '683_team_leave_round_off_validate.sql';
