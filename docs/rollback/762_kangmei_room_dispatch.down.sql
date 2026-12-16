-- 回滚 762_kangmei_room_dispatch.sql：康美部负责人、康美部员工、总经办的建议权限去掉 762 加上的「房间调度：退房、换房」（配置日志只追加，记一条去掉的）。
-- 只撤迁移 762 自己加的：照 762 那一条配置日志里 added 写的去掉；超级管理员在 762 以前就在「岗位权限」里加过的（没有 762 的日志）不动。
-- 接口、页面的放宽在代码里，回到上一版本就收回；这里不用管。先停服务、先备份。

WITH gone AS (
  SELECT s.position_key FROM position_suggestions s
  WHERE s.permission = 'room.dispatch'
    AND EXISTS (
      SELECT 1 FROM position_config_log l
      WHERE l.action = 'suggestions' AND l.position_key = s.position_key
        AND l.detail->>'note' = '康美部在康美养生退房、换房（店主 2026-12-16，迁移 762）'
        AND l.detail->'added' ? 'room.dispatch')
)
INSERT INTO position_config_log (staff_id, action, position_key, detail)
SELECT NULL, 'suggestions', g.position_key, jsonb_build_object('added', '[]'::jsonb, 'removed', '["room.dispatch"]'::jsonb, 'note', '回滚迁移 762')
FROM gone g ORDER BY g.position_key;

DELETE FROM position_suggestions s
WHERE s.permission = 'room.dispatch'
  AND EXISTS (
    SELECT 1 FROM position_config_log l
    WHERE l.action = 'suggestions' AND l.position_key = s.position_key
      AND l.detail->>'note' = '康美部在康美养生退房、换房（店主 2026-12-16，迁移 762）'
      AND l.detail->'added' ? 'room.dispatch');

DELETE FROM schema_migrations WHERE version = '762_kangmei_room_dispatch.sql';
