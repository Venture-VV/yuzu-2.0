-- yuzu:no-transaction
-- 房态加「待查」（店主 2026-12-14，docs/CRM_ROOM_FLOW.md 第 50 节，与 890_room_inspect_step.sql 一组）：指派分打扫与查房。
--   room_clean_tasks.kind：clean 打扫待清的房（派给清房员，清洁完成时完成）/ inspect 查待查的房（派给查房员，查房完成时完成）。
--   默认 clean——现有的指派都是待清房的。一间房同时只有一条在做的（原来的部分唯一索引不变：一间房不会同时待清又待查）。
-- 这张表是 985 建的，按文件名排在 890 后面，所以单放在 985 之后空着的 989；不在事务里逐句跑，每句都能重跑（加列 IF NOT EXISTS，约束先删后加）。
-- 风险已知：加的 NOT NULL 列带常量默认值（不重写表，现有行读到 clean，就是它们原来的含义）；CHECK 先 NOT VALID 再 VALIDATE，现有行都是默认值，校验不会失败。
-- 回滚：docs/rollback/989_room_clean_task_kind.down.sql（再回滚 891、890）。

ALTER TABLE room_clean_tasks ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'clean';
ALTER TABLE room_clean_tasks DROP CONSTRAINT IF EXISTS room_clean_tasks_kind_check;
ALTER TABLE room_clean_tasks ADD CONSTRAINT room_clean_tasks_kind_check CHECK (kind IN ('clean', 'inspect')) NOT VALID;
ALTER TABLE room_clean_tasks VALIDATE CONSTRAINT room_clean_tasks_kind_check;
COMMENT ON COLUMN room_clean_tasks.kind IS 'clean 打扫待清的房（派给清房员，清洁完成时完成）/ inspect 查待查的房（派给查房员，查房完成时完成）';
COMMENT ON COLUMN room_clean_tasks.dirty_since IS '打扫：这间房从什么时候起待清；查房：从什么时候起待查（清洁完成的那一刻）。分配时看到的那一次';
