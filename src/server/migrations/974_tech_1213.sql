-- 技师功能优化 1（店主 2026-12-13《技师需求汇总-功能优化1》，设计见 docs/TECH_1213.md）：
--   ① 新权限「技师提成绩效」（technician.performance，第 3 条，TO5）：进保健部负责人（高级管理员）与总经办的建议权限，各记一条配置日志（只追加）；
--   ② 预约技师（第 5 条，TO7–TO10）：bookings 加预约类型 booking_type（到店 / 店外 / 技师邀约，默认到店）、项目等级 item_tier、
--      提成人 credit_no / credit_name、订单进度 stage（待支付 → 待接单 → 待确认 → 待使用；以前的预约为空，照原来）、
--      登记已付款与技师接单的时刻和经办人（钟房确认照旧记在 confirmed_at / confirmed_by）。
-- 不加表、不加操作编号类型（预约的新建、改动照旧是 booking_create、booking_change）。
-- 外键、CHECK 先 NOT VALID，975 再 VALIDATE；两条外键都指向员工（schema-health ②：指向员工的不要求索引）。
-- 风险已知：只加带常量默认值的列与可空列（不重写表），不改已有的预约；建议权限只给两个岗位各加一项（只多不少，已有的不重复加、不重复记日志）。
-- 回滚：先 docs/rollback/975_tech_1213_validate.down.sql，再 docs/rollback/974_tech_1213.down.sql。

-- ───────────── ① 技师提成绩效 ─────────────
INSERT INTO position_config_log (staff_id, action, position_key, detail)
SELECT NULL, 'suggestions', c.key, '{"added": ["technician.performance"], "removed": [], "note": "技师提成绩效（店主 2026-12-13 技师需求第 3 条，迁移 974）"}'::jsonb
FROM position_catalog c
WHERE c.key IN ('wellness.lead', 'gmo')
  AND NOT EXISTS (SELECT 1 FROM position_suggestions s WHERE s.position_key = c.key AND s.permission = 'technician.performance')
ORDER BY c.key;

INSERT INTO position_suggestions (position_key, permission)
SELECT c.key, 'technician.performance' FROM position_catalog c WHERE c.key IN ('wellness.lead', 'gmo')
ON CONFLICT DO NOTHING;

-- ───────────── ② 预约技师 ─────────────
ALTER TABLE bookings
  ADD COLUMN booking_type text NOT NULL DEFAULT 'store',
  ADD COLUMN item_tier text,
  ADD COLUMN credit_no text NOT NULL DEFAULT '',
  ADD COLUMN credit_name text NOT NULL DEFAULT '',
  ADD COLUMN stage text,
  ADD COLUMN paid_at timestamptz,
  ADD COLUMN paid_by bigint,
  ADD COLUMN accepted_at timestamptz,
  ADD COLUMN accepted_by bigint;

ALTER TABLE bookings ADD CONSTRAINT bookings_booking_type_check CHECK (booking_type IN ('store', 'outside', 'invite')) NOT VALID;
ALTER TABLE bookings ADD CONSTRAINT bookings_item_tier_check CHECK (item_tier IS NULL OR item_tier IN ('standard', 'professional', 'premium')) NOT VALID;
ALTER TABLE bookings ADD CONSTRAINT bookings_stage_check CHECK (stage IS NULL OR stage IN ('unpaid', 'accepting', 'confirming', 'ready')) NOT VALID;
ALTER TABLE bookings ADD CONSTRAINT bookings_credit_check CHECK (char_length(credit_no) <= 16 AND char_length(credit_name) <= 32) NOT VALID;
ALTER TABLE bookings ADD CONSTRAINT bookings_paid_check CHECK ((paid_at IS NULL) = (paid_by IS NULL)) NOT VALID;
ALTER TABLE bookings ADD CONSTRAINT bookings_accepted_check CHECK ((accepted_at IS NULL) = (accepted_by IS NULL)) NOT VALID;
ALTER TABLE bookings ADD CONSTRAINT bookings_paid_by_fkey FOREIGN KEY (paid_by) REFERENCES staff (id) NOT VALID;
ALTER TABLE bookings ADD CONSTRAINT bookings_accepted_by_fkey FOREIGN KEY (accepted_by) REFERENCES staff (id) NOT VALID;

COMMENT ON COLUMN bookings.booking_type IS '12.13 预约技师：预约类型 store 到店 / outside 店外 / invite 技师邀约（技师自己约的，不用技师接单）';
COMMENT ON COLUMN bookings.item_tier IS '12.13 预约技师：项目等级（专业 / 资深，默认技师的等级）；以前的预约为空';
COMMENT ON COLUMN bookings.credit_no IS '12.13 预约技师：提成人工号（找法同房态的提成人）；没有为空字符串';
COMMENT ON COLUMN bookings.credit_name IS '12.13 预约技师：提成人名字（新建时按工号找到的，留底）';
COMMENT ON COLUMN bookings.stage IS '12.13 预约技师：订单进度 unpaid 待支付 / accepting 待接单 / confirming 待确认 / ready 待使用；以前的预约为空（照原来）。到店只认 ready 或空';
COMMENT ON COLUMN bookings.paid_at IS '12.13 预约技师：登记已付款的时刻（只记一笔，不在这里收钱，TO7）';
COMMENT ON COLUMN bookings.accepted_at IS '12.13 预约技师：技师接单的时刻（到店、店外两类）';
