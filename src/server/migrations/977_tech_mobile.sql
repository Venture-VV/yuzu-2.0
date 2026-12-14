-- 技师手机端（WCP 应用工作台 + 权限体系 + 一人一机绑定与换机审批 + 预约订单接钟确认闭环 + 提成申诉与同步流水，设计见 docs/TECH_MOBILE.md）：
--   ① 新权限：techMobile.use / techMobile.commission / techMobile.manage / techMobile.deviceApprove
--      按部门岗位写入建议权限（position_suggestions）与配置日志（position_config_log，只追加）：
--      保健部员工（wellness.staff）默认含使用与看提成；保健部负责人（wellness.lead）与总经办（gmo）含四项；人力行政部负责人（hr.lead）含换机审批。
--   ② 预约接钟确认闭环：bookings 新增 tech_confirm_status / tech_confirm_pushed_at / tech_confirmed_at / tech_confirmed_by / tech_decline_reason，
--      不改已有预约数据与既有 stage 状态机。
--   ③ 四张新表：
--      - tech_mobile_devices：WCP 员工账号 ↔ 手机设备一人一机强绑定（一账号同时仅一台生效设备，一设备同时仅绑一个生效账号）；
--      - tech_mobile_rebind_requests：员工在汤崎 OA 小程序中发起的换机审批（同一员工同时仅一条待审批，操作编号幂等）；
--      - tech_mobile_disputes：技师在手机端提交的提成申诉与后台复核记录（操作编号幂等）；
--      - tech_mobile_events：钟房 ↔ 系统端 ↔ 技师手机端的同步回执流水（只追加）。
-- 外键与 CHECK 均先 NOT VALID，由 978_tech_mobile_validate.sql（-- yuzu:no-transaction）统一 VALIDATE；非 staff / stores 外键均建前导索引。
-- 风险已知：只加新表、只给 bookings 加可空列或带常量默认值的列，不重写已有表、不改已有业务数据；建议权限只做幂等增量插入。
-- 回滚：先 docs/rollback/978_tech_mobile_validate.down.sql，再 docs/rollback/977_tech_mobile.down.sql。

-- ───────────── ① 岗位建议权限与配置日志 ─────────────
INSERT INTO position_config_log (staff_id, action, position_key, detail)
SELECT NULL, 'suggestions', c.key,
  jsonb_build_object(
    'added',
    CASE c.key
      WHEN 'wellness.staff' THEN '["techMobile.use", "techMobile.commission"]'::jsonb
      WHEN 'hr.lead' THEN '["techMobile.deviceApprove"]'::jsonb
      ELSE '["techMobile.use", "techMobile.commission", "techMobile.manage", "techMobile.deviceApprove"]'::jsonb
    END,
    'removed', '[]'::jsonb,
    'note', '技师手机端权限（迁移 977）'
  )
FROM position_catalog c
WHERE c.key IN ('gmo', 'hr.lead', 'wellness.lead', 'wellness.staff')
  AND NOT EXISTS (
    SELECT 1 FROM position_suggestions s
    WHERE s.position_key = c.key
      AND s.permission = CASE c.key WHEN 'hr.lead' THEN 'techMobile.deviceApprove' ELSE 'techMobile.use' END
  )
ORDER BY c.key;

INSERT INTO position_suggestions (position_key, permission)
SELECT c.key, p.perm
FROM position_catalog c
JOIN (VALUES
  ('wellness.staff', 'techMobile.use'),
  ('wellness.staff', 'techMobile.commission'),
  ('wellness.lead', 'techMobile.use'),
  ('wellness.lead', 'techMobile.commission'),
  ('wellness.lead', 'techMobile.manage'),
  ('wellness.lead', 'techMobile.deviceApprove'),
  ('gmo', 'techMobile.use'),
  ('gmo', 'techMobile.commission'),
  ('gmo', 'techMobile.manage'),
  ('gmo', 'techMobile.deviceApprove'),
  ('hr.lead', 'techMobile.deviceApprove')
) AS p(pos_key, perm) ON p.pos_key = c.key
ON CONFLICT DO NOTHING;

-- ───────────── ② bookings 预约接钟确认回执列 ─────────────
ALTER TABLE bookings
  ADD COLUMN tech_confirm_status text,
  ADD COLUMN tech_confirm_pushed_at timestamptz,
  ADD COLUMN tech_confirmed_at timestamptz,
  ADD COLUMN tech_confirmed_by bigint,
  ADD COLUMN tech_decline_reason text NOT NULL DEFAULT '';

