-- 回滚 1000_room_price_table.sql：删掉房间类型、价格表改动记录两张表，房型的归组与人数两列、收费方案的 6 种收法格子；
-- 名称放回 12 字、旧的收费方式放回 NOT NULL。
-- 已经有房间类型、改动记录、只由价格表设过的收费方案（mode 为空）或超过 12 字的房型名时中止：回滚会丢这些配置，先导出价格表留底再手动处理。
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM room_groups) OR EXISTS (SELECT 1 FROM room_price_changes) THEN
    RAISE EXCEPTION '已经有房间类型或价格表改动记录，回滚前请先导出价格表留底';
  END IF;
  IF EXISTS (SELECT 1 FROM room_category_fee_plans WHERE mode IS NULL OR price_mode IS NOT NULL) THEN
    RAISE EXCEPTION '已经有价格表设过的收费方案，回滚前请先导出价格表留底';
  END IF;
  IF EXISTS (SELECT 1 FROM room_categories WHERE char_length(btrim(name)) > 12) THEN
    RAISE EXCEPTION '有超过 12 字的房型名，回滚前请先改短';
  END IF;
END $$;
DROP TABLE room_price_changes;
ALTER TABLE room_category_fee_plans
  DROP CONSTRAINT room_category_fee_plans_price_mode_check,
  DROP CONSTRAINT room_category_fee_plans_has_mode_check,
  DROP CONSTRAINT room_category_fee_plans_plan_price_check,
  DROP CONSTRAINT room_category_fee_plans_plan_time_check,
  DROP CONSTRAINT room_category_fee_plans_tiers_check,
  DROP CONSTRAINT room_category_fee_plans_revenue_item_check,
  DROP CONSTRAINT room_category_fee_plans_plan_shape_check;
ALTER TABLE room_category_fee_plans
  DROP COLUMN price_mode, DROP COLUMN free_minutes, DROP COLUMN start_price, DROP COLUMN start_hours, DROP COLUMN plan_hour_price,
  DROP COLUMN cap_price, DROP COLUMN cap_hours, DROP COLUMN overnight_price, DROP COLUMN tiers, DROP COLUMN plan_grace_minutes, DROP COLUMN revenue_item;
ALTER TABLE room_category_fee_plans ALTER COLUMN mode SET NOT NULL;
COMMENT ON COLUMN room_category_fee_plans.mode IS 'none 不收房费 / hourly 按小时 / package 只卖套餐 / hotel 过夜加钟点';
ALTER TABLE room_categories DROP CONSTRAINT room_categories_name_check;
ALTER TABLE room_categories ADD CONSTRAINT room_categories_name_check CHECK (char_length(btrim(name)) BETWEEN 1 AND 12);
ALTER TABLE room_categories DROP CONSTRAINT room_categories_group_id_fkey, DROP CONSTRAINT room_categories_capacity_check;
ALTER TABLE room_categories DROP COLUMN group_id, DROP COLUMN capacity;
COMMENT ON COLUMN room_categories.fee_note IS '费用备注（房型台账导入，保留换行）';
DROP TABLE room_groups;
DELETE FROM schema_migrations WHERE version = '1000_room_price_table.sql';
