-- yuzu:no-transaction
-- 706_emenu_grid_layout.sql 放宽的版式约束的校验：升级前的页都是 11 种里的一种，照旧满足。
-- 风险已知：只核对约束，页是几百行以内。
-- 回滚：docs/rollback/707_emenu_grid_layout_validate.down.sql。

ALTER TABLE emenu_pages VALIDATE CONSTRAINT emenu_pages_layout_check;
