-- yuzu:no-transaction
-- 892_dish_print_stations.sql 的外键与 CHECK 校验（两张新表，没有旧数据）。
-- 风险已知：新表没有旧数据，VALIDATE 不会失败。
-- 回滚：docs/rollback/893_dish_print_stations_validate.down.sql。

ALTER TABLE dish_print_stations VALIDATE CONSTRAINT dish_print_stations_item_id_fkey;
ALTER TABLE dish_print_stations VALIDATE CONSTRAINT dish_print_stations_station_id_fkey;
ALTER TABLE dish_print_stations VALIDATE CONSTRAINT dish_print_stations_updated_by_fkey;
ALTER TABLE dish_print_stations VALIDATE CONSTRAINT dish_print_stations_task_check;
ALTER TABLE dish_print_stations VALIDATE CONSTRAINT dish_print_stations_sort_no_check;

ALTER TABLE kitchen_item_copies VALIDATE CONSTRAINT kitchen_item_copies_store_id_fkey;
ALTER TABLE kitchen_item_copies VALIDATE CONSTRAINT kitchen_item_copies_kitchen_item_id_fkey;
ALTER TABLE kitchen_item_copies VALIDATE CONSTRAINT kitchen_item_copies_station_id_fkey;
ALTER TABLE kitchen_item_copies VALIDATE CONSTRAINT kitchen_item_copies_task_check;
