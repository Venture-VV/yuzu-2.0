-- 保留验证过的约束，结构由 1054 回退。
DROP INDEX IF EXISTS purchase_requests_petty_source_day;
DROP INDEX IF EXISTS purchase_requests_petty_buyer;
DELETE FROM schema_migrations WHERE version = '1055_gf_petty_sources_validate.sql';
