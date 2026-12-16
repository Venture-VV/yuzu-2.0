-- 房间第 3 批 3d-2（店主 2026-12-15 FJ13「超过 15 分钟要值班经理及以上当场授权」，docs/ROOM_BILLING_1215.md 第 10 节）：
-- 开始计费超过 15 分钟，店员撤销计费要值班经理及以上当场授权，授权用途多一种 room_fee_revoke（绑定这间房、这张计费单与原因）。
-- 授权用途约束照 933、935 的写法读出当时的再 OR 上（808、810、933、935 新装时排在后面，也是读出再 OR，不会冲掉这一种）；
-- 先 NOT VALID，701 再校验。不加表、不改数据、不加操作编号类型（撤销计费照旧记 space_dispatch）。
-- 风险已知：只放宽一条 CHECK，已有的授权都还成立。
-- 回滚：先 docs/rollback/701_room_fee_revoke_grant_validate.down.sql，再 docs/rollback/696_room_fee_revoke_grant.down.sql。

DO $$
DECLARE expression text;
BEGIN
  SELECT pg_get_expr(conbin, conrelid) INTO expression FROM pg_constraint WHERE conrelid = 'auth_grants'::regclass AND conname = 'auth_grants_purpose_check';
  IF expression IS NULL THEN RAISE EXCEPTION '原授权用途约束不存在'; END IF;
  ALTER TABLE auth_grants DROP CONSTRAINT auth_grants_purpose_check;
  EXECUTE format('ALTER TABLE auth_grants ADD CONSTRAINT auth_grants_purpose_check CHECK ((%s) OR purpose = ''room_fee_revoke'') NOT VALID', expression);
END $$;
