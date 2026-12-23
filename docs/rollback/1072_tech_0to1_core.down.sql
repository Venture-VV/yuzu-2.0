-- 回滚 1072_tech_0to1_core.sql：
--   1. 建回空表 seat_orders 与 guest_massage_orders.seat_order_id（已删除的旧座位屏历史行无法恢复），移除 guest_massage_orders.queued；
--   2. 移除 oa_attendance_covers 技师休假同步行与 tech_leave_id，恢复 approval_id NOT NULL 与原 CHECK 约束；
--   3. 恢复 technician_leaves_range_check 为 92 天上限（若存在超过 92 天的休假单，请先处理后再回滚）；
--   4. 移除 technician_shifts.oa_shift_id；
--   5. 从 position_suggestions 收回本次新增的 ('gmo', 'technician.manage') 与 ('wellness.lead', 'technician.manage')（position_config_log 只追加不删）。

DO $$
BEGIN
  CREATE TABLE IF NOT EXISTS seat_orders (
    id             bigserial PRIMARY KEY,
    store_id       bigint NOT NULL DEFAULT yuzu_store() REFERENCES stores (id),
    terminal_id    bigint NOT NULL REFERENCES room_terminals (id),
    space_id       bigint NOT NULL REFERENCES spaces (id),
    visit_id       bigint NOT NULL REFERENCES visits (id),
    tag_id         bigint NOT NULL REFERENCES hand_tags (id),
    technician_id  bigint NOT NULL REFERENCES technicians (id),
    item_id        bigint NOT NULL REFERENCES service_items (id),
    session_id     bigint NOT NULL REFERENCES technician_sessions (id),
    amount_cents   integer NOT NULL CHECK (amount_cents > 0),
    queued         boolean NOT NULL DEFAULT false,
    status         text NOT NULL DEFAULT 'placed' CHECK (status IN ('placed', 'cancelled')),
    client_key     uuid NOT NULL,
    created_by     bigint NOT NULL REFERENCES staff (id),
    created_at     timestamptz NOT NULL DEFAULT now(),
    cancelled_by   bigint REFERENCES staff (id),
    cancelled_at   timestamptz,
    cancel_reason  text NOT NULL DEFAULT '',
    CONSTRAINT seat_orders_cancel_check CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL) AND (cancelled_at IS NULL) = (cancelled_by IS NULL)),
    CONSTRAINT seat_orders_cancel_reason_check CHECK (CASE WHEN status = 'cancelled' THEN char_length(btrim(cancel_reason)) BETWEEN 2 AND 60 ELSE cancel_reason = '' END)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS seat_orders_client_key_uq ON seat_orders (client_key);
  CREATE UNIQUE INDEX IF NOT EXISTS seat_orders_session_uq ON seat_orders (session_id);
  CREATE INDEX IF NOT EXISTS seat_orders_store_recent_idx ON seat_orders (store_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS seat_orders_store_id_fk_idx ON seat_orders (store_id);
  CREATE INDEX IF NOT EXISTS seat_orders_terminal_id_fk_idx ON seat_orders (terminal_id, id);
  CREATE INDEX IF NOT EXISTS seat_orders_space_id_fk_idx ON seat_orders (space_id);
  CREATE INDEX IF NOT EXISTS seat_orders_visit_id_fk_idx ON seat_orders (visit_id, id);
  CREATE INDEX IF NOT EXISTS seat_orders_tag_id_fk_idx ON seat_orders (tag_id);
  CREATE INDEX IF NOT EXISTS seat_orders_technician_id_fk_idx ON seat_orders (technician_id);
  CREATE INDEX IF NOT EXISTS seat_orders_item_id_fk_idx ON seat_orders (item_id);
  CREATE INDEX IF NOT EXISTS seat_orders_created_by_fk_idx ON seat_orders (created_by);
  CREATE INDEX IF NOT EXISTS seat_orders_cancelled_by_fk_idx ON seat_orders (cancelled_by) WHERE cancelled_by IS NOT NULL;
  COMMENT ON TABLE seat_orders IS '座位屏刷手牌下的单（技师板块第 6 批，JF15–JF17、JF21、JF23–JF25）：挂账 + 点钟派钟同一个事务；钟房 2 分钟内撤销只改状态并记原因、经办人';

  ALTER TABLE guest_massage_orders ADD COLUMN IF NOT EXISTS seat_order_id bigint REFERENCES seat_orders (id);
  CREATE INDEX IF NOT EXISTS guest_massage_orders_seat_order_fk_idx ON guest_massage_orders (seat_order_id) WHERE seat_order_id IS NOT NULL;
  ALTER TABLE guest_massage_orders DROP COLUMN IF EXISTS queued;

  DELETE FROM oa_attendance_covers WHERE tech_leave_id IS NOT NULL;
  ALTER TABLE oa_attendance_covers DROP CONSTRAINT IF EXISTS oa_attendance_covers_source_check;
  ALTER TABLE oa_attendance_covers DROP CONSTRAINT IF EXISTS oa_attendance_covers_leave_type_check;
  DROP INDEX IF EXISTS oa_attendance_covers_tech_leave_date_uq;
  ALTER TABLE oa_attendance_covers DROP CONSTRAINT IF EXISTS oa_attendance_covers_tech_leave_fk;
  ALTER TABLE oa_attendance_covers DROP COLUMN IF EXISTS tech_leave_id;
  ALTER TABLE oa_attendance_covers ALTER COLUMN approval_id SET NOT NULL;
  ALTER TABLE oa_attendance_covers ADD CONSTRAINT oa_attendance_covers_check CHECK ((kind = 'leave') = (leave_type_id IS NOT NULL));

  ALTER TABLE technician_leaves DROP CONSTRAINT IF EXISTS technician_leaves_range_check;
  ALTER TABLE technician_leaves ADD CONSTRAINT technician_leaves_range_check CHECK (to_date >= from_date AND to_date - from_date <= 92);

  DROP INDEX IF EXISTS technician_shifts_oa_shift_id_uq;
  ALTER TABLE technician_shifts DROP CONSTRAINT IF EXISTS technician_shifts_oa_shift_fk;
  ALTER TABLE technician_shifts DROP COLUMN IF EXISTS oa_shift_id;

  DELETE FROM position_suggestions
  WHERE permission = 'technician.manage' AND position_key IN ('gmo', 'wellness.lead');

  DELETE FROM schema_migrations WHERE version = '1072_tech_0to1_core.sql';
END $$;
