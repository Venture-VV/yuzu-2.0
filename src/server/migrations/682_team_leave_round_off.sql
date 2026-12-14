-- 团员结账也按门店的抹零收（店主 2026-12-14 验收「团员的服务费落到了主手牌」：服务费 10%、抹零到元，团员应付 ¥12 却只收了 ¥11，剩下的由主手牌承担；
-- docs/PENDING_DECISIONS.md CX95、docs/CASHIER_REVAMP.md 第 15.6 节）：团员先走时自己付的部分照门店的自动抹零收，抹掉的零头记在这次收的
-- 那一笔「预付当前消费」上（tag_deposits.round_off，单位分，默认 0）。团队最后一起结账时，押着的预付上记的零头算进全团的自动抹零，
-- 主手牌只按剩下的抹零，不再替团员补零头；团员自己付的部分也算它已付清（预付 + 抹掉的零头）。
-- 只加列（默认 0，已有的行都是 0），不改数据、不加操作编号类型；CHECK round_off >= 0 先 NOT VALID，683 再 VALIDATE。
-- 只依赖 530 建的 tag_deposits，不碰之后几个迁移改过的约束（所以排在它们前面也不要紧）。
-- 回滚：先 docs/rollback/683_team_leave_round_off_validate.down.sql，再 docs/rollback/682_team_leave_round_off.down.sql。

ALTER TABLE tag_deposits ADD COLUMN round_off bigint NOT NULL DEFAULT 0;
ALTER TABLE tag_deposits ADD CONSTRAINT tag_deposits_round_off_chk CHECK (round_off >= 0) NOT VALID;
COMMENT ON COLUMN tag_deposits.round_off IS 'CX95：团员结账时自动抹掉的零头（分），记在那次收的第一笔预付上；结账时算进全团的自动抹零。没有为 0';
