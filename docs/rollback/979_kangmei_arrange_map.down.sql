-- 回滚 979_kangmei_arrange_map.sql：康美部负责人、康美部员工、总经办的建议权限去掉 979 加上的「项目安排」「看平面图」（配置日志只追加，记一条去掉的）。
-- 只撤迁移 979 自己加的：照 979 那一条配置日志里 added 写的去掉；超级管理员在 979 以前就在「岗位权限」里加过的（不在 added 里）不动。
-- 入口、接口的放宽在代码里，回到上一版本就收回；这里不用管。先停服务、先备份。

WITH added AS (
  SELECT l.position_key, a.permission
  FROM position_config_log l CROSS JOIN LATERAL jsonb_array_elements_text(l.detail->'added') AS a (permission)
  WHERE l.action = 'suggestions' AND l.position_key IN ('kangmei.lead', 'kangmei.staff', 'gmo')
    AND l.detail->>'note' = '康美部用项目安排与平面图（店主 2026-12-15，迁移 979）'
    AND a.permission IN ('room.arrange', 'room.map')
),
gone AS (
  SELECT s.position_key, s.permission FROM position_suggestions s JOIN added USING (position_key, permission)
)
INSERT INTO position_config_log (staff_id, action, position_key, detail)
SELECT NULL, 'suggestions', g.position_key,
  jsonb_build_object('added', '[]'::jsonb, 'removed', jsonb_agg(g.permission ORDER BY g.permission), 'note', '回滚迁移 979')
FROM gone g GROUP BY g.position_key ORDER BY g.position_key;

DELETE FROM position_suggestions s
USING position_config_log l CROSS JOIN LATERAL jsonb_array_elements_text(l.detail->'added') AS a (permission)
WHERE l.action = 'suggestions' AND l.position_key = s.position_key AND a.permission = s.permission
  AND l.detail->>'note' = '康美部用项目安排与平面图（店主 2026-12-15，迁移 979）'
  AND s.permission IN ('room.arrange', 'room.map');

DELETE FROM schema_migrations WHERE version = '979_kangmei_arrange_map.sql';
