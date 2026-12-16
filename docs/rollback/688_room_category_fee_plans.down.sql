-- 回滚 688_room_category_fee_plans.sql：删掉房型收费方案表。
-- 已经设了收费方案的中止：这一批还不按它收钱，但删了店主配好的价格就没了——先在「房间 → 房型与房价」价格总览导出或抄下，再手动清空这张表后回滚。
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM room_category_fee_plans) THEN
    RAISE EXCEPTION '已经有房型设了收费方案，回滚前请先导出留底并清空 room_category_fee_plans';
  END IF;
END $$;
DROP TABLE room_category_fee_plans;
DELETE FROM schema_migrations WHERE version = '688_room_category_fee_plans.sql';
