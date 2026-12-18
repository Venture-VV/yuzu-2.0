-- 回滚 1023_item_room_groups_validate.sql：去掉外键的索引。外键本身随 1022 的回滚一起去掉。
DROP INDEX CONCURRENTLY IF EXISTS service_items_room_group_id_idx;
