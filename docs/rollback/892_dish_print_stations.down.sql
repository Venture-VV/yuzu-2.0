-- 回滚 892_dish_print_stations.sql：删掉菜品「同时出单档口」的两张表。
-- 已经下过带同时出单档口的单时中止（回滚后这些单补打、退菜小单就不再出同时出单档口那一张）：先导出 kitchen_item_copies 留底再手动处理。
-- 只设了菜的同时出单档口、还没下过单的，回滚会丢掉这些设置（回滚前可在菜品编辑里记下）。
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM kitchen_item_copies) THEN
    RAISE EXCEPTION '已经下过带同时出单档口的单（kitchen_item_copies 有记录），回滚前请先导出留底';
  END IF;
END $$;
DROP TABLE kitchen_item_copies;
DROP TABLE dish_print_stations;
DELETE FROM schema_migrations WHERE version = '892_dish_print_stations.sql';
