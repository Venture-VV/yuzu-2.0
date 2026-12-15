-- 回滚 919_table_tag_sessions.sql（电子菜单第 E3 批第三步「平板手牌开台」）。
-- 先撤掉还开着的手牌开台（桌台账单本来就没有菜），再删列、换回两种开台类型。只在确认要退回 919 之前的版本时执行。
UPDATE bills SET status = 'cancelled', closed_at = now()
 WHERE id IN (SELECT bill_id FROM table_sessions WHERE kind = 'tag' AND status = 'open');
UPDATE table_sessions SET status = 'cancelled', closed_at = now(), close_reason = '回滚 919：平板手牌开台撤台'
 WHERE kind = 'tag' AND status = 'open';
-- 防改触发器管着 kind：手牌开台的行留着（都已结束），类型约束照旧认 tag，只是代码不再开新的
ALTER TABLE table_sessions DROP CONSTRAINT table_sessions_tag_visit_check;
ALTER TABLE table_sessions DROP CONSTRAINT table_sessions_visit_id_fkey;
DROP INDEX IF EXISTS table_sessions_open_tag_uq;
DROP INDEX IF EXISTS table_sessions_visit_idx;
ALTER TABLE table_sessions DROP COLUMN visit_id;
ALTER TABLE table_sessions DROP CONSTRAINT table_sessions_kind_check;
ALTER TABLE table_sessions ADD CONSTRAINT table_sessions_kind_check CHECK (kind IN ('regular', 'buffet', 'tag')) NOT VALID;
