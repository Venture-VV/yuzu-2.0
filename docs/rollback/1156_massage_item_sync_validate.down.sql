-- 回滚 1156_massage_item_sync_validate.sql：只校验过约束，没有要撤的东西；先回滚它，再回滚 1155。
BEGIN;
DELETE FROM schema_migrations WHERE version = '1156_massage_item_sync_validate.sql';
COMMIT;
