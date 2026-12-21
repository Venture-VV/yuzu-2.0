-- 保留已验证约束，随 1056 一并回退。
DELETE FROM schema_migrations WHERE version='1057_gf_control_references_validate.sql';
