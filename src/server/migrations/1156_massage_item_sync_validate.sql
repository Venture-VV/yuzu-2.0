-- yuzu:no-transaction
-- 1155_massage_item_sync.sql 的外键与 CHECK 校验（新表，没有旧行）。
-- 风险已知：VALIDATE 只取 SHARE UPDATE EXCLUSIVE 锁，不挡读写；这张表刚建、是空的。
-- 回滚：docs/rollback/1156_massage_item_sync_validate.down.sql。

ALTER TABLE service_item_spec_history VALIDATE CONSTRAINT service_item_spec_history_item_id_fkey;
ALTER TABLE service_item_spec_history VALIDATE CONSTRAINT service_item_spec_history_duration_check;
