-- 核验不改结构。与 1044 一起在停写窗口、同一事务回退。
DELETE FROM schema_migrations WHERE version = '1045_gf_authority_validate.sql';
