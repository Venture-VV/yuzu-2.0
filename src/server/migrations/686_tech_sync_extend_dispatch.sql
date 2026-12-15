-- 技师需求同步（2026-12-15《技师需求开发》）：
--   1. 单双钟加钟规则：账单明细 bill_lines 记录单双钟加钟选择（clock_extend_mode）与本明细计划时长（planned_minutes），
--      用于双钟项目加单钟时按原价一半、时长一半入账与计时，并同步更新 yuzu_bill_line_guard() 不可改列清单。
--   2. 康美部开房派单 → 汤崎 OA 手机端 5 分钟占屏接钟 → 未接自动倒牌 → 接单 10 分钟未在终端起钟标红与弹窗提醒：
--      钟单 technician_sessions 新增手机端接钟状态与超时追踪字段及扫检部分索引。
-- 本迁移只加可空列与 NOT VALID 约束，锁表极短；约束由 687_tech_sync_extend_dispatch_validate.sql 校验。

ALTER TABLE bill_lines
  ADD COLUMN clock_extend_mode text,
  ADD COLUMN planned_minutes integer;

ALTER TABLE bill_lines
  ADD CONSTRAINT bill_lines_clock_extend_mode_check CHECK (clock_extend_mode IN ('single', 'double')) NOT VALID,
  ADD CONSTRAINT bill_lines_planned_minutes_check CHECK (planned_minutes BETWEEN 1 AND 1440) NOT VALID;

COMMENT ON COLUMN bill_lines.clock_extend_mode IS '单双钟加钟选择（single 加单钟 / double 加双钟）；空为普通挂账或未区分';
COMMENT ON COLUMN bill_lines.planned_minutes IS '本明细计划时长（分钟），用于双钟加单钟半时长等；空时按项目默认时长乘以数量';

-- 明细保护（延续 196_dishes_v8117.sql）：把 clock_extend_mode、planned_minutes 加入不可篡改列清单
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
          NEW.tier, NEW.ticket_type_id, NEW.ticket_segments, NEW.technician_id, NEW.call_type, NEW.session_id, NEW.addon_of,
          NEW.clock_extend_mode, NEW.planned_minutes)
         IS NOT DISTINCT FROM
         (OLD.id, OLD.bill_id, OLD.source, OLD.item_id, OLD.name, OLD.unit_price, OLD.quantity, OLD.amount,
          OLD.post_key, OLD.business_date, OLD.posted_by, OLD.posted_at,
          OLD.tier, OLD.ticket_type_id, OLD.ticket_segments, OLD.technician_id, OLD.call_type, OLD.session_id, OLD.addon_of,
          OLD.clock_extend_mode, OLD.planned_minutes) THEN
    RETURN NEW;
  END IF;
  IF OLD.status = 'active' AND NEW.status = 'active' AND OLD.source = 'therapist'
     AND OLD.technician_id IS NULL AND OLD.call_type IS NULL AND OLD.session_id IS NULL
     AND NEW.technician_id IS NOT NULL AND NEW.call_type IS NOT NULL AND NEW.session_id IS NOT NULL
     AND (NEW.id, NEW.bill_id, NEW.source, NEW.item_id, NEW.name, NEW.unit_price, NEW.quantity, NEW.amount,
          NEW.post_key, NEW.business_date, NEW.posted_by, NEW.posted_at,
          NEW.tier, NEW.ticket_type_id, NEW.ticket_segments, NEW.void_reason, NEW.voided_by, NEW.voided_at, NEW.addon_of,
          NEW.clock_extend_mode, NEW.planned_minutes)
         IS NOT DISTINCT FROM
         (OLD.id, OLD.bill_id, OLD.source, OLD.item_id, OLD.name, OLD.unit_price, OLD.quantity, OLD.amount,
          OLD.post_key, OLD.business_date, OLD.posted_by, OLD.posted_at,
          OLD.tier, OLD.ticket_type_id, OLD.ticket_segments, OLD.void_reason, OLD.voided_by, OLD.voided_at, OLD.addon_of,
          OLD.clock_extend_mode, OLD.planned_minutes) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION '账单明细只能作废，不能修改' USING ERRCODE = 'P0001';
END $$;

ALTER TABLE technician_sessions
  ADD COLUMN mobile_dispatch_status text,
  ADD COLUMN mobile_accept_deadline timestamptz,
  ADD COLUMN mobile_accepted_at timestamptz,
  ADD COLUMN mobile_accepted_by bigint,
  ADD COLUMN mobile_start_deadline timestamptz,
  ADD COLUMN mobile_start_overdue_at timestamptz,
  ADD COLUMN mobile_expired_at timestamptz;

ALTER TABLE technician_sessions
  ADD CONSTRAINT technician_sessions_mobile_dispatch_status_check CHECK (mobile_dispatch_status IN ('pending', 'accepted', 'expired')) NOT VALID,
  ADD CONSTRAINT technician_sessions_mobile_accepted_by_fkey FOREIGN KEY (mobile_accepted_by) REFERENCES staff (id) NOT VALID,
  ADD CONSTRAINT technician_sessions_mobile_accepted_pair_check CHECK ((mobile_accepted_at IS NULL) = (mobile_accepted_by IS NULL)) NOT VALID;

CREATE INDEX technician_sessions_mobile_accept_due_idx
  ON technician_sessions (mobile_accept_deadline)
  WHERE status = 'waiting' AND mobile_dispatch_status = 'pending' AND mobile_accept_deadline IS NOT NULL;

CREATE INDEX technician_sessions_mobile_start_due_idx
  ON technician_sessions (mobile_start_deadline)
  WHERE status = 'waiting' AND mobile_dispatch_status = 'accepted' AND mobile_start_overdue_at IS NULL AND mobile_start_deadline IS NOT NULL;

COMMENT ON COLUMN technician_sessions.mobile_dispatch_status IS '技师手机端接钟状态：pending 待接单、accepted 已接单、expired 超时自动倒牌；空为未发手机端接钟弹窗';
COMMENT ON COLUMN technician_sessions.mobile_accept_deadline IS '技师手机端接钟截止时刻（派单后 5 分钟）；到点未接单自动倒牌';
COMMENT ON COLUMN technician_sessions.mobile_accepted_at IS '技师在汤崎 OA 手机端手动确认接钟的时刻';
COMMENT ON COLUMN technician_sessions.mobile_accepted_by IS '在汤崎 OA 手机端确认接钟的员工编号';
COMMENT ON COLUMN technician_sessions.mobile_start_deadline IS '技师手机端接单后需在对应包房终端起钟的截止时刻（接单后 10 分钟）';
COMMENT ON COLUMN technician_sessions.mobile_start_overdue_at IS '接单满 10 分钟仍未在包房终端起钟、系统自动标红技师并弹出钟房提醒的时刻';
COMMENT ON COLUMN technician_sessions.mobile_expired_at IS '派单满 5 分钟未接单、系统自动倒牌的时刻';
