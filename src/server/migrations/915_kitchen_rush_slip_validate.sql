-- yuzu:no-transaction
-- 菜品 SKU 表第 2 批 2c 接 914：单独 VALIDATE 加了 rush 的厨房单种类约束（914 那一批先提交、放掉强锁）。已做过的再跑一遍什么也不做。
-- 风险已知：只校验，不改数据。回滚：docs/rollback/915_kitchen_rush_slip_validate.down.sql。
ALTER TABLE kitchen_tickets VALIDATE CONSTRAINT kitchen_tickets_kind_check;
