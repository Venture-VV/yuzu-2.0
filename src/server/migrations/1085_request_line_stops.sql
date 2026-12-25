-- 申请后终止（店主 2026-12-23，设计见 docs/DEPT_ITEMS.md 第 4 节）：已经通过的采购需求，部门可以只终止自己那几行。
--   ① request_line_stops：一行一次终止申请。没下单的由部门主管或采购确认，已下单的由采购问过供应商再确认；
--      终止的是这一行还没到的全部；同一行只有一条在等确认或已经终止；处理过的不再改；
--   ② purchase_order_lines.stopped_milli：这一行采购单已经终止、不再要的数量（库存单位）。订购数量、金额不改，
--      「还要到多少」= 订购 − 已终止 − 已收；合并采购的行只减终止的那一份，不影响别的部门；
--   ③ 采购单确认以后明细仍然不能改，只放行一种：stopped_milli 往上加、别的列一个都不变；
--   ④ 操作编号加一类 request_stop（在当时的约束上追加，不照旧名单重建）。
-- 外键、CHECK 先 NOT VALID，1086 再 VALIDATE；外键各建索引。
-- 风险已知：purchase_order_lines 加一个带常量默认值的列，不重写表；守卫函数只多放行上面那一种改动，其余照旧拒绝；不改任何已有数据。
-- 回滚：先 docs/rollback/1086_request_line_stops_validate.down.sql，再 docs/rollback/1085_request_line_stops.down.sql。

-- ───────────── ① 终止申请 ─────────────
CREATE TABLE request_line_stops (
  id               bigserial PRIMARY KEY,
  request_id       bigint NOT NULL,
  request_line_id  bigint NOT NULL,
  po_line_id       bigint,
  stage            text,
  status           text NOT NULL DEFAULT 'pending',
  reason           text NOT NULL,
  qty_milli        bigint,
  base_milli       bigint,
  requested_by     bigint NOT NULL,
  requested_at     timestamptz NOT NULL DEFAULT now(),
  decided_by       bigint,
  decided_at       timestamptz,
  decide_note      text NOT NULL DEFAULT ''
);
ALTER TABLE request_line_stops ADD CONSTRAINT request_line_stops_request_id_fkey FOREIGN KEY (request_id) REFERENCES purchase_requests (id) NOT VALID;
ALTER TABLE request_line_stops ADD CONSTRAINT request_line_stops_request_line_id_fkey FOREIGN KEY (request_line_id) REFERENCES purchase_request_lines (id) NOT VALID;
ALTER TABLE request_line_stops ADD CONSTRAINT request_line_stops_po_line_id_fkey FOREIGN KEY (po_line_id) REFERENCES purchase_order_lines (id) NOT VALID;
ALTER TABLE request_line_stops ADD CONSTRAINT request_line_stops_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES staff (id) NOT VALID;
ALTER TABLE request_line_stops ADD CONSTRAINT request_line_stops_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES staff (id) NOT VALID;
ALTER TABLE request_line_stops ADD CONSTRAINT request_line_stops_status_check CHECK (status IN ('pending', 'approved', 'declined', 'withdrawn')) NOT VALID;
ALTER TABLE request_line_stops ADD CONSTRAINT request_line_stops_text_check CHECK (char_length(reason) BETWEEN 2 AND 200 AND char_length(decide_note) <= 200) NOT VALID;
ALTER TABLE request_line_stops ADD CONSTRAINT request_line_stops_decided_check
  CHECK ((status = 'pending') = (decided_at IS NULL) AND (decided_at IS NULL) = (decided_by IS NULL)) NOT VALID;
-- 终止了的才有阶段与数量：没下单的没有采购单行、整行结束；已下单的有采购单行与终止数量
ALTER TABLE request_line_stops ADD CONSTRAINT request_line_stops_approved_check CHECK (
  CASE WHEN status = 'approved'
       THEN qty_milli IS NOT NULL AND qty_milli > 0 AND stage IS NOT NULL
            AND ((stage = 'unordered' AND po_line_id IS NULL AND base_milli IS NULL)
              OR (stage = 'ordered' AND po_line_id IS NOT NULL AND base_milli IS NOT NULL AND base_milli >= 0))
       ELSE stage IS NULL AND po_line_id IS NULL AND qty_milli IS NULL AND base_milli IS NULL END) NOT VALID;
