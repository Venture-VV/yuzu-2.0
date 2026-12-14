-- 回滚 894_price_catalog_print_stations.sql（菜品「同时出单档口」进导入模板）：去掉价目表条目上记的那一格。
-- 已经写到菜上的同时出单档口（dish_print_stations）不动；条目上没切换生效的写法随列一起去掉（导入草稿要重导一次）。
ALTER TABLE price_catalog_entries DROP COLUMN IF EXISTS print_stations;
DELETE FROM schema_migrations WHERE version = '894_price_catalog_print_stations.sql';
