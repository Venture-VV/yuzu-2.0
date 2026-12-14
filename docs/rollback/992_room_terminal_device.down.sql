-- 回滚 992_room_terminal_device.sql：去掉设备钥匙那一列与它的索引、约束，「一个账号同时只绑一间」的索引改回管全部在用的行。
-- 已经有按设备绑的行（device_hash 不为空，不论在用还是已解绑）时中止：回滚以后旧代码会把它们当成按账号绑的，一个终端号绑了好几间就建不起原来的索引；
-- 先在后台「技师 → 包房终端」里把按设备绑的都解绑、导出留底，再手动删掉这些行（room_terminal_requests、room_service_calls、
-- technician_session_pauses 引用了的行不能删，只能连同那些记录一起导出后手动处理）。
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM room_terminals WHERE device_hash IS NOT NULL) THEN
    RAISE EXCEPTION '已经有按设备绑的包房终端（room_terminals.device_hash 不为空），回滚前请先解绑、导出留底并手动处理这些行';
  END IF;
END $$;
DROP INDEX room_terminals_device_active_uq;
CREATE UNIQUE INDEX room_terminals_staff_active_uq ON room_terminals (staff_id) WHERE active;
DROP INDEX room_terminals_staff_legacy_uq;
ALTER TABLE room_terminals DROP CONSTRAINT room_terminals_device_hash_check;
ALTER TABLE room_terminals DROP COLUMN device_hash;
COMMENT ON TABLE room_terminals IS '包房技师终端：设备账号（岗位 room_terminal）绑哪一间技师房；解绑只把 active 改成 false（历史留着）。没有金额列';
COMMENT ON COLUMN room_terminals.staff_id IS NULL;
COMMENT ON COLUMN room_terminals.created_by IS NULL;
DELETE FROM schema_migrations WHERE version = '992_room_terminal_device.sql';
