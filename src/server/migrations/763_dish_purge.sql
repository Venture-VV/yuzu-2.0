-- 一次清掉「已删除的菜」（店主 2026-12-16：「这个菜品的已删除的信息，我想在系统层面全部删掉」「暂时工作，不是让你永久这么做」
-- 「不要搞得很复杂，就是帮我把删除清理掉就完事了」；docs/PENDING_DECISIONS.md LS17）。
--   升级时（每个库只跑这一次）把这时候菜品管理底下「已删除的菜」里的每一道记上「已清理」：哪里都不列（「已删除的菜」也没有），
--   不能恢复、不能再上架；以前的账单、报表、交班照旧显示当时的名称与价格。不真删行（老账单、改动记录指着它们）。
--   以后删的菜照旧进「已删除的菜」、能恢复（LS6 不变）。
--   清理了的一定是删除了、下架的（CHECK）：任何一条路径把它恢复（清掉 dish_deleted_at）或重新上架（196 的触发器会清掉删除标记）都被拦住。
-- CHECK 先 NOT VALID，764 再 VALIDATE。每道清掉的菜记一条审计 dishes_purged（照 918）。不加操作编号类型。
-- 风险已知：只给已经删除了的菜（删除了的一定是下架的，196 的 CHECK）记上清理时刻，别的列、别的行都不动；回滚去掉这一列，这些菜回到「已删除的菜」。
-- 回滚：先 docs/rollback/764_dish_purge_validate.down.sql，再 docs/rollback/763_dish_purge.down.sql。

ALTER TABLE service_items ADD COLUMN dish_purged_at timestamptz;
ALTER TABLE service_items ADD CONSTRAINT service_items_dish_purged_off CHECK (dish_purged_at IS NULL OR (dish_deleted_at IS NOT NULL AND NOT active)) NOT VALID;
COMMENT ON COLUMN service_items.dish_purged_at IS '已清理的时刻（店主 2026-12-16 LS17，升级 763 一次清掉当时「已删除的菜」）：哪里都不列、不能恢复、不能再上架；以前的账单、报表照旧';

-- 风险已知：只改删除了的菜（挂了出品档口、不要技师）这一列，与上面的说明一致
UPDATE service_items SET dish_purged_at = now()
WHERE station_id IS NOT NULL AND NOT technician_required AND dish_deleted_at IS NOT NULL;

INSERT INTO audit_logs (staff_id, action, target_type, target_id, detail, store_id)
SELECT NULL, 'dishes_purged', 'item', i.id::text, jsonb_build_object('name', i.name, 'migration', '763_dish_purge.sql'), 1
FROM service_items i WHERE i.dish_purged_at IS NOT NULL ORDER BY i.id;
