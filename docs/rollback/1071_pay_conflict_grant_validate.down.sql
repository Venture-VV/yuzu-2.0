-- 回滚 1071_pay_conflict_grant_validate.sql：校验过的约束留着无妨（1070 的回滚会收窄），只去掉迁移记录。先停服务、先备份。
DELETE FROM schema_migrations WHERE version = '1071_pay_conflict_grant_validate.sql';
