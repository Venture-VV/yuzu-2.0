-- 技师预约挪到钟房（店主 2026-12-14《技师预约功能需求》，设计见 docs/TECH_1213.md 第 10 节，docs/PENDING_DECISIONS.md TB1–TB4）：
-- 预约技师的入口从前台「预约」挪到主导航「技师」组，由保健部钟房录入。店主定只给保健部负责人（TB2）：
-- 「技师预约」（booking.technician）进保健部负责人（wellness.lead）的建议权限，记一条配置日志（只追加）；保健部员工不加，要用在后台「岗位权限」里加。
-- 不加表、不加列、不改业务数据、不加操作编号类型。
-- 风险已知：只给一个岗位加一项建议权限（只多不少；已经有的——超级管理员在「岗位权限」里先加过的——不重复加、不重复记日志）。
-- 回滚：docs/rollback/976_tech_booking_wellness.down.sql。

INSERT INTO position_config_log (staff_id, action, position_key, detail)
SELECT NULL, 'suggestions', c.key, '{"added": ["booking.technician"], "removed": [], "note": "技师预约挪到钟房，给保健部负责人（店主 2026-12-14 技师预约需求，迁移 976）"}'::jsonb
FROM position_catalog c
WHERE c.key = 'wellness.lead'
  AND NOT EXISTS (SELECT 1 FROM position_suggestions s WHERE s.position_key = c.key AND s.permission = 'booking.technician');

INSERT INTO position_suggestions (position_key, permission)
SELECT c.key, 'booking.technician' FROM position_catalog c WHERE c.key = 'wellness.lead'
ON CONFLICT DO NOTHING;
