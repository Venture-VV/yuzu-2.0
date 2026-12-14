-- 回滚 682_team_leave_round_off.sql：删掉团员结账抹零的那一列（连同它的 CHECK）。
-- 还押着、记了抹零的团员预付时中止：那几个团最后结账时要靠它把零头算进自动抹零，删了主手牌会多付；请先让这几个团一起结完账再回滚。
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM tag_deposits WHERE status = 'held' AND round_off > 0) THEN
    RAISE EXCEPTION '还有押着、记了团员结账抹零的预付，回滚前请先让这几个团一起结完账';
  END IF;
END $$;
ALTER TABLE tag_deposits DROP COLUMN round_off;
DELETE FROM schema_migrations WHERE version = '682_team_leave_round_off.sql';
