-- 回滚 976_tech_booking_wellness.sql：保健部负责人的建议权限去掉「技师预约」（配置日志只追加，记一条去掉的）。
-- 只撤迁移 976 自己加的：保健部负责人这一项是 976 加上的（配置日志里有 976 那一条）才去掉；超级管理员在 976 以前就在「岗位权限」里加过的不动。
-- 入口的挪动在前端，回到上一版本就回到前台「预约」下面；这里不用管。
WITH added AS (
  SELECT 1 FROM position_config_log
  WHERE position_key = 'wellness.lead' AND action = 'suggestions' AND detail->>'note' LIKE '%技师预约需求，迁移 976）'
)
INSERT INTO position_config_log (staff_id, action, position_key, detail)
SELECT NULL, 'suggestions', s.position_key, '{"added": [], "removed": ["booking.technician"], "note": "回滚迁移 976"}'::jsonb
FROM position_suggestions s
WHERE s.position_key = 'wellness.lead' AND s.permission = 'booking.technician' AND EXISTS (SELECT 1 FROM added);
DELETE FROM position_suggestions s
WHERE s.position_key = 'wellness.lead' AND s.permission = 'booking.technician'
  AND EXISTS (SELECT 1 FROM position_config_log l WHERE l.position_key = 'wellness.lead' AND l.action = 'suggestions' AND l.detail->>'note' LIKE '%技师预约需求，迁移 976）');
DELETE FROM schema_migrations WHERE version = '976_tech_booking_wellness.sql';
