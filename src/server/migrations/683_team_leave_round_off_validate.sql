-- yuzu:no-transaction
-- 682_team_leave_round_off.sql 的 CHECK 校验（新列默认 0，已有的行都满足）。
-- 风险已知：已有的行 round_off 都是默认 0，VALIDATE 不会失败。
-- 回滚：docs/rollback/683_team_leave_round_off_validate.down.sql。

ALTER TABLE tag_deposits VALIDATE CONSTRAINT tag_deposits_round_off_chk;
