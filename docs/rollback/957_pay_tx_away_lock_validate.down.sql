-- 回滚 957_pay_tx_away_lock_validate.sql：VALIDATE 不用撤，只删登记（956 的回滚会把约束换回原来的）。先回滚它，再回滚 956。
DELETE FROM schema_migrations WHERE version = '957_pay_tx_away_lock_validate.sql';
