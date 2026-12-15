-- yuzu:no-transaction
-- 897_emenu_menus.sql 的外键与 CHECK 校验，分类的 menu_id 设成必填。
-- 风险已知：emenu_menus 是新表（升级时最多一行「现在的菜单」），emenu_categories 的 menu_id 已在 897 全部回填，VALIDATE 与 SET NOT NULL 不会失败。
-- 回滚：docs/rollback/899_emenu_menus_validate.down.sql。

ALTER TABLE emenu_menus VALIDATE CONSTRAINT emenu_menus_name_check;
ALTER TABLE emenu_menus VALIDATE CONSTRAINT emenu_menus_name_en_check;
ALTER TABLE emenu_menus VALIDATE CONSTRAINT emenu_menus_periods_check;
ALTER TABLE emenu_menus VALIDATE CONSTRAINT emenu_menus_sort_order_check;
ALTER TABLE emenu_menus VALIDATE CONSTRAINT emenu_menus_version_check;
ALTER TABLE emenu_menus VALIDATE CONSTRAINT emenu_menus_store_id_fkey;
ALTER TABLE emenu_menus VALIDATE CONSTRAINT emenu_menus_created_by_fkey;
ALTER TABLE emenu_menus VALIDATE CONSTRAINT emenu_menus_updated_by_fkey;
ALTER TABLE emenu_categories VALIDATE CONSTRAINT emenu_categories_menu_id_fkey;
-- 风险已知：897 在同一次升级里已把每个分类的 menu_id 回填成「现在的菜单」（有分类才建，没有分类的库没有行），新建分类的接口都带 menu_id，不会有空值；升级用例 tests/upgrade-emenu-menus.test.ts 核对
ALTER TABLE emenu_categories ALTER COLUMN menu_id SET NOT NULL;
