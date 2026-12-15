-- 菜品 SKU 表第 3 批 3c（店主 2026-12-14 SM7「唯一能完成配的上传入口……冲突和重复的地方只保留一个」、SM23、SM39，docs/DISH_SKU_MATRIX.md 第 5 节）：
-- 全品类价目表不再管菜——菜只在「餐饮 → 菜品管理」导出、上传《菜品SKU》表。价目表里以前导进来的零点菜品条目（sheet = 'dish'）
-- 读条目时略过（留着不删、不改，改动记录照旧在）；这里只删价目表与菜的对接，不然切换生效、回滚、改条目时还会把价目表的名称、价格、
-- 上下架写到菜上：
--   · 对到菜上的（收银项目有出品档口、不要技师的：与 dish-prices.ts 的 dishIdsAmong 同一个判断）；
--   · 零点菜品条目的（名称键以 dish| 开头），对到哪个收银项目都删。
-- 风险已知：只删对接关系，不改菜、不改价目表条目、不改表结构、不改单据与改价记录（它们不引用对接关系）；菜的编码由商品库按菜的
-- catalog_key 在 price_item_codes 里的登记给，对接删了编码不变。回滚见 docs/rollback/917_price_dish_links_drop.down.sql。

DELETE FROM price_catalog_links l USING service_items i
WHERE i.id = l.item_id AND i.station_id IS NOT NULL AND NOT i.technician_required;

DELETE FROM price_catalog_links WHERE entry_key LIKE 'dish|%';
