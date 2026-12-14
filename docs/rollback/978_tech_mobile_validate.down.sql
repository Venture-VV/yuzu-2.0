-- 回滚 978_tech_mobile_validate.sql：VALIDATE 不可逆撤销，只撤迁移登记（若需完整回滚请继续执行 977_tech_mobile.down.sql）。
DELETE FROM schema_migrations WHERE version = '978_tech_mobile_validate.sql';
