-- 回滚 916_kitchen_rush_ops.sql（菜品 SKU 表第 2 批 2c 审查修正）：删掉催菜记录表。
-- 删表不经过只追加的触发器；回滚以后催菜照以前不带操作编号（回包丢了再点会多打一张）。
DROP TABLE IF EXISTS kitchen_rushes;
DELETE FROM schema_migrations WHERE version = '916_kitchen_rush_ops.sql';
