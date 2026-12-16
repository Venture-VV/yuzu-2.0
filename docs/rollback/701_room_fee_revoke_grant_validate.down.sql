-- 回滚 701_room_fee_revoke_grant_validate.sql：校验过的约束留着无妨（696 的回滚会收窄），只去掉迁移记录。先停服务、先备份。
DELETE FROM schema_migrations WHERE version = '701_room_fee_revoke_grant_validate.sql';
