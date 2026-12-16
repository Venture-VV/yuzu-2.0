-- 反结账重结的团员也能团员结账（店主 2026-12-16 CX97–CX99，docs/CASHIER_REVAMP.md 第 15.7 节，frontdesk/team-leave.ts）：
--   · 原来：办团员离场时把门票计到的时间（ticket_end_at）写成离场时刻；来访保护函数（822 那一版）只许这个时间写一次，
--     反结账时它已经写成第一次结账那一刻，离场再写就撞上，8.3.39 就把反结账重结的团员整个拦掉、只能等团队一起买单；
--   · 现在：来访保护函数换一版，只放宽办离场那一处——门票计到的时间已经有了的（反结账重结），许写离场时刻，
--     但门票计到的时间不能变、离场时刻必须等于它（离场时刻就是第一次结账那一刻，客人实际走的时间）；
--     没写过的照旧（门票计到离场这一刻，写一次）。别的分支与 822 那一版逐字相同；
--     visits_team_left_check（离场时刻等于门票计到的时间）不动。
-- 只换函数：不加表、不加列、不改数据、不加操作编号类型。排在 822 之后，不依赖后面的迁移（852 起都没换这个函数）。
-- 回滚：docs/rollback/851_team_leave_reopened.down.sql（换回 822 那一版）。

CREATE OR REPLACE FUNCTION yuzu_visit_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '来访记录禁止删除' USING ERRCODE = 'P0001';
  END IF;
  IF (NEW.id, NEW.visit_no, NEW.bill_id, NEW.business_date, NEW.checked_in_at, NEW.checked_in_by, NEW.checkin_key)
     IS DISTINCT FROM (OLD.id, OLD.visit_no, OLD.bill_id, OLD.business_date, OLD.checked_in_at, OLD.checked_in_by, OLD.checkin_key) THEN
    RAISE EXCEPTION '来访编号与开牌信息不可修改' USING ERRCODE = 'P0001';
  END IF;
  -- 8.3.39：团队成员离场记下以后不再改
  IF OLD.team_left_at IS NOT NULL AND (NEW.team_left_at, NEW.team_left_by) IS DISTINCT FROM (OLD.team_left_at, OLD.team_left_by) THEN
    RAISE EXCEPTION '团队成员的离场记录不可修改' USING ERRCODE = 'P0001';
  END IF;
  IF OLD.status = 'settled' AND NEW.status = 'open' AND NEW.closed_at IS NULL AND NEW.closed_by IS NULL
     AND (NEW.tag_id, NEW.zone, NEW.member_id, NEW.group_id, NEW.ticket_type_id, NEW.ticket_price_12h, NEW.ticket_price_24h)
         IS NOT DISTINCT FROM (OLD.tag_id, OLD.zone, OLD.member_id, OLD.group_id, OLD.ticket_type_id, OLD.ticket_price_12h, OLD.ticket_price_24h)
     AND NEW.ticket_end_at IS NOT NULL AND (OLD.ticket_end_at IS NULL OR NEW.ticket_end_at = OLD.ticket_end_at)
     AND current_setting('yuzu.reopen', true) = 'on' THEN
    RETURN NEW;
  END IF;
  IF OLD.status <> 'open' THEN
    RAISE EXCEPTION '已离店或已撤销的来访不可修改' USING ERRCODE = 'P0001';
  END IF;
  -- 8.3.39：团队成员离场只在收银台办离场的事务里写，门票同时计到离场那一刻（写一次）。
  -- 851（CX97）：反结账重结的门票计到的时间已经有了，不再改它，离场时刻就写成它
  IF OLD.team_left_at IS NULL AND NEW.team_left_at IS NOT NULL THEN
    IF current_setting('yuzu.team_leave', true) IS DISTINCT FROM 'on' OR NEW.ticket_end_at IS DISTINCT FROM NEW.team_left_at
       OR (OLD.ticket_end_at IS NOT NULL AND NEW.ticket_end_at IS DISTINCT FROM OLD.ticket_end_at) THEN
      RAISE EXCEPTION '团队成员离场只能在收银台办理' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.ticket_end_at IS DISTINCT FROM OLD.ticket_end_at THEN
    RAISE EXCEPTION '门票计到的时间只能在反结账时写入' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
