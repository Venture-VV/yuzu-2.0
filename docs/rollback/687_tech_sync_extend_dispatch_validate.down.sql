-- 回滚 687_tech_sync_extend_dispatch_validate.sql：VALIDATE 不用撤，只删登记（686 的回滚会连约束一起删）。先回滚 687，再回滚 686。
DELETE FROM schema_migrations WHERE version = '687_tech_sync_extend_dispatch_validate.sql';
