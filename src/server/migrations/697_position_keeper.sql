-- 财务部另设「库管」岗位（店主 2026-12-16「库管这个角色仍然属于财务部……跟普通财务员工岗位权限不一样」；设计见 docs/POSITIONS_V8118.md 第 6 节）：
-- 岗位键 finance.keeper（部门所属照前半段认，组织架构、部门群的触发器、审批、考勤不用改）。员工档案的岗位（staff_position_check，194）
-- 与岗位表的键（position_catalog_key_check，201）原来只认「部门.负责人 / 员工」：读出当时的约束表达式，只 OR 上 finance.keeper
-- （不照旧名单重建，别的分支加过的条件照样留着）；NOT VALID，698 再 VALIDATE。岗位与建议权限在 699 写。
-- 只依赖 194、201（之后没有迁移改这两条约束），排在后面的迁移前面也不要紧。业财授权的 gf_role_members_position_check（962）这里不动：
-- 962 建在 697 之后，新库与已升级的库要一样，库管先不能按岗位授权（代码里拦下，提示授给人）。
-- 风险已知：只放宽两条 CHECK、不改数据；已经放过 finance.keeper 的不再改；找不到约束整份失败，不会半截改。
-- 回滚：先 docs/rollback/699_dept_access_1216.down.sql、docs/rollback/698_position_keeper_validate.down.sql，再 docs/rollback/697_position_keeper.down.sql。

DO $$
DECLARE
  t record;
  expression text;
BEGIN
  FOR t IN SELECT * FROM (VALUES ('staff', 'staff_position_check', 'position'), ('position_catalog', 'position_catalog_key_check', 'key')) AS v (tbl, con, col) LOOP
    SELECT pg_get_expr(conbin, conrelid) INTO expression FROM pg_constraint WHERE conrelid = t.tbl::regclass AND conname = t.con;
    IF expression IS NULL THEN RAISE EXCEPTION '岗位约束 %.% 不存在', t.tbl, t.con; END IF;
    CONTINUE WHEN position('finance.keeper' IN expression) > 0;
    EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', t.tbl, t.con);
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I CHECK ((%s) OR %I = %L) NOT VALID', t.tbl, t.con, expression, t.col, 'finance.keeper');
  END LOOP;
END $$;
