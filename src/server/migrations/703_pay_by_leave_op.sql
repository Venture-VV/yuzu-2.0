-- 代付离场（店主 2026-12-16，docs/CASHIER_REVAMP.md 第 20 节）：A 由 B 代付以后，A 能直接在收银台离场、不用付钱——门票停在离场那一刻、
-- 账单锁住、手牌换到离场占位牌上马上能再发（照团员离场写 visits.team_left_at，来访保护函数不换）；A 的账等 B 结账时一起结。
-- 「操作编号」与「确认作废」的业务类型在当时的约束上追加 visit_pay_by_leave（读出原表达式再 OR 上新类型，同 857；不照旧名单重建，
-- 别的分支的迁移加的类型不会被覆盖）。约束先 NOT VALID，704 再校验。只依赖最早建的 idempotency_keys、op_fences，排在哪里都不要紧。
-- 风险已知：只改两条 CHECK 约束，不改数据。回滚：先 docs/rollback/704_pay_by_leave_op_validate.down.sql，再 docs/rollback/703_pay_by_leave_op.down.sql。
DO $$
DECLARE
  t text;
  expression text;
BEGIN
  FOREACH t IN ARRAY ARRAY['idempotency_keys', 'op_fences'] LOOP
    SELECT pg_get_expr(conbin, conrelid) INTO expression
      FROM pg_constraint
     WHERE conrelid = t::regclass AND conname = t || '_op_type_check';
    IF expression IS NULL THEN
      RAISE EXCEPTION '找不到 %.%_op_type_check 约束', t, t;
    END IF;
    IF position('''visit_pay_by_leave''' IN expression) = 0 THEN
      EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', t, t || '_op_type_check');
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I CHECK ((%s) OR op_type IN (''visit_pay_by_leave'')) NOT VALID', t, t || '_op_type_check', expression);
    END IF;
  END LOOP;
END $$;
