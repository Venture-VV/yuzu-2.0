-- 回滚 680_dining_table_delete.sql：去掉桌台的删除标记与恢复触发器。
-- 删掉的桌台回滚以后变成「停用」（照样留在「餐饮 → 桌台」里，能再启用）；桌号唯一索引没动过，不会重名。
DROP TRIGGER dining_tables_undelete ON dining_tables;
DROP FUNCTION yuzu_dining_table_undelete();
ALTER TABLE dining_tables DROP CONSTRAINT dining_tables_deleted_check;
ALTER TABLE dining_tables DROP CONSTRAINT dining_tables_deleted_by_fkey;
DROP INDEX dining_tables_deleted_by_fk_idx;
ALTER TABLE dining_tables DROP COLUMN deleted_by, DROP COLUMN deleted_at;
DELETE FROM schema_migrations WHERE version = '680_dining_table_delete.sql';
