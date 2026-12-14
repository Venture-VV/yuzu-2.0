-- 回滚 684_room_inspectors.sql：删掉当天查房员表与「设查房员」的记录表（只追加，DROP 整张表不经过禁删触发器）。
-- 已经设过查房员时中止：先在审计日志里导出「房态中心 · 设查房员」留底，再手动处理。
-- 回滚以后，代码也要回到 684 之前的版本（待清房照旧派给有「客房打扫、维修」权限的当班服务员）。
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM room_inspectors) OR EXISTS (SELECT 1 FROM room_inspector_saves) THEN
    RAISE EXCEPTION '已经设过查房员，回滚前请先在审计日志里导出留底';
  END IF;
END $$;
DROP TABLE room_inspector_saves;
DROP TABLE room_inspectors;
DELETE FROM schema_migrations WHERE version = '684_room_inspectors.sql';
