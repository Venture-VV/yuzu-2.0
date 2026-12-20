-- 回滚 707_emenu_grid_layout_validate.sql：只校验过约束，没有要撤的东西；先回滚它，再回滚 706。
DELETE FROM schema_migrations WHERE version = '707_emenu_grid_layout_validate.sql';
