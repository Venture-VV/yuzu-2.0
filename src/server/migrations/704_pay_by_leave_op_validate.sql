-- yuzu:no-transaction
-- 接 703（代付离场）：「操作编号」与「确认作废」的类型约束单独 VALIDATE（不在事务里跑：703 先提交；校验只拿 SHARE UPDATE EXCLUSIVE）。已做过的再跑一遍什么也不做。
-- 风险已知：只校验约束，不改数据；703 只是在原表达式上多 OR 一个类型，已有的行照样满足。回滚：docs/rollback/704_pay_by_leave_op_validate.down.sql。
ALTER TABLE idempotency_keys VALIDATE CONSTRAINT idempotency_keys_op_type_check;
ALTER TABLE op_fences VALIDATE CONSTRAINT op_fences_op_type_check;
