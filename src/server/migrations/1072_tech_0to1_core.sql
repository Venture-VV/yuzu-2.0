-- 技师板块 0→1 核心断点闭环治理第一批（店主 2026-12-22 拍板：断点 1 方案 A、断点 2 排班自动镜像 OA 与请假打通、断点 5 废除清空旧座位屏只保留新双 APK）：
--   1. 断点 1（方案 A）：向 position_suggestions 与 position_config_log 追加保健部负责人（wellness.lead）与总经办（gmo）默认建议权限 technician.manage，
--      与 src/shared/positions.ts 的 OWNER_GRANTS 保持一致；不动个人微调与其他岗位。
--   2. 断点 2（以技师排班为准自动镜像到 OA + 请假打通）：
--      · technician_shifts 新增 oa_shift_id 追踪镜像同步到 OA 考勤的班次（oa_shifts.id），建唯一部分索引；
--      · 放宽 technician_leaves_range_check 天数上限从 92 天至 366 天，支持产假等长假经 WCP 同步落库；
--      · oa_attendance_covers 放开 approval_id 可空并新增 tech_leave_id（关联 technician_leaves.id），支持技师管理/钟房批假与销假同步覆盖 OA 考勤。
--   3. 断点 5（废除清空旧座位屏在云端的数据，只保留新双 APK）：
--      · guest_massage_orders 新增 queued 列，先从 seat_orders 回填 queued 与历史撤销状态；
--      · 删除 guest_massage_orders.seat_order_id 列及旧表 seat_orders；已生成的钟单（technician_sessions）、账单明细（bill_lines）、双 APK 订单与审计记录完整保留。
-- 外键与 CHECK 约束先 NOT VALID，在 1073_tech_0to1_core_validate.sql（-- yuzu:no-transaction）核验。
-- 回滚：先 docs/rollback/1073_tech_0to1_core_validate.down.sql，再 docs/rollback/1072_tech_0to1_core.down.sql。

-- 1. 断点 1（方案 A）：维护技师名册（technician.manage）默认给总经办与保健部负责人
INSERT INTO position_config_log (staff_id, action, position_key, detail)
SELECT
  NULL,
  'suggestions',
  c.key,
  jsonb_build_object(
    'added', jsonb_build_array('technician.manage'),
    'removed', '[]'::jsonb,
    'note', '技师板块 0→1 断点 1（方案 A）：维护技师名册与排班休假审批（technician.manage）默认纳入保健部负责人与总经办（店主 2026-12-22，迁移 1072）'
  )
FROM position_catalog c
WHERE c.key IN ('gmo', 'wellness.lead')
  AND NOT EXISTS (
    SELECT 1 FROM position_suggestions s
    WHERE s.position_key = c.key AND s.permission = 'technician.manage'
  )
ORDER BY c.key;

INSERT INTO position_suggestions (position_key, permission)
SELECT c.key, 'technician.manage'
FROM position_catalog c
WHERE c.key IN ('gmo', 'wellness.lead')
ON CONFLICT DO NOTHING;

-- 2. 断点 2：技师班次关联镜像 OA 班次 + 放宽技师休假单 366 天约束 + OA 考勤覆盖支持技师休假单来源
ALTER TABLE technician_shifts ADD COLUMN oa_shift_id bigint;
ALTER TABLE technician_shifts ADD CONSTRAINT technician_shifts_oa_shift_fk FOREIGN KEY (oa_shift_id) REFERENCES oa_shifts (id) NOT VALID;
CREATE UNIQUE INDEX technician_shifts_oa_shift_id_uq ON technician_shifts (oa_shift_id) WHERE oa_shift_id IS NOT NULL;
COMMENT ON COLUMN technician_shifts.oa_shift_id IS '镜像同步到 OA 考勤的班次编号（oa_shifts.id；技师排班自动镜像到 OA）';

ALTER TABLE technician_leaves DROP CONSTRAINT technician_leaves_range_check;
ALTER TABLE technician_leaves ADD CONSTRAINT technician_leaves_range_check CHECK (to_date >= from_date AND to_date - from_date <= 366) NOT VALID;

ALTER TABLE oa_attendance_covers ALTER COLUMN approval_id DROP NOT NULL;
ALTER TABLE oa_attendance_covers ADD COLUMN tech_leave_id bigint;
ALTER TABLE oa_attendance_covers ADD CONSTRAINT oa_attendance_covers_tech_leave_fk FOREIGN KEY (tech_leave_id) REFERENCES technician_leaves (id) NOT VALID;
CREATE UNIQUE INDEX oa_attendance_covers_tech_leave_date_uq ON oa_attendance_covers (tech_leave_id, work_date) WHERE tech_leave_id IS NOT NULL;
COMMENT ON COLUMN oa_attendance_covers.tech_leave_id IS '技师管理/钟房休假审批同步写入的休假单编号（technician_leaves.id；与 approval_id 二选一）';

DO $$
DECLARE
  con_name text;
BEGIN
  FOR con_name IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'oa_attendance_covers'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%leave_type_id%'
  LOOP
    EXECUTE format('ALTER TABLE oa_attendance_covers DROP CONSTRAINT %I', con_name);
  END LOOP;
END $$;

ALTER TABLE oa_attendance_covers ADD CONSTRAINT oa_attendance_covers_source_check
  CHECK ((approval_id IS NOT NULL) <> (tech_leave_id IS NOT NULL)) NOT VALID;
ALTER TABLE oa_attendance_covers ADD CONSTRAINT oa_attendance_covers_leave_type_check
  CHECK ((kind = 'leave' AND (leave_type_id IS NOT NULL OR tech_leave_id IS NOT NULL)) OR (kind <> 'leave' AND leave_type_id IS NULL)) NOT VALID;

-- 3. 断点 5：将休息按摩直连下单的 queued 与历史撤销状态回填至 guest_massage_orders，废除并清空旧座位屏 seat_orders
ALTER TABLE guest_massage_orders ADD COLUMN queued boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN guest_massage_orders.queued IS '休息按摩直连下单时技师正在忙，排该技师的下一钟（迁移 1072 自 seat_orders.queued 接管）';

UPDATE guest_massage_orders g
SET queued = s.queued,
    status = CASE WHEN s.status = 'cancelled' AND g.status = 'dispatched' THEN 'cancelled' ELSE g.status END,
    cancelled_by = CASE WHEN s.status = 'cancelled' AND g.cancelled_by IS NULL THEN s.cancelled_by ELSE g.cancelled_by END,
    cancelled_at = CASE WHEN s.status = 'cancelled' AND g.cancelled_at IS NULL THEN s.cancelled_at ELSE g.cancelled_at END,
    cancel_reason = CASE WHEN s.status = 'cancelled' AND g.cancel_reason = '' THEN s.cancel_reason ELSE g.cancel_reason END
FROM seat_orders s
WHERE g.seat_order_id = s.id;

-- 风险已知：店主 2026-12-22 拍板废除旧座位屏并清空云端旧座位屏数据、只保留新双 APK；已将 seat_orders.queued 及历史撤销状态回填至 guest_massage_orders，删除外键列不影响钟单、账单明细与双 APK 订单。
ALTER TABLE guest_massage_orders DROP COLUMN IF EXISTS seat_order_id;

-- 风险已知：店主 2026-12-22 拍板废除并清空旧座位屏在云端的数据、只保留新双 APK；旧座位屏页面与接口已下线，其派出的钟单（technician_sessions）、账单明细（bill_lines）、双 APK 订单（guest_massage_orders）与审计记录均完整保留，不删资金与业务账本。
DROP TABLE IF EXISTS seat_orders;
