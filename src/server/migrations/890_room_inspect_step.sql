-- 房态加「待查」、清房员与查房员两套（店主 2026-12-14，设计见 docs/CRM_ROOM_FLOW.md 第 50 节、docs/PENDING_DECISIONS.md RF65–RF70）：
--   流程改成 待清 →（清洁完成）→ 待查 →（查房完成）→ 空闲；待清的派给当天的「清房员」，待查的派给当天的「查房员」，
--   两套一样的逻辑（当天名单、手动指派、一键按床位均分）。房态中心规则「清洁完成以后要查房」关掉时清洁完成照旧直接空闲。
--   ① space_room_states.inspect_at：清洁完成、等查房的那一刻（可空）。有值、又没再用过（不待清）的房间是「待查」；查房完成清掉。
--   ② room_inspectors、room_inspector_saves 加 duty：clean 清房员 / inspect 查房员。默认 inspect——684 以来设的都是查房员。
--      同一天同一人只有一条在用的部分唯一索引换成按 duty 分（同一个人可以同时是清房员和查房员）。
--   ③ 房间事件多一种：inspected 查房完成（在当时的约束上追加，不照旧名单重建；与 985 追加的那几种谁先跑都一样）。
--      要排在 830 之后：830 是照固定名单重建这条约束的，排在它前面追加的会在新库上被它冲掉（所以没用紧接着 685 的 686）。
--   指派 room_clean_tasks 分打扫与查房的 kind 列在 989_room_clean_task_kind.sql：那张表是 985 建的，按文件名排在这一份后面。
-- 只依赖 684 的两张名单表与 830 重建的房间事件种类约束。不加操作编号类型、不动「确认作废」约束：查房完成与清洁完成一样走 space_state。
-- 风险已知：两张表加 NOT NULL 列都带常量默认值（PostgreSQL 11 起不重写表，现有行直接读到默认值，就是上面说的现有含义）；
--   room_inspector_saves 是只追加的表，加列不经过它的禁改触发器（触发器只拦 UPDATE、DELETE 行），已有的行不改。
--   名单的唯一索引先建新的（带 duty）再删旧的：现有的行在旧索引下不重复，加上同一个 duty 也不重复，建索引不会失败。
-- 回滚：先 docs/rollback/989_room_clean_task_kind.down.sql，再 docs/rollback/891_room_inspect_step_validate.down.sql，再 docs/rollback/890_room_inspect_step.down.sql。

-- ───────────── ① 待查 ─────────────
ALTER TABLE space_room_states ADD COLUMN inspect_at timestamptz;
COMMENT ON COLUMN space_room_states.inspect_at IS '清洁完成、等查房的那一刻（店主 2026-12-14，待清 → 待查 → 空闲）；有值且房间没再用过的是「待查」，查房完成清掉；规则关了的清洁完成不记';

-- ───────────── ② 清房员、查房员两套名单 ─────────────
ALTER TABLE room_inspectors ADD COLUMN duty text NOT NULL DEFAULT 'inspect';
ALTER TABLE room_inspectors ADD CONSTRAINT room_inspectors_duty_check CHECK (duty IN ('clean', 'inspect')) NOT VALID;
CREATE UNIQUE INDEX room_inspectors_day_duty_uq ON room_inspectors (store_id, business_date, duty, staff_id) WHERE removed_at IS NULL;
DROP INDEX room_inspectors_day_uq;
COMMENT ON COLUMN room_inspectors.duty IS 'clean 清房员（派待清的房去打扫）/ inspect 查房员（派待查的房去查）；684 以来设的都是查房员';

ALTER TABLE room_inspector_saves ADD COLUMN duty text NOT NULL DEFAULT 'inspect';
ALTER TABLE room_inspector_saves ADD CONSTRAINT room_inspector_saves_duty_check CHECK (duty IN ('clean', 'inspect')) NOT VALID;
COMMENT ON COLUMN room_inspector_saves.duty IS '这一次设的是哪一套：clean 清房员 / inspect 查房员';

-- ───────────── ③ 房间事件多一种 ─────────────
DO $$
DECLARE expression text;
BEGIN
  SELECT pg_get_expr(conbin, conrelid) INTO expression FROM pg_constraint
   WHERE conrelid = 'space_room_events'::regclass AND conname = 'space_room_events_kind_check';
  IF expression IS NULL THEN RAISE EXCEPTION '找不到 space_room_events 的事件种类约束'; END IF;
  ALTER TABLE space_room_events DROP CONSTRAINT space_room_events_kind_check;
  EXECUTE format('ALTER TABLE space_room_events ADD CONSTRAINT space_room_events_kind_check CHECK ((%s) OR kind IN (''inspected'')) NOT VALID', expression);
END $$;
