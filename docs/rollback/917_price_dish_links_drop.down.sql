-- 回滚 917_price_dish_links_drop.sql（菜品 SKU 表第 3 批 3c：价目表不再管菜）。先停服务、先备份；只在回到这一版以前的版本时执行。
-- 这份迁移只删了价目表与菜的对接：数据不自动恢复（删前对的是哪道菜没有另存）。回到旧版以后，旧版的价目表在下次切换生效时
-- 按名称重新对上零点菜品（同名的对上原来的菜，对不上的另建）；要马上对上的在「价目与套餐 → 全品类价目表」点「按名称自动对接」。
BEGIN;
DELETE FROM schema_migrations WHERE version = '917_price_dish_links_drop.sql';
COMMIT;
