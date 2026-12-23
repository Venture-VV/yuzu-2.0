-- 回滚 1089_desk_conflict_daily.sql（防并发每周冲突统计）。先停服务、先备份。
-- 只有统计次数，删掉不影响账、单据与任何核对。
DROP TABLE IF EXISTS desk_conflict_daily;
DELETE FROM schema_migrations WHERE version = '1089_desk_conflict_daily.sql';
