-- 回滚 686_tech_sync_extend_dispatch.sql：移除单双钟加钟与手机端派单接钟新增列、索引与约束，恢复 196 版 yuzu_bill_line_guard()。
-- 回滚前请先确认尚未产生依赖这些新列的业务单据；回滚后代码需回到 686 之前版本。

DROP INDEX IF EXISTS technician_sessions_mobile_start_due_idx;
DROP INDEX IF EXISTS technician_sessions_mobile_accept_due_idx;

ALTER TABLE technician_sessions
  DROP CONSTRAINT IF EXISTS technician_sessions_mobile_accepted_pair_check,
  DROP CONSTRAINT IF EXISTS technician_sessions_mobile_accepted_by_fkey,
  DROP CONSTRAINT IF EXISTS technician_sessions_mobile_dispatch_status_check,
  DROP COLUMN IF EXISTS mobile_expired_at,
  DROP COLUMN IF EXISTS mobile_start_overdue_at,
  DROP COLUMN IF EXISTS mobile_start_deadline,
  DROP COLUMN IF EXISTS mobile_accepted_by,
  DROP COLUMN IF EXISTS mobile_accepted_at,
  DROP COLUMN IF EXISTS mobile_accept_deadline,
  DROP COLUMN IF EXISTS mobile_dispatch_status;

CREATE OR REPLACE FUNCTION yuzu_bill_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  bill_status text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '账单明细禁止删除，请作废并填写原因' USING ERRCODE = 'P0001';
  END IF;
  SELECT status INTO bill_status FROM bills WHERE id = NEW.bill_id;
  IF bill_status IS DISTINCT FROM 'open' THEN
    RAISE EXCEPTION '账单已结束，不能再挂账或更正' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'active' THEN
      RAISE EXCEPTION '新登记的明细必须为有效状态' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'active' AND NEW.status = 'voided'
     AND (NEW.id, NEW.bill_id, NEW.source, NEW.item_id, NEW.name, NEW.unit_price, NEW.quantity, NEW.amount,
          NEW.post_key, NEW.business_date, NEW.posted_by, NEW.posted_at,
          NEW.tier, NEW.ticket_type_id, NEW.ticket_segments, NEW.technician_id, NEW.call_type, NEW.session_id, NEW.addon_of)
         IS NOT DISTINCT FROM
         (OLD.id, OLD.bill_id, OLD.source, OLD.item_id, OLD.name, OLD.unit_price, OLD.quantity, OLD.amount,
          OLD.post_key, OLD.business_date, OLD.posted_by, OLD.posted_at,
          OLD.tier, OLD.ticket_type_id, OLD.ticket_segments, OLD.technician_id, OLD.call_type, OLD.session_id, OLD.addon_of) THEN
    RETURN NEW;
  END IF;
  IF OLD.status = 'active' AND NEW.status = 'active' AND OLD.source = 'therapist'
     AND OLD.technician_id IS NULL AND OLD.call_type IS NULL AND OLD.session_id IS NULL
     AND NEW.technician_id IS NOT NULL AND NEW.call_type IS NOT NULL AND NEW.session_id IS NOT NULL
     AND (NEW.id, NEW.bill_id, NEW.source, NEW.item_id, NEW.name, NEW.unit_price, NEW.quantity, NEW.amount,
          NEW.post_key, NEW.business_date, NEW.posted_by, NEW.posted_at,
          NEW.tier, NEW.ticket_type_id, NEW.ticket_segments, NEW.void_reason, NEW.voided_by, NEW.voided_at, NEW.addon_of)
         IS NOT DISTINCT FROM
         (OLD.id, OLD.bill_id, OLD.source, OLD.item_id, OLD.name, OLD.unit_price, OLD.quantity, OLD.amount,
          OLD.post_key, OLD.business_date, OLD.posted_by, OLD.posted_at,
          OLD.tier, OLD.ticket_type_id, OLD.ticket_segments, OLD.void_reason, OLD.voided_by, OLD.voided_at, OLD.addon_of) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION '账单明细只能作废，不能修改' USING ERRCODE = 'P0001';
END $$;

ALTER TABLE bill_lines
  DROP CONSTRAINT IF EXISTS bill_lines_planned_minutes_check,
  DROP CONSTRAINT IF EXISTS bill_lines_clock_extend_mode_check,
  DROP COLUMN IF EXISTS planned_minutes,
  DROP COLUMN IF EXISTS clock_extend_mode;

DELETE FROM schema_migrations WHERE version = '686_tech_sync_extend_dispatch.sql';
