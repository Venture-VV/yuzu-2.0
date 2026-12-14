-- yuzu:no-transaction
-- 895_dish_sheet.sql 的外键与 CHECK 校验。
-- 风险已知：kitchen_stations.outlet 是新加的列、都还是空的；dish_sheet_uploads 是新表，没有旧数据，VALIDATE 不会失败。
-- 回滚：docs/rollback/896_dish_sheet_validate.down.sql。

ALTER TABLE kitchen_stations VALIDATE CONSTRAINT kitchen_stations_outlet_check;

ALTER TABLE dish_sheet_uploads VALIDATE CONSTRAINT dish_sheet_uploads_store_id_fkey;
ALTER TABLE dish_sheet_uploads VALIDATE CONSTRAINT dish_sheet_uploads_staff_id_fkey;
ALTER TABLE dish_sheet_uploads VALIDATE CONSTRAINT dish_sheet_uploads_rolled_back_by_fkey;
ALTER TABLE dish_sheet_uploads VALIDATE CONSTRAINT dish_sheet_uploads_kind_check;
ALTER TABLE dish_sheet_uploads VALIDATE CONSTRAINT dish_sheet_uploads_rows_check;
ALTER TABLE dish_sheet_uploads VALIDATE CONSTRAINT dish_sheet_uploads_rolled_back_check;
