-- 回滚 851_team_leave_reopened.sql（反结账重结的团员也能团员结账，CX97）：来访保护函数换回 822 那一版。
-- 先停服务、先备份；只在回到上一版时执行。
-- 已经办过的不动：反结账重结以后办了团员离场的来访，离场时刻等于门票计到的时间（visits_team_left_check 照样满足），
-- 旧版照常当成「已离场、等团队一起结账」，主手牌最后一起结照常。回滚以后反结账重结的团员又办不了团员离场（旧版页面本来就拦）。
BEGIN;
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
  -- 8.3.39：团队成员离场只在收银台办离场的事务里写，门票同时计到离场那一刻（写一次）
  IF OLD.team_left_at IS NULL AND NEW.team_left_at IS NOT NULL THEN
    IF current_setting('yuzu.team_leave', true) IS DISTINCT FROM 'on' OR OLD.ticket_end_at IS NOT NULL OR NEW.ticket_end_at IS DISTINCT FROM NEW.team_left_at THEN
      RAISE EXCEPTION '团队成员离场只能在收银台办理' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.ticket_end_at IS DISTINCT FROM OLD.ticket_end_at THEN
    RAISE EXCEPTION '门票计到的时间只能在反结账时写入' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
DELETE FROM schema_migrations WHERE version = '851_team_leave_reopened.sql';
COMMIT;
