-- yuzu:no-transaction
-- 校验 1077 放宽的授权用途约束（防并发第一期，钟房选房间超员放行）。已有的授权都在原来的用途里，校验不会失败。
-- 风险已知：只校验，不改数据。回滚：docs/rollback/1078_room_over_capacity_grant_validate.down.sql。
ALTER TABLE auth_grants VALIDATE CONSTRAINT auth_grants_purpose_check;
