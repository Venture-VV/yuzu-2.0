-- 回滚 974_tech_1213.sql：去掉预约技师加的几列与约束，两个岗位的建议权限去掉「技师提成绩效」（配置日志只追加，记一条去掉的）。
-- 已经有按新做法建的预约（有订单进度、预约类型不是到店、记了提成人或等级）时中止：这些信息回滚后会丢，先导出留底再手动处理。
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM bookings WHERE stage IS NOT NULL OR booking_type <> 'store' OR item_tier IS NOT NULL OR credit_no <> '' OR paid_at IS NOT NULL OR accepted_at IS NOT NULL) THEN
    RAISE EXCEPTION '已经有按「预约技师」新做法建的预约，回滚前请先导出留底';
  END IF;
END $$;
ALTER TABLE bookings
  DROP CONSTRAINT bookings_booking_type_check,
  DROP CONSTRAINT bookings_item_tier_check,
  DROP CONSTRAINT bookings_stage_check,
  DROP CONSTRAINT bookings_credit_check,
  DROP CONSTRAINT bookings_paid_check,
  DROP CONSTRAINT bookings_accepted_check,
  DROP CONSTRAINT bookings_paid_by_fkey,
  DROP CONSTRAINT bookings_accepted_by_fkey;
ALTER TABLE bookings
  DROP COLUMN booking_type,
  DROP COLUMN item_tier,
  DROP COLUMN credit_no,
  DROP COLUMN credit_name,
  DROP COLUMN stage,
  DROP COLUMN paid_at,
  DROP COLUMN paid_by,
  DROP COLUMN accepted_at,
  DROP COLUMN accepted_by;
INSERT INTO position_config_log (staff_id, action, position_key, detail)
SELECT NULL, 'suggestions', s.position_key, '{"added": [], "removed": ["technician.performance"], "note": "回滚迁移 974"}'::jsonb
FROM position_suggestions s WHERE s.permission = 'technician.performance' AND s.position_key IN ('wellness.lead', 'gmo')
ORDER BY s.position_key;
DELETE FROM position_suggestions WHERE permission = 'technician.performance' AND position_key IN ('wellness.lead', 'gmo');
DELETE FROM schema_migrations WHERE version = '974_tech_1213.sql';
