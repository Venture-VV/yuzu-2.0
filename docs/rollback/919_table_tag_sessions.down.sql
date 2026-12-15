-- 回滚 919_table_tag_sessions.sql（电子菜单第 E3 批第三步「平板手牌开台」）。只在确认要退回 919 之前的版本时执行。
-- 先撤掉还开着的手牌开台（桌台账单本来就没有菜），再换回两种开台类型。
-- 防改触发器不让改开台类型：已经有过手牌开台（kind = tag，都已结束）的库，类型约束换回两种时不校验旧行（NOT VALID，新写入照样只认两种）。
-- 有手牌历史时，原列改名保留。重升用带 #641 修复的 migrate 命令，别单独重放 919 文件。
-- 早期回滚脚本已经丢掉的关联不能从桌号推算。须先从可靠的回滚前记录逐笔核实。
BEGIN;
LOCK TABLE table_sessions IN ACCESS EXCLUSIVE MODE;
UPDATE bills SET status = 'cancelled', closed_at = now()
 WHERE id IN (SELECT bill_id FROM table_sessions WHERE kind = 'tag' AND status = 'open');
UPDATE table_sessions SET status = 'cancelled', closed_at = now(), close_reason = '回滚 919：平板手牌开台撤台'
 WHERE kind = 'tag' AND status = 'open';
ALTER TABLE table_sessions DROP CONSTRAINT table_sessions_tag_visit_check;
ALTER TABLE table_sessions DROP CONSTRAINT table_sessions_visit_id_fkey;
DROP INDEX IF EXISTS table_sessions_open_tag_uq;
DROP INDEX IF EXISTS table_sessions_visit_idx;
ALTER TABLE table_sessions DROP CONSTRAINT table_sessions_kind_check;
ALTER TABLE table_sessions ADD CONSTRAINT table_sessions_kind_check CHECK (kind IN ('regular', 'buffet')) NOT VALID;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM table_sessions WHERE kind = 'tag') THEN
    -- 保留同一行的来访编号，不改开台类型，不触碰已结束的行。
    ALTER TABLE table_sessions RENAME COLUMN visit_id TO visit_id_919;
    COMMENT ON COLUMN table_sessions.visit_id_919 IS '回滚 919 保留的原来访，重升时恢复原列名';
  ELSE
    ALTER TABLE table_sessions DROP COLUMN visit_id;
    ALTER TABLE table_sessions VALIDATE CONSTRAINT table_sessions_kind_check;
  END IF;
END $$;
COMMENT ON COLUMN table_sessions.kind IS '收费台 regular / 自助桌 buffet：开台时按桌所在区域是不是自助餐区定，之后不变；自助桌的菜同一笔里自动折成 0，清台时结束、不进收银';
DELETE FROM schema_migrations WHERE version = '919_table_tag_sessions.sql';
COMMIT;
