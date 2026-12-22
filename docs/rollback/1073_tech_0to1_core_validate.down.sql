-- 回滚 1073_tech_0to1_core_validate.sql：VALIDATE CONSTRAINT 仅更新约束校验状态，无需撤销结构；删去迁移登记即可。

DELETE FROM schema_migrations WHERE version = '1073_tech_0to1_core_validate.sql';
