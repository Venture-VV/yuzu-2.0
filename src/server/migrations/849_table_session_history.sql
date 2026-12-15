-- yuzu:no-transaction
-- 平板自助桌（#332，docs/DINING_BUFFET_ROOM.md 第 3 批）：核对换客与补单时只查这张桌，避免持桌锁扫全店历史。
-- 风险已知：只重建本次索引，先清掉中断可能留下的无效索引。没有更改开台和账单，建索引期间仍可下单。
-- 回滚见 docs/rollback/849_table_session_history.down.sql。
DROP INDEX CONCURRENTLY IF EXISTS table_sessions_table_closed_idx;
CREATE INDEX CONCURRENTLY table_sessions_table_closed_idx ON table_sessions (table_id, closed_at) INCLUDE (id);
