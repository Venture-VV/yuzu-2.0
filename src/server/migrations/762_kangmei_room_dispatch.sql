-- 康美部在康美养生退房、换房（店主 2026-12-16：「康美部的员工也需要开启退房、换房等操作权限，这些岗位权限你上一次没有给我弄好」。
-- 设计见 docs/CRM_ROOM_FLOW.md 第 60 节，docs/PENDING_DECISIONS.md RF111 起）：
-- 新权限「房间调度：退房、换房」（room.dispatch）进康美部负责人、康美部员工的建议权限；总经办的默认是除账号与基础数据外各列全部
-- （positions.ts 的 gmoDefaults），这一项在「业务录入」一列，一并加上。每个岗位记一条配置日志（只追加）。
-- 不加表、不加列、不改业务数据、不加操作编号类型（退房、换房照旧是 space_dispatch）。
-- 只依赖 201 的岗位表（position_catalog、position_suggestions、position_config_log）；号用 760–769（8.2.30 收银合并，早已合并）里一直没用的 762，
-- 新库排在 777、883、968、979 这些动建议权限的迁移前面，它们都只增删点名的几项，不动这一项。
-- 风险已知：只给三个岗位各加一项建议权限（只多不少；已经有的——超级管理员在「岗位权限」里先加过的——不重复加，已有的不记日志）。
-- 回滚：docs/rollback/762_kangmei_room_dispatch.down.sql。

INSERT INTO position_config_log (staff_id, action, position_key, detail)
SELECT NULL, 'suggestions', c.key,
  jsonb_build_object('added', '["room.dispatch"]'::jsonb, 'removed', '[]'::jsonb, 'note', '康美部在康美养生退房、换房（店主 2026-12-16，迁移 762）')
FROM position_catalog c
WHERE c.key IN ('kangmei.lead', 'kangmei.staff', 'gmo')
  AND NOT EXISTS (SELECT 1 FROM position_suggestions s WHERE s.position_key = c.key AND s.permission = 'room.dispatch')
ORDER BY c.key;

INSERT INTO position_suggestions (position_key, permission)
SELECT c.key, 'room.dispatch'
FROM position_catalog c
WHERE c.key IN ('kangmei.lead', 'kangmei.staff', 'gmo')
ON CONFLICT DO NOTHING;
