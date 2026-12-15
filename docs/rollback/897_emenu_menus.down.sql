-- 回滚 897_emenu_menus.sql：先跑 899 的回滚。
-- 分类名回到「全部不能重名」：几份菜单里有同名分类的库建不回旧索引，先把重名的分类改名（或停用后改名）再回滚。
DROP INDEX IF EXISTS emenu_categories_menu_name_uq;
CREATE UNIQUE INDEX emenu_categories_name_uq ON emenu_categories (lower(btrim(name)));
ALTER TABLE emenu_categories DROP CONSTRAINT IF EXISTS emenu_categories_menu_id_fkey;
DROP INDEX IF EXISTS emenu_categories_menu_id_fk_idx;
ALTER TABLE emenu_categories DROP COLUMN IF EXISTS menu_id;
DROP TABLE IF EXISTS emenu_menus;
DELETE FROM schema_migrations WHERE version = '897_emenu_menus.sql';
