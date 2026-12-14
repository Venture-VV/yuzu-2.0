-- 回滚 989_room_clean_task_kind.sql：指派不再分打扫与查房。已经有查房的指派时中止：先在房态记录里导出留底，再手动处理。
-- 回滚以后接着回滚 891、890，代码也要回到 890 之前的版本。
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM room_clean_tasks WHERE kind <> 'clean') THEN
    RAISE EXCEPTION '已经有查房的指派，回滚前请先导出留底';
  END IF;
END $$;
ALTER TABLE room_clean_tasks DROP CONSTRAINT room_clean_tasks_kind_check;
ALTER TABLE room_clean_tasks DROP COLUMN kind;
COMMENT ON COLUMN room_clean_tasks.dirty_since IS '这间房从什么时候起待清（分配时看到的那一次；房间清洁完成、又待清是新的一次）';
DELETE FROM schema_migrations WHERE version = '989_room_clean_task_kind.sql';
