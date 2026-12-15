-- 回滚 849，撤掉平板核对桌台历史用的索引，原有的开台、账单、已结和未结状态都保留。
DROP INDEX IF EXISTS table_sessions_table_closed_idx;
DELETE FROM schema_migrations WHERE version = '849_table_session_history.sql';
