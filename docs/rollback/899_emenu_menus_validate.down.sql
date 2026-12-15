-- 回滚 899_emenu_menus_validate.sql：分类的 menu_id 改回可空（已校验过的外键、CHECK 留着无害）。
ALTER TABLE emenu_categories ALTER COLUMN menu_id DROP NOT NULL;
DELETE FROM schema_migrations WHERE version = '899_emenu_menus_validate.sql';
