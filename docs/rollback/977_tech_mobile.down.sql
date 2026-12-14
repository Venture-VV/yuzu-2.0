-- 回滚 977_tech_mobile.sql（先执行 docs/rollback/978_tech_mobile_validate.down.sql）：
-- 仅在没有技师手机端正式业务数据时执行；有换机审批、提成申诉或绑定记录时中止。

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM tech_mobile_devices)
     OR EXISTS (SELECT 1 FROM tech_mobile_rebind_requests)
     OR EXISTS (SELECT 1 FROM tech_mobile_disputes)
     OR EXISTS (SELECT 1 FROM tech_mobile_events)
     OR EXISTS (SELECT 1 FROM bookings WHERE tech_confirm_status IS NOT NULL) THEN
    RAISE EXCEPTION '已有技师手机端数据，拒绝自动回滚 977_tech_mobile.sql';
  END IF;
END $$;

DROP TABLE IF EXISTS tech_mobile_events;
DROP TABLE IF EXISTS tech_mobile_disputes;
DROP TABLE IF EXISTS tech_mobile_rebind_requests;
DROP TABLE IF EXISTS tech_mobile_devices;

ALTER TABLE bookings
  DROP COLUMN IF EXISTS tech_decline_reason,
  DROP COLUMN IF EXISTS tech_confirmed_by,
  DROP COLUMN IF EXISTS tech_confirmed_at,
  DROP COLUMN IF EXISTS tech_confirm_pushed_at,
  DROP COLUMN IF EXISTS tech_confirm_status;

DELETE FROM position_suggestions
WHERE permission IN ('techMobile.use', 'techMobile.commission', 'techMobile.manage', 'techMobile.deviceApprove');

DELETE FROM schema_migrations WHERE version = '977_tech_mobile.sql';