ALTER TABLE bookings ADD CONSTRAINT bookings_tech_confirm_status_check
  CHECK (tech_confirm_status IS NULL OR tech_confirm_status IN ('pending', 'confirmed', 'declined')) NOT VALID;
ALTER TABLE bookings ADD CONSTRAINT bookings_tech_confirmed_pair_check
  CHECK ((tech_confirmed_at IS NULL) = (tech_confirmed_by IS NULL)) NOT VALID;
ALTER TABLE bookings ADD CONSTRAINT bookings_tech_decline_reason_check
  CHECK (char_length(tech_decline_reason) <= 200) NOT VALID;
ALTER TABLE bookings ADD CONSTRAINT bookings_tech_confirmed_by_fkey
  FOREIGN KEY (tech_confirmed_by) REFERENCES staff (id) NOT VALID;

COMMENT ON COLUMN bookings.tech_confirm_status IS '技师手机端接钟确认状态（迁移 977）：pending 待技师本人确认 / confirmed 技师已确认并回传钟房 / declined 技师已婉拒；未推送为空';
COMMENT ON COLUMN bookings.tech_confirm_pushed_at IS '技师手机端接钟确认：钟房推送到技师本人手机端的时刻';
COMMENT ON COLUMN bookings.tech_confirmed_at IS '技师手机端接钟确认：技师本人确认接钟或婉拒的回执时刻';
COMMENT ON COLUMN bookings.tech_confirmed_by IS '技师手机端接钟确认：完成确认或婉拒的技师 WCP 员工账号';
COMMENT ON COLUMN bookings.tech_decline_reason IS '技师手机端接钟确认：技师婉拒时的原因说明，最多 200 字';

-- ───────────── ③ 一人一机设备绑定表 ─────────────
CREATE TABLE tech_mobile_devices (
  id bigserial PRIMARY KEY,
  staff_id bigint NOT NULL,
  device_key text NOT NULL,
  device_model text NOT NULL DEFAULT '',
  device_os text NOT NULL DEFAULT '',
  bound_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  revoke_reason text,
  revoked_by bigint
);

ALTER TABLE tech_mobile_devices ADD CONSTRAINT tech_mobile_devices_staff_id_fkey
  FOREIGN KEY (staff_id) REFERENCES staff (id) NOT VALID;
ALTER TABLE tech_mobile_devices ADD CONSTRAINT tech_mobile_devices_revoked_by_fkey
  FOREIGN KEY (revoked_by) REFERENCES staff (id) NOT VALID;
ALTER TABLE tech_mobile_devices ADD CONSTRAINT tech_mobile_devices_key_check
  CHECK (char_length(device_key) BETWEEN 8 AND 128) NOT VALID;
ALTER TABLE tech_mobile_devices ADD CONSTRAINT tech_mobile_devices_meta_check
  CHECK (char_length(device_model) <= 80 AND char_length(device_os) <= 80) NOT VALID;
ALTER TABLE tech_mobile_devices ADD CONSTRAINT tech_mobile_devices_revoke_check
  CHECK (revoke_reason IS NULL OR revoke_reason IN ('admin', 'rebind_approved', 'staff_inactive')) NOT VALID;

CREATE UNIQUE INDEX tech_mobile_devices_staff_active_uq ON tech_mobile_devices (staff_id) WHERE revoked_at IS NULL;
CREATE UNIQUE INDEX tech_mobile_devices_key_active_uq ON tech_mobile_devices (device_key) WHERE revoked_at IS NULL;

COMMENT ON TABLE tech_mobile_devices IS '技师手机端（docs/TECH_MOBILE.md）：WCP 员工账号与手机设备的一人一机绑定；解绑只记 revoked_at 不删，同一时刻一账号一机、一机一账号';
COMMENT ON COLUMN tech_mobile_devices.staff_id IS '绑定的 WCP 员工账号';
COMMENT ON COLUMN tech_mobile_devices.device_key IS '设备持久唯一标识（小程序本机生成并持久保存，8–128 字符）';
COMMENT ON COLUMN tech_mobile_devices.device_model IS '设备型号（如 iPhone 15 / Xiaomi 14）';
COMMENT ON COLUMN tech_mobile_devices.device_os IS '设备系统版本（如 iOS 18.2 / Android 14）';
COMMENT ON COLUMN tech_mobile_devices.bound_at IS '首次绑定时刻';
COMMENT ON COLUMN tech_mobile_devices.last_seen_at IS '最近一次校验通过的活跃时刻';
COMMENT ON COLUMN tech_mobile_devices.revoked_at IS '解绑或换机作废时刻；为空表示当前生效绑定';
COMMENT ON COLUMN tech_mobile_devices.revoke_reason IS '解绑原因：admin 管理员强解 / rebind_approved 换机审批通过 / staff_inactive 员工停用离职';
COMMENT ON COLUMN tech_mobile_devices.revoked_by IS '执行解绑或批准换机的经办人';

