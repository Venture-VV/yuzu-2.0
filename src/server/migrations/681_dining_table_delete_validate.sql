-- yuzu:no-transaction
-- 680_dining_table_delete.sql 的外键与 CHECK 校验（新列都是空的，校验不会失败）。
-- 风险已知：新加的两列没有旧数据，VALIDATE 不会失败。
-- 回滚：docs/rollback/681_dining_table_delete_validate.down.sql。

ALTER TABLE dining_tables VALIDATE CONSTRAINT dining_tables_deleted_by_fkey;
ALTER TABLE dining_tables VALIDATE CONSTRAINT dining_tables_deleted_check;
