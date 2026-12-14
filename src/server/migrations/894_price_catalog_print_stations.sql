-- 菜品「同时出单档口」进导入模板（店主 2026-12-14「顺便要把导入菜品的模版也改了」，docs/PENDING_DECISIONS.md TS10，
-- docs/DINING_BUFFET_ROOM.md 第 5.4 节、docs/PRICE_CATALOG.md）：全品类价目表的零点菜品表多一列「同时出单档口」，
-- 这一格整理过的写法（「面点（饼）、凉菜」，写「无」是去掉）记在条目上，切换生效时写到对接的菜上；空着 = 不改。
-- 只加列（常量默认值，不重写表）；没有 CHECK、外键（长度、写法在应用里校验，照 984），没有 validate 那一份；不加操作编号类型。
-- 风险已知：不改现有数据；升级前的条目这一列都是空，切换生效照旧不碰菜的同时出单档口。
-- 回滚：docs/rollback/894_price_catalog_print_stations.down.sql。

ALTER TABLE price_catalog_entries ADD COLUMN print_stations text NOT NULL DEFAULT '';
COMMENT ON COLUMN price_catalog_entries.print_stations IS '零点菜品表「同时出单档口」一格整理过的写法（「面点（饼）、凉菜」；「无」= 去掉；空 = 不改）：只由导入写，切换生效时写到对接的菜上（dish_print_stations）；从别的一份带过来的条目清空，不再写一遍';
