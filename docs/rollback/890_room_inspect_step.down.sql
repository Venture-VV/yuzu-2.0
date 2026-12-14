-- 回滚 890_room_inspect_step.sql（先回滚 989、891）：去掉「待查」与清房员这一套，回到 684 的样子（待清房派给查房员）。
-- 已经有待查的房间、设过清房员或有「查房完成」的房间事件时中止：先在房态里把待查的房点完「查房完成」、
-- 在审计日志与房态记录里导出留底，再手动处理。回滚以后代码也要回到 890 之前的版本。
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM space_room_states WHERE inspect_at IS NOT NULL) THEN
    RAISE EXCEPTION '还有待查的房间，回滚前请先在房态里点「查房完成」';
  END IF;
  IF EXISTS (SELECT 1 FROM room_inspectors WHERE duty <> 'inspect') OR EXISTS (SELECT 1 FROM room_inspector_saves WHERE duty <> 'inspect') THEN
    RAISE EXCEPTION '已经设过清房员，回滚前请先在审计日志里导出留底';
  END IF;
END $$;
-- 房间事件去掉 890 加的一种（有这种事件时中止）：从现在的表达式里拿掉 890 追加的那一段，别的迁移后来加的种类不动
DO $$
DECLARE expression text; stripped text;
BEGIN
  IF EXISTS (SELECT 1 FROM space_room_events WHERE kind = 'inspected') THEN
    RAISE EXCEPTION '已经有「查房完成」的房间事件，回滚前请先导出留底';
  END IF;
  SELECT pg_get_expr(conbin, conrelid) INTO expression FROM pg_constraint
   WHERE conrelid = 'space_room_events'::regclass AND conname = 'space_room_events_kind_check';
  stripped := replace(expression, ' OR (kind = ''inspected''::text)', '');
  IF stripped = expression THEN RAISE EXCEPTION '事件种类约束里找不到 890 加的那一段，请手动处理'; END IF;
  ALTER TABLE space_room_events DROP CONSTRAINT space_room_events_kind_check;
  EXECUTE format('ALTER TABLE space_room_events ADD CONSTRAINT space_room_events_kind_check CHECK %s', stripped);
END $$;
-- room_inspector_saves 只追加：删列不经过禁改触发器
ALTER TABLE room_inspector_saves DROP CONSTRAINT room_inspector_saves_duty_check;
ALTER TABLE room_inspector_saves DROP COLUMN duty;
CREATE UNIQUE INDEX room_inspectors_day_uq ON room_inspectors (store_id, business_date, staff_id) WHERE removed_at IS NULL;
DROP INDEX room_inspectors_day_duty_uq;
ALTER TABLE room_inspectors DROP CONSTRAINT room_inspectors_duty_check;
ALTER TABLE room_inspectors DROP COLUMN duty;
ALTER TABLE space_room_states DROP COLUMN inspect_at;
DELETE FROM schema_migrations WHERE version = '890_room_inspect_step.sql';
