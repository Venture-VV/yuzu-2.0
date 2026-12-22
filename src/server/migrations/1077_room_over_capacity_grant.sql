-- 防并发第一期（店主 2026-12-22，docs/PENDING_DECISIONS.md BK8）：钟房给钟单选房间，这间房超过核定人数时默认拦，
-- 值班经理及以上可以当场授权放行，授权用途多一种 room_over_capacity（绑定这间房、这位客人、房里现在的几位与原因）。
-- 授权用途约束照 1070 的写法读出当时的再 OR 上，不照旧名单重建；先 NOT VALID，1078 再校验。不加表、不改数据、不加操作编号类型。
-- 风险已知：只放宽一条 CHECK，已有的授权都还成立。
-- 回滚：先 docs/rollback/1078_room_over_capacity_grant_validate.down.sql，再 docs/rollback/1077_room_over_capacity_grant.down.sql。

DO $$
DECLARE expression text;
BEGIN
  SELECT pg_get_expr(conbin, conrelid) INTO expression FROM pg_constraint WHERE conrelid = 'auth_grants'::regclass AND conname = 'auth_grants_purpose_check';
  IF expression IS NULL THEN RAISE EXCEPTION '原授权用途约束不存在'; END IF;
  ALTER TABLE auth_grants DROP CONSTRAINT auth_grants_purpose_check;
  EXECUTE format('ALTER TABLE auth_grants ADD CONSTRAINT auth_grants_purpose_check CHECK ((%s) OR purpose = ''room_over_capacity'') NOT VALID', expression);
END $$;