-- ───────────── ④ 小程序换机审批申请表 ─────────────
CREATE TABLE tech_mobile_rebind_requests (
  id bigserial PRIMARY KEY,
  store_id bigint NOT NULL DEFAULT yuzu_store(),
  staff_id bigint NOT NULL,
  old_device_id bigint,
  new_device_key text NOT NULL DEFAULT '',
  new_device_model text NOT NULL DEFAULT '',
  new_device_os text NOT NULL DEFAULT '',
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  client_key uuid NOT NULL,
  decided_by bigint,
  decided_at timestamptz,
  decision_note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE tech_mobile_rebind_requests ADD CONSTRAINT tech_mobile_rebind_requests_store_id_fkey
  FOREIGN KEY (store_id) REFERENCES stores (id) NOT VALID;
ALTER TABLE tech_mobile_rebind_requests ADD CONSTRAINT tech_mobile_rebind_requests_staff_id_fkey
  FOREIGN KEY (staff_id) REFERENCES staff (id) NOT VALID;
ALTER TABLE tech_mobile_rebind_requests ADD CONSTRAINT tech_mobile_rebind_requests_old_device_id_fkey
  FOREIGN KEY (old_device_id) REFERENCES tech_mobile_devices (id) NOT VALID;
ALTER TABLE tech_mobile_rebind_requests ADD CONSTRAINT tech_mobile_rebind_requests_decided_by_fkey
  FOREIGN KEY (decided_by) REFERENCES staff (id) NOT VALID;
ALTER TABLE tech_mobile_rebind_requests ADD CONSTRAINT tech_mobile_rebind_requests_status_check
  CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn')) NOT VALID;
ALTER TABLE tech_mobile_rebind_requests ADD CONSTRAINT tech_mobile_rebind_requests_reason_check
  CHECK (char_length(reason) BETWEEN 1 AND 200 AND char_length(decision_note) <= 200) NOT VALID;
ALTER TABLE tech_mobile_rebind_requests ADD CONSTRAINT tech_mobile_rebind_requests_device_check
  CHECK (char_length(new_device_key) <= 128 AND char_length(new_device_model) <= 80 AND char_length(new_device_os) <= 80) NOT VALID;
ALTER TABLE tech_mobile_rebind_requests ADD CONSTRAINT tech_mobile_rebind_requests_decided_pair_check
  CHECK ((decided_at IS NULL) = (decided_by IS NULL)) NOT VALID;

CREATE UNIQUE INDEX tech_mobile_rebind_requests_client_key_uq ON tech_mobile_rebind_requests (client_key);
CREATE UNIQUE INDEX tech_mobile_rebind_requests_pending_uq ON tech_mobile_rebind_requests (staff_id) WHERE status = 'pending';
CREATE INDEX tech_mobile_rebind_requests_old_device_idx ON tech_mobile_rebind_requests (old_device_id) WHERE old_device_id IS NOT NULL;
CREATE INDEX tech_mobile_rebind_requests_store_status_idx ON tech_mobile_rebind_requests (store_id, status, created_at DESC);

COMMENT ON TABLE tech_mobile_rebind_requests IS '技师手机端（docs/TECH_MOBILE.md）：员工在汤崎 OA 小程序发起的换机审批单；批准后自动解绑旧机并绑定新机（或释放名额）';
COMMENT ON COLUMN tech_mobile_rebind_requests.store_id IS '所属门店';
COMMENT ON COLUMN tech_mobile_rebind_requests.staff_id IS '发起换机的 WCP 员工账号';
COMMENT ON COLUMN tech_mobile_rebind_requests.old_device_id IS '发起时该账号原绑定的生效设备记录';
COMMENT ON COLUMN tech_mobile_rebind_requests.new_device_key IS '待绑定新设备的持久标识（在新手机提交时自动携带，在旧手机提前申请时可为空）';
COMMENT ON COLUMN tech_mobile_rebind_requests.new_device_model IS '新设备型号';
COMMENT ON COLUMN tech_mobile_rebind_requests.new_device_os IS '新设备系统版本';
COMMENT ON COLUMN tech_mobile_rebind_requests.reason IS '员工填写的换机原因，1–200 字';
COMMENT ON COLUMN tech_mobile_rebind_requests.status IS '审批状态：pending 待审批 / approved 已批准 / rejected 已驳回 / withdrawn 员工已撤回';
COMMENT ON COLUMN tech_mobile_rebind_requests.client_key IS '幂等操作编号：同一点击重发不重复建单';
COMMENT ON COLUMN tech_mobile_rebind_requests.decided_by IS '审批人或撤回人';
COMMENT ON COLUMN tech_mobile_rebind_requests.decided_at IS '审批或撤回时刻';
COMMENT ON COLUMN tech_mobile_rebind_requests.decision_note IS '审批说明或驳回原因，最多 200 字';
COMMENT ON COLUMN tech_mobile_rebind_requests.created_at IS '发起申请时刻';

-- ───────────── ⑤ 技师提成申诉表 ─────────────
CREATE TABLE tech_mobile_disputes (
  id bigserial PRIMARY KEY,
  store_id bigint NOT NULL DEFAULT yuzu_store(),
  staff_id bigint NOT NULL,
  technician_id bigint NOT NULL,
  bill_line_id bigint,
  summary text NOT NULL DEFAULT '',
  note text NOT NULL,
  status text NOT NULL DEFAULT 'open',
  client_key uuid NOT NULL,
  resolved_by bigint,
  resolved_at timestamptz,
  resolve_note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE tech_mobile_disputes ADD CONSTRAINT tech_mobile_disputes_store_id_fkey
  FOREIGN KEY (store_id) REFERENCES stores (id) NOT VALID;
ALTER TABLE tech_mobile_disputes ADD CONSTRAINT tech_mobile_disputes_staff_id_fkey
  FOREIGN KEY (staff_id) REFERENCES staff (id) NOT VALID;
ALTER TABLE tech_mobile_disputes ADD CONSTRAINT tech_mobile_disputes_technician_id_fkey
  FOREIGN KEY (technician_id) REFERENCES technicians (id) NOT VALID;
ALTER TABLE tech_mobile_disputes ADD CONSTRAINT tech_mobile_disputes_bill_line_id_fkey
  FOREIGN KEY (bill_line_id) REFERENCES bill_lines (id) NOT VALID;
ALTER TABLE tech_mobile_disputes ADD CONSTRAINT tech_mobile_disputes_resolved_by_fkey
  FOREIGN KEY (resolved_by) REFERENCES staff (id) NOT VALID;
ALTER TABLE tech_mobile_disputes ADD CONSTRAINT tech_mobile_disputes_status_check
  CHECK (status IN ('open', 'resolved', 'rejected')) NOT VALID;
ALTER TABLE tech_mobile_disputes ADD CONSTRAINT tech_mobile_disputes_note_check
  CHECK (char_length(summary) <= 120 AND char_length(note) BETWEEN 1 AND 300 AND char_length(resolve_note) <= 300) NOT VALID;
ALTER TABLE tech_mobile_disputes ADD CONSTRAINT tech_mobile_disputes_resolved_pair_check
  CHECK ((resolved_at IS NULL) = (resolved_by IS NULL)) NOT VALID;

CREATE UNIQUE INDEX tech_mobile_disputes_client_key_uq ON tech_mobile_disputes (client_key);
CREATE INDEX tech_mobile_disputes_technician_idx ON tech_mobile_disputes (technician_id, created_at DESC);
CREATE INDEX tech_mobile_disputes_bill_line_idx ON tech_mobile_disputes (bill_line_id) WHERE bill_line_id IS NOT NULL;
CREATE INDEX tech_mobile_disputes_store_status_idx ON tech_mobile_disputes (store_id, status, created_at DESC);

COMMENT ON TABLE tech_mobile_disputes IS '技师手机端（docs/TECH_MOBILE.md）：技师提交的提成异议申诉；技师端只读提成明细，异议交由保健部或前台在后台复核处理';
COMMENT ON COLUMN tech_mobile_disputes.store_id IS '所属门店';
COMMENT ON COLUMN tech_mobile_disputes.staff_id IS '提交申诉的 WCP 员工账号';
COMMENT ON COLUMN tech_mobile_disputes.technician_id IS '对应的技师档案';
COMMENT ON COLUMN tech_mobile_disputes.bill_line_id IS '关联的消费明细行（可选）';
COMMENT ON COLUMN tech_mobile_disputes.summary IS '关联单据与提成摘要（提交时留底，最多 120 字）';
COMMENT ON COLUMN tech_mobile_disputes.note IS '技师填写的异议说明（钟型、时长、加项等，1–300 字）';
COMMENT ON COLUMN tech_mobile_disputes.status IS '处理状态：open 待复核 / resolved 已复核处理 / rejected 已驳回';
COMMENT ON COLUMN tech_mobile_disputes.client_key IS '幂等操作编号';
COMMENT ON COLUMN tech_mobile_disputes.resolved_by IS '后台复核人';
COMMENT ON COLUMN tech_mobile_disputes.resolved_at IS '后台复核时刻';
COMMENT ON COLUMN tech_mobile_disputes.resolve_note IS '后台复核结论与说明，最多 300 字';
COMMENT ON COLUMN tech_mobile_disputes.created_at IS '提交申诉时刻';

-- ───────────── ⑥ 技师手机端同步流水表（只追加） ─────────────
CREATE TABLE tech_mobile_events (
  id bigserial PRIMARY KEY,
  store_id bigint NOT NULL DEFAULT yuzu_store(),
  technician_id bigint NOT NULL,
  booking_id bigint,
  kind text NOT NULL,
  source_side text NOT NULL,
  target_side text NOT NULL,
  ref_no text NOT NULL DEFAULT '',
  summary text NOT NULL,
  actor_id bigint,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE tech_mobile_events ADD CONSTRAINT tech_mobile_events_store_id_fkey
  FOREIGN KEY (store_id) REFERENCES stores (id) NOT VALID;
ALTER TABLE tech_mobile_events ADD CONSTRAINT tech_mobile_events_technician_id_fkey
  FOREIGN KEY (technician_id) REFERENCES technicians (id) NOT VALID;
ALTER TABLE tech_mobile_events ADD CONSTRAINT tech_mobile_events_booking_id_fkey
  FOREIGN KEY (booking_id) REFERENCES bookings (id) NOT VALID;
ALTER TABLE tech_mobile_events ADD CONSTRAINT tech_mobile_events_actor_id_fkey
  FOREIGN KEY (actor_id) REFERENCES staff (id) NOT VALID;
ALTER TABLE tech_mobile_events ADD CONSTRAINT tech_mobile_events_kind_check
  CHECK (kind IN (
    'booking_pushed',
    'booking_confirmed',
    'booking_declined',
    'dispatch',
    'dispute_created',
    'dispute_resolved',
    'device_bound',
    'device_rebind_requested',
    'device_rebind_decided'
  )) NOT VALID;
ALTER TABLE tech_mobile_events ADD CONSTRAINT tech_mobile_events_sides_check
  CHECK (source_side IN ('clockroom', 'system', 'mobile', 'admin') AND target_side IN ('clockroom', 'system', 'mobile', 'admin')) NOT VALID;
ALTER TABLE tech_mobile_events ADD CONSTRAINT tech_mobile_events_text_check
  CHECK (char_length(ref_no) <= 40 AND char_length(summary) BETWEEN 1 AND 300) NOT VALID;

CREATE INDEX tech_mobile_events_technician_idx ON tech_mobile_events (technician_id, id DESC);
CREATE INDEX tech_mobile_events_booking_idx ON tech_mobile_events (booking_id) WHERE booking_id IS NOT NULL;
CREATE TRIGGER tech_mobile_events_append_only BEFORE UPDATE OR DELETE ON tech_mobile_events
  FOR EACH ROW EXECUTE FUNCTION yuzu_forbid_mutation();

COMMENT ON TABLE tech_mobile_events IS '技师手机端（docs/TECH_MOBILE.md）：钟房、系统端与技师手机端之间的预约推送、接钟确认回执、收派钟、申诉与换机流水（只追加）';
COMMENT ON COLUMN tech_mobile_events.store_id IS '所属门店';
COMMENT ON COLUMN tech_mobile_events.technician_id IS '对应技师';
COMMENT ON COLUMN tech_mobile_events.booking_id IS '关联的预约单（如有）';
COMMENT ON COLUMN tech_mobile_events.kind IS '事件类型：booking_pushed / booking_confirmed / booking_declined / dispatch / dispute_created / dispute_resolved / device_bound / device_rebind_requested / device_rebind_decided';
COMMENT ON COLUMN tech_mobile_events.source_side IS '发起端：clockroom 钟房 / system 系统端 / mobile 技师手机端 / admin 管理后台';
COMMENT ON COLUMN tech_mobile_events.target_side IS '接收端：clockroom 钟房 / system 系统端 / mobile 技师手机端 / admin 管理后台';
COMMENT ON COLUMN tech_mobile_events.ref_no IS '关联业务单号（预约单号、钟单号等）';
COMMENT ON COLUMN tech_mobile_events.summary IS '事件说明摘要，1–300 字';
COMMENT ON COLUMN tech_mobile_events.actor_id IS '经办员工账号（系统自动事件可为空）';
COMMENT ON COLUMN tech_mobile_events.created_at IS '事件发生时刻';
