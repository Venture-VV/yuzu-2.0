-- 菜品理顺第 4b 批（店主 2026-12-13 LS2，设计见 docs/DISH_UNIFY.md 第 6 节「做成的样子·第 4b 批」）：新权限「导入菜品表」（dish.import）——
--   全品类价目表里只看得到、只导得了零点菜品那一张；草稿里只改了零点菜品时能确认生效、放弃。店主原话：「出品部负责人及以上岗位有权限更改，
--   这个功能也可以单独配置给某一个人」：旧岗位默认店主、店总；新岗位进出品部负责人与总经办的建议权限（总裁本来全有），各记一条配置日志
--   （只追加）；给某一个人用员工档案里的个人微调（已有）。
-- 不建表、不改表结构。
-- 风险已知：建议权限只给两个岗位各加一项（只多不少，已有的不重复加、不重复记日志）。
-- 回滚：docs/rollback/948_dish_import_permission.down.sql。

INSERT INTO position_config_log (staff_id, action, position_key, detail)
SELECT NULL, 'suggestions', c.key, '{"added": ["dish.import"], "removed": [], "note": "导入菜品表（店主 2026-12-13 菜品理顺 LS2，迁移 948）"}'::jsonb
FROM position_catalog c
WHERE c.key IN ('kitchen.lead', 'gmo')
  AND NOT EXISTS (SELECT 1 FROM position_suggestions s WHERE s.position_key = c.key AND s.permission = 'dish.import')
ORDER BY c.key;

INSERT INTO position_suggestions (position_key, permission)
SELECT c.key, 'dish.import' FROM position_catalog c WHERE c.key IN ('kitchen.lead', 'gmo')
ON CONFLICT DO NOTHING;
