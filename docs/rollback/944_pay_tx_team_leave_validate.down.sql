-- 回滚 944_pay_tx_team_leave_validate.sql：VALIDATE 不用撤，只删登记（943 的回滚会把约束换回原来的）。先回滚它，再回滚 943。
DELETE FROM schema_migrations WHERE version = '944_pay_tx_team_leave_validate.sql';
