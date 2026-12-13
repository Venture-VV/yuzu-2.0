-- 回滚 948_dish_import_permission.sql：两个岗位的建议权限去掉「导入菜品表」（配置日志只追加，记一条去掉的）。
-- 个人微调里单独给过的（staff.permission_adjust）不动：代码回退以后那一项不认识、不起作用。
INSERT INTO position_config_log (staff_id, action, position_key, detail)
SELECT NULL, 'suggestions', s.position_key, '{"added": [], "removed": ["dish.import"], "note": "回滚迁移 948"}'::jsonb
FROM position_suggestions s WHERE s.permission = 'dish.import' AND s.position_key IN ('kitchen.lead', 'gmo')
ORDER BY s.position_key;
DELETE FROM position_suggestions WHERE permission = 'dish.import' AND position_key IN ('kitchen.lead', 'gmo');
DELETE FROM schema_migrations WHERE version = '948_dish_import_permission.sql';
