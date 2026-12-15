-- 康美部用「项目安排」与平面图（店主 2026-12-15：「康美部员工应该需要这个板块」「康美部需要有访问平面图的权限」；店主选「只开项目安排」，
-- 康美养生房态页照旧只看房态与手牌号，FT-13 不变。设计见 docs/CRM_ROOM_FLOW.md 第 54 节，docs/PENDING_DECISIONS.md RF81 起）：
-- 两项新权限「项目安排」（room.arrange）、「看平面图」（room.map）进康美部负责人、康美部员工的建议权限；总经办的默认是除账号与基础数据外各列全部
-- （positions.ts 的 gmoDefaults），两项都在「业务录入」一列，一并加上。每个岗位记一条配置日志（只追加）。
-- 不加表、不加列、不改业务数据、不加操作编号类型。
-- 风险已知：只给三个岗位各加两项建议权限（只多不少；已经有的——超级管理员在「岗位权限」里先加过的——不重复加，两项都已有的不记日志）。
-- 回滚：docs/rollback/979_kangmei_arrange_map.down.sql。

INSERT INTO position_config_log (staff_id, action, position_key, detail)
SELECT NULL, 'suggestions', c.key,
  jsonb_build_object(
    'added', to_jsonb(ARRAY(SELECT p FROM unnest(ARRAY['room.arrange', 'room.map']) AS p
      WHERE NOT EXISTS (SELECT 1 FROM position_suggestions s WHERE s.position_key = c.key AND s.permission = p) ORDER BY p)),
    'removed', '[]'::jsonb,
    'note', '康美部用项目安排与平面图（店主 2026-12-15，迁移 979）')
FROM position_catalog c
WHERE c.key IN ('kangmei.lead', 'kangmei.staff', 'gmo')
  AND EXISTS (SELECT 1 FROM unnest(ARRAY['room.arrange', 'room.map']) AS p
    WHERE NOT EXISTS (SELECT 1 FROM position_suggestions s WHERE s.position_key = c.key AND s.permission = p))
ORDER BY c.key;

INSERT INTO position_suggestions (position_key, permission)
SELECT c.key, p.permission
FROM position_catalog c CROSS JOIN (VALUES ('room.arrange'), ('room.map')) AS p (permission)
WHERE c.key IN ('kangmei.lead', 'kangmei.staff', 'gmo')
ON CONFLICT DO NOTHING;
