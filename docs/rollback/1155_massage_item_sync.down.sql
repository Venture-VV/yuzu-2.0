-- 回滚 1155_massage_item_sync.sql（技师项目照价目表同步，docs/PRICE_CATALOG.md 第 18 节）。先停服务、先备份；先回滚 1156 与之后本线的迁移；只在回到这一版以前的版本时执行。
-- 会丢掉：改时长、分类以前是什么样的记录——改之前挂的、没走钟房的单，提成会按项目现在的时长算；等着自动停用的名单（那几个照旧在用，要停的手动停）。
-- 不动的：项目现在的名称、时长、分类、价格和停用，单据与结账。
BEGIN;
DROP TABLE IF EXISTS service_item_spec_history;
ALTER TABLE service_items DROP COLUMN IF EXISTS catalog_stop_at, DROP COLUMN IF EXISTS catalog_category_kept;
DELETE FROM schema_migrations WHERE version = '1155_massage_item_sync.sql';
COMMIT;
