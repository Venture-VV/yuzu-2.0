-- yuzu:no-transaction
-- 收货的自定义单位接 953：计量方式与录入单位的两条约束单独 VALIDATE（不在事务里跑：953 先提交；校验只拿 SHARE UPDATE EXCLUSIVE）。已做过的再跑一遍什么也不做。
-- 风险已知：只校验约束，不改数据（升级时旧行的计量方式只有 count / weight / 空，录入单位与换算都为空）。回滚：docs/rollback/954_receipt_measure_unit_validate.down.sql。
ALTER TABLE inv_doc_lines VALIDATE CONSTRAINT inv_doc_lines_measure_ck;
ALTER TABLE inv_doc_lines VALIDATE CONSTRAINT inv_doc_lines_measure_unit_ck;