CREATE UNIQUE INDEX request_line_stops_live_uq ON request_line_stops (request_line_id) WHERE status IN ('pending', 'approved');
CREATE INDEX request_line_stops_request_line_id_fk_idx ON request_line_stops (request_line_id, status);
CREATE INDEX request_line_stops_request_id_fk_idx ON request_line_stops (request_id, status);
CREATE INDEX request_line_stops_po_line_id_fk_idx ON request_line_stops (po_line_id) WHERE po_line_id IS NOT NULL;
CREATE INDEX request_line_stops_requested_by_fk_idx ON request_line_stops (requested_by);
CREATE INDEX request_line_stops_decided_by_fk_idx ON request_line_stops (decided_by) WHERE decided_by IS NOT NULL;
COMMENT ON TABLE request_line_stops IS '需求行的终止申请：部门申请、主管或采购确认；没有金额列';
COMMENT ON COLUMN request_line_stops.stage IS '确认终止时这一行走到哪：unordered 还没下单 / ordered 已下单、没到货；没确认的为空';
COMMENT ON COLUMN request_line_stops.status IS 'pending 等确认 / approved 已终止 / declined 没同意 / withdrawn 申请人撤回';
COMMENT ON COLUMN request_line_stops.qty_milli IS '需求行少要了多少（需求行的单位，千分之一）；没确认的为空';
COMMENT ON COLUMN request_line_stops.base_milli IS '采购单行少到多少（库存单位，千分之一），同时加在 purchase_order_lines.stopped_milli 上；没下单的为空，采购单已关闭或订的只够别的部门用的为 0';

-- 处理过的终止申请不能再改，也不能删；还在等的只能改成处理结果
CREATE FUNCTION yuzu_request_line_stop_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '终止记录不能删除' USING ERRCODE = 'P0001';
  END IF;
  IF OLD.status <> 'pending' THEN
    RAISE EXCEPTION '处理过的终止记录不能再改' USING ERRCODE = 'P0001';
  END IF;
  IF (NEW.id, NEW.request_id, NEW.request_line_id, NEW.reason, NEW.requested_by, NEW.requested_at)
     IS DISTINCT FROM (OLD.id, OLD.request_id, OLD.request_line_id, OLD.reason, OLD.requested_by, OLD.requested_at) THEN
    RAISE EXCEPTION '终止申请的内容不能改，请撤回后重新申请' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER request_line_stops_guard BEFORE UPDATE OR DELETE ON request_line_stops
  FOR EACH ROW EXECUTE FUNCTION yuzu_request_line_stop_guard();

-- ───────────── ② 采购单行已终止的数量 ─────────────
ALTER TABLE purchase_order_lines ADD COLUMN stopped_milli bigint NOT NULL DEFAULT 0;
ALTER TABLE purchase_order_lines ADD CONSTRAINT purchase_order_lines_stopped_check CHECK (stopped_milli BETWEEN 0 AND base_qty_milli) NOT VALID;
COMMENT ON COLUMN purchase_order_lines.stopped_milli IS '部门终止、不再要的数量（库存单位，千分之一）：等于这一行已确认的终止记录之和；还要到的 = 订购 − 已终止 − 已收';

-- ───────────── ③ 确认后的采购单只放行「终止数量往上加」 ─────────────
CREATE OR REPLACE FUNCTION yuzu_po_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  po_status text;
BEGIN
  SELECT status INTO po_status FROM purchase_orders WHERE id = COALESCE(NEW.po_id, OLD.po_id);
  IF po_status = 'approved' AND TG_OP = 'UPDATE' THEN
    IF NEW.stopped_milli > OLD.stopped_milli AND (to_jsonb(NEW) - 'stopped_milli') = (to_jsonb(OLD) - 'stopped_milli') THEN
      RETURN NEW;
    END IF;
  END IF;
  IF po_status IN ('approved', 'closed', 'cancelled') THEN
    RAISE EXCEPTION '采购单当前状态不能修改明细' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END $$;

-- ───────────── ④ 操作编号的类型 ─────────────
DO $$
DECLARE
  t text;
  expression text;
BEGIN
  FOREACH t IN ARRAY ARRAY['idempotency_keys', 'op_fences'] LOOP
    SELECT pg_get_expr(conbin, conrelid) INTO expression
      FROM pg_constraint
     WHERE conrelid = t::regclass AND conname = t || '_op_type_check';
    IF expression IS NULL THEN
      RAISE EXCEPTION '找不到 %.%_op_type_check 约束', t, t;
    END IF;
    EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', t, t || '_op_type_check');
    EXECUTE format(
      'ALTER TABLE %I ADD CONSTRAINT %I CHECK ((%s) OR op_type IN (''request_stop'')) NOT VALID',
      t,
      t || '_op_type_check',
      expression
    );
  END LOOP;
END $$;
