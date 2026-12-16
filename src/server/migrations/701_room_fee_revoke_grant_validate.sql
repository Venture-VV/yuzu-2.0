-- yuzu:no-transaction
-- 校验 696 放宽的授权用途约束（房间第 3 批 3d-2，撤销计费的当场授权）。已有的授权都在原来的用途里，校验不会失败。
-- 风险已知：只校验，不改数据。回滚：docs/rollback/701_room_fee_revoke_grant_validate.down.sql。
ALTER TABLE auth_grants VALIDATE CONSTRAINT auth_grants_purpose_check;
