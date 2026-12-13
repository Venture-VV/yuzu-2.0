-- 回滚 949_dish_active_align.sql：升级时对齐停用的价目表条目（改价留痕里原因是「升级对齐：菜品管理里已下架（菜品理顺第 4a 批）」的那几项），
-- 对齐以后没再改过的（版本号还是对齐后的那一个）开回来、版本号加一。改价留痕只追加，对齐那几条留着不删。
UPDATE price_catalog_entries e SET active = true, version = e.version + 1
FROM price_catalog_changes c
WHERE c.entry_id = e.id AND c.action = 'deactivate' AND c.reason = '升级对齐：菜品管理里已下架（菜品理顺第 4a 批）'
  AND NOT e.active AND e.deleted_at IS NULL AND e.version = (c.after ->> 'version')::int;
DELETE FROM schema_migrations WHERE version = '949_dish_active_align.sql';
