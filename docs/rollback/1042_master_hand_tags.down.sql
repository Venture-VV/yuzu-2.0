-- 回滚 1042_master_hand_tags.sql：已有万能卡主档或独立操作日志数据时拒绝自动回滚。
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM master_tag_logs LIMIT 1)
     OR EXISTS (SELECT 1 FROM master_hand_tags LIMIT 1) THEN
    RAISE EXCEPTION '已有万能卡手牌或独立操作日志数据，拒绝自动回滚 1042_master_hand_tags.sql';
  END IF;
END $$;

DROP TABLE IF EXISTS master_tag_logs;
DROP TABLE IF EXISTS master_hand_tags;
DELETE FROM schema_migrations WHERE version = '1042_master_hand_tags.sql';
