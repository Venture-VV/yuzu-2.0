-- 回滚 1074_tech_duration_adjust.sql：若已存在补录时长业务记录则中止回滚，避免丢失提成对账依据。
BEGIN;
DO $$
BEGIN
  IF to_regclass('public.technician_session_duration_adjustments') IS NOT NULL
     AND EXISTS (SELECT 1 FROM technician_session_duration_adjustments LIMIT 1) THEN
    RAISE EXCEPTION 'technician_session_duration_adjustments 已有补录时长记录，拒绝回滚 1074，请先导出备份核对';
  END IF;
END $$;

DROP TABLE IF EXISTS technician_session_duration_adjustments;

DELETE FROM schema_migrations WHERE version = '1074_tech_duration_adjust.sql';
COMMIT;
