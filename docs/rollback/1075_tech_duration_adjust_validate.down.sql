-- 回滚 1075_tech_duration_adjust_validate.sql：VALIDATE CONSTRAINT 仅更新约束校验标记，无需逆操作；删去迁移登记后继续执行 1074_tech_duration_adjust.down.sql。

DELETE FROM schema_migrations WHERE version = '1075_tech_duration_adjust_validate.sql';
