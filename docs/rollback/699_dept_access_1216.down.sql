-- 回滚 699_dept_access_1216.sql：照 699 那几条配置日志（note 相同）撤回——699 加上的去掉、699 去掉的加回（配置日志只追加，每个岗位记一条回滚）；
-- 再删掉库管（finance.keeper）这个岗位与它的建议权限。之后接着回滚 698、697。
-- 只撤迁移 699 自己改的：699 以前超级管理员在「岗位权限」里先加过的不在 added 里，不动；699 以前就没有的不在 removed 里，不加。
-- 有账号用着库管、或库管的建议权限在后台改过（有变更记录，1112 入库价格自己记的不算）就中止：先在后台「员工账号」里把人改到别的岗位。
-- 「泡池」接口、页面准入的改动在代码里，回到上一版本就收回；这里不用管。先停服务、先备份。

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM staff WHERE position = 'finance.keeper') THEN
    RAISE EXCEPTION '有账号用着库管（finance.keeper），先在后台改到别的岗位再回滚';
  END IF;
  IF EXISTS (SELECT 1 FROM position_config_log WHERE position_key = 'finance.keeper' AND coalesce(detail->>'note', '') NOT LIKE '%迁移 1112%') THEN
    RAISE EXCEPTION '库管岗位的建议权限改过（有变更记录），不能整个删掉';
  END IF;
  IF to_regclass('academy_assignments') IS NOT NULL AND EXISTS (SELECT 1 FROM academy_assignments WHERE position_key = 'finance.keeper') THEN
    RAISE EXCEPTION '带教学习有指派给库管岗位的，先改掉再回滚';
  END IF;
END $$;

WITH changed AS (
  SELECT l.position_key, a.permission, 'added' AS was
  FROM position_config_log l CROSS JOIN LATERAL jsonb_array_elements_text(l.detail->'added') AS a (permission)
  WHERE l.action = 'suggestions' AND l.detail->>'note' = '本部门小仓、泡池、库管归财务部、外联部只做采购（店主 2026-12-16，迁移 699）'
  UNION
  SELECT l.position_key, r.permission, 'removed'
  FROM position_config_log l CROSS JOIN LATERAL jsonb_array_elements_text(l.detail->'removed') AS r (permission)
  WHERE l.action = 'suggestions' AND l.detail->>'note' = '本部门小仓、泡池、库管归财务部、外联部只做采购（店主 2026-12-16，迁移 699）'
),
undo AS (
  SELECT c.position_key, c.permission, c.was
  FROM changed c
  WHERE (c.was = 'added') = EXISTS (SELECT 1 FROM position_suggestions s WHERE s.position_key = c.position_key AND s.permission = c.permission)
)
INSERT INTO position_config_log (staff_id, action, position_key, detail)
SELECT NULL, 'suggestions', u.position_key,
  jsonb_build_object(
    'added', coalesce(jsonb_agg(u.permission ORDER BY u.permission) FILTER (WHERE u.was = 'removed'), '[]'::jsonb),
    'removed', coalesce(jsonb_agg(u.permission ORDER BY u.permission) FILTER (WHERE u.was = 'added'), '[]'::jsonb),
    'note', '回滚迁移 699')
FROM undo u
GROUP BY u.position_key
ORDER BY u.position_key COLLATE "C";

DELETE FROM position_suggestions s
USING position_config_log l CROSS JOIN LATERAL jsonb_array_elements_text(l.detail->'added') AS a (permission)
WHERE l.action = 'suggestions' AND l.detail->>'note' = '本部门小仓、泡池、库管归财务部、外联部只做采购（店主 2026-12-16，迁移 699）'
  AND s.position_key = l.position_key AND s.permission = a.permission;

INSERT INTO position_suggestions (position_key, permission)
SELECT l.position_key, r.permission
FROM position_config_log l CROSS JOIN LATERAL jsonb_array_elements_text(l.detail->'removed') AS r (permission)
WHERE l.action = 'suggestions' AND l.detail->>'note' = '本部门小仓、泡池、库管归财务部、外联部只做采购（店主 2026-12-16，迁移 699）'
ON CONFLICT DO NOTHING;

DELETE FROM position_suggestions WHERE position_key = 'finance.keeper';
DELETE FROM position_catalog WHERE key = 'finance.keeper';

DELETE FROM schema_migrations WHERE version = '699_dept_access_1216.sql';
