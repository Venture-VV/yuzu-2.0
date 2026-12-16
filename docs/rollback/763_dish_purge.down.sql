-- 回滚 763_dish_purge.sql：去掉「已清理」标记。升级时清掉的菜回到菜品管理底下「已删除的菜」（能恢复）；审计留着。
ALTER TABLE service_items DROP CONSTRAINT service_items_dish_purged_off;
ALTER TABLE service_items DROP COLUMN dish_purged_at;
DELETE FROM schema_migrations WHERE version = '763_dish_purge.sql';
