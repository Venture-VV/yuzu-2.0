-- 回滚 1080_emenu_variant_layout_validate.sql：只校验过约束，没有要撤的东西；先回滚它，再回滚 1079。
DELETE FROM schema_migrations WHERE version = '1080_emenu_variant_layout_validate.sql';
