-- yuzu:no-transaction
-- 1079_emenu_variant_layout.sql 放宽的版式约束的校验：升级前的页都是 11 种或 grid_ 自定义版式，照旧满足。
-- 风险已知：只核对约束，页是几百行以内。
-- 回滚：docs/rollback/1080_emenu_variant_layout_validate.down.sql。

ALTER TABLE emenu_pages VALIDATE CONSTRAINT emenu_pages_layout_check;
