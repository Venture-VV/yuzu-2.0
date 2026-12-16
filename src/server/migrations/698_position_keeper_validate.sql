-- yuzu:no-transaction
-- 接 697：单独 VALIDATE 放宽了 finance.keeper（财务部的库管）的两条岗位约束（697 那一批先提交、放掉强锁）。已做过的再跑一遍什么也不做。
-- 风险已知：只校验，不改数据。回滚：docs/rollback/698_position_keeper_validate.down.sql。
ALTER TABLE staff VALIDATE CONSTRAINT staff_position_check;
ALTER TABLE position_catalog VALIDATE CONSTRAINT position_catalog_key_check;
