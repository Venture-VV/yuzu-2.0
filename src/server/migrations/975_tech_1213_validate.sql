-- yuzu:no-transaction
-- 974_tech_1213.sql 的外键与 CHECK 校验（新列都是默认值或空，校验很快）。
-- 风险已知：新列没有旧数据（booking_type 默认 store，其余为空或空字符串），VALIDATE 不会失败。
-- 回滚：docs/rollback/975_tech_1213_validate.down.sql。

ALTER TABLE bookings VALIDATE CONSTRAINT bookings_booking_type_check;
ALTER TABLE bookings VALIDATE CONSTRAINT bookings_item_tier_check;
ALTER TABLE bookings VALIDATE CONSTRAINT bookings_stage_check;
ALTER TABLE bookings VALIDATE CONSTRAINT bookings_credit_check;
ALTER TABLE bookings VALIDATE CONSTRAINT bookings_paid_check;
ALTER TABLE bookings VALIDATE CONSTRAINT bookings_accepted_check;
ALTER TABLE bookings VALIDATE CONSTRAINT bookings_paid_by_fkey;
ALTER TABLE bookings VALIDATE CONSTRAINT bookings_accepted_by_fkey;
