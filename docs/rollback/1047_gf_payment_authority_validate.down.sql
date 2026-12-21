-- 仅验证约束，保留已验证状态，1046 的回退脚本在无业务记录时统一撤销。
DELETE FROM schema_migrations WHERE version = '1047_gf_payment_authority_validate.sql';
