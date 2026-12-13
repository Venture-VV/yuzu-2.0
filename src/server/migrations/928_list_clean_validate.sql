-- yuzu:no-transaction
-- 927_list_clean.sql 的外键与 CHECK 校验（新列都是空的，校验不会失败）。
-- 风险已知：新加的两列没有旧数据，VALIDATE 不会失败。
-- 回滚：docs/rollback/928_list_clean_validate.down.sql。

ALTER TABLE price_catalog_entries VALIDATE CONSTRAINT price_catalog_entries_deleted_by_fkey;
ALTER TABLE price_catalog_entries VALIDATE CONSTRAINT price_catalog_entries_deleted_check;
