-- yuzu:no-transaction
-- 763_dish_purge.sql 的 CHECK 校验（清理的只有删除了的菜，删除了的一定是下架的，校验不会失败）。
-- 风险已知：763 只给删除了的菜记清理时刻，196 的 CHECK 保证它们是下架的。
-- 回滚：docs/rollback/764_dish_purge_validate.down.sql。

ALTER TABLE service_items VALIDATE CONSTRAINT service_items_dish_purged_off;
