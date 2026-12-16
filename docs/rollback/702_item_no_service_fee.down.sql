-- 回滚 702_item_no_service_fee.sql：去掉「不收服务费」一列与迁移记录。先停服务、先备份。
-- 去掉以后勾过的项目在结账时照常算服务费（旧版本本来就不看这一列）；已结账的服务费那一行照旧在，不改。
ALTER TABLE service_items DROP COLUMN IF EXISTS no_service_fee;
DELETE FROM schema_migrations WHERE version = '702_item_no_service_fee.sql';
