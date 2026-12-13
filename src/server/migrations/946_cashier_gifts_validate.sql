-- yuzu:no-transaction
-- 接 945（按摩礼遇与水吧赠饮）：单独校验那条约束（不在事务里跑：945 先提交；945 只放宽了约束，已有的行都满足，校验不会失败）。
-- 已做过的再跑一遍什么也不做。风险已知：只校验约束，不改数据。回滚：docs/rollback/946_cashier_gifts_validate.down.sql。
ALTER TABLE bill_line_discounts VALIDATE CONSTRAINT bill_line_discounts_rule_check;
