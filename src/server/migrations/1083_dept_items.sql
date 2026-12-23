-- 部门自己的东西管得清（店主 2026-12-23，设计见 docs/DEPT_ITEMS.md）：
--   ① virtual_assets：部门自己买的虚拟资产（软件、会员、账号、域名）——部门员工登记、部门主管确认，不进库存；
--      记保管人、费用、到期日，到期前提醒保管人选「续费」或「停用」；不存密码。virtual_asset_events 是它的变动记录（只追加）；
--   ② dept_returns / dept_return_lines：部门退库申请——部门选物料、数量、原因，库管收到实物、填实收数量以后才开「领料退回」单
--      （部门小仓出、总仓进）；库管没收到可以退回申请，提单人在库管处理前可以撤回；
--   ③ inv_docs.dept_return_id：由退库申请开出的领料退回单。这种单没有原领料单（东西可能是初始库存、急采、自购来的），
--      所以把「领料退回必须有原单」放宽成「有原单，或由退库申请开出」；
--   ④ 操作编号加两类：virtual_asset、dept_return（在当时的约束上追加，不照旧名单重建）。
-- 外键、CHECK 先 NOT VALID，1084 再 VALIDATE；外键各建索引。
-- 风险已知：只加表、加一个可空列；inv_docs 的一条约束只放宽、现有数据照旧满足，不改任何已有数据。
-- 回滚：先 docs/rollback/1084_dept_items_validate.down.sql，再 docs/rollback/1083_dept_items.down.sql。

-- ───────────── ① 虚拟资产 ─────────────
CREATE TABLE virtual_assets (
  id                    bigserial PRIMARY KEY,
  asset_no              text NOT NULL,
  department_id         bigint NOT NULL,
  name                  text NOT NULL,
  kind                  text NOT NULL,
  platform              text NOT NULL DEFAULT '',
  account               text NOT NULL DEFAULT '',
  keeper_id             bigint NOT NULL,
  cost_cents            bigint NOT NULL,
  bought_on             date NOT NULL,
  expires_on            date,
  remind_days           integer NOT NULL DEFAULT 15,
  note                  text NOT NULL DEFAULT '',
  status                text NOT NULL DEFAULT 'pending',
  returned_reason       text NOT NULL DEFAULT '',
  version               integer NOT NULL DEFAULT 1,
  created_by            bigint NOT NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  confirmed_by          bigint,
  confirmed_at          timestamptz,
  stopped_by            bigint,
  stopped_at            timestamptz,
  stop_reason           text NOT NULL DEFAULT '',
  reminded_for          date,
  expired_notified_for  date,
  updated_at            timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE virtual_assets ADD CONSTRAINT virtual_assets_department_id_fkey FOREIGN KEY (department_id) REFERENCES departments (id) NOT VALID;
ALTER TABLE virtual_assets ADD CONSTRAINT virtual_assets_keeper_id_fkey FOREIGN KEY (keeper_id) REFERENCES staff (id) NOT VALID;
ALTER TABLE virtual_assets ADD CONSTRAINT virtual_assets_created_by_fkey FOREIGN KEY (created_by) REFERENCES staff (id) NOT VALID;
ALTER TABLE virtual_assets ADD CONSTRAINT virtual_assets_confirmed_by_fkey FOREIGN KEY (confirmed_by) REFERENCES staff (id) NOT VALID;
ALTER TABLE virtual_assets ADD CONSTRAINT virtual_assets_stopped_by_fkey FOREIGN KEY (stopped_by) REFERENCES staff (id) NOT VALID;
ALTER TABLE virtual_assets ADD CONSTRAINT virtual_assets_name_check CHECK (char_length(name) BETWEEN 1 AND 60) NOT VALID;
ALTER TABLE virtual_assets ADD CONSTRAINT virtual_assets_kind_check CHECK (kind IN ('software', 'membership', 'account', 'domain', 'other')) NOT VALID;
ALTER TABLE virtual_assets ADD CONSTRAINT virtual_assets_text_check
  CHECK (char_length(platform) <= 40 AND char_length(account) <= 60 AND char_length(note) <= 200 AND char_length(returned_reason) <= 200 AND char_length(stop_reason) <= 200) NOT VALID;
ALTER TABLE virtual_assets ADD CONSTRAINT virtual_assets_cost_check CHECK (cost_cents >= 0) NOT VALID;
ALTER TABLE virtual_assets ADD CONSTRAINT virtual_assets_expires_check CHECK (expires_on IS NULL OR expires_on >= bought_on) NOT VALID;
ALTER TABLE virtual_assets ADD CONSTRAINT virtual_assets_remind_check CHECK (remind_days BETWEEN 1 AND 90) NOT VALID;
ALTER TABLE virtual_assets ADD CONSTRAINT virtual_assets_status_check CHECK (status IN ('pending', 'returned', 'active', 'stopped', 'cancelled')) NOT VALID;
ALTER TABLE virtual_assets ADD CONSTRAINT virtual_assets_confirmed_check
  CHECK (status NOT IN ('active', 'stopped') OR (confirmed_by IS NOT NULL AND confirmed_at IS NOT NULL)) NOT VALID;
ALTER TABLE virtual_assets ADD CONSTRAINT virtual_assets_stopped_check
  CHECK ((status = 'stopped') = (stopped_at IS NOT NULL) AND (stopped_at IS NULL) = (stopped_by IS NULL)) NOT VALID;
CREATE UNIQUE INDEX virtual_assets_asset_no_uq ON virtual_assets (asset_no);
CREATE INDEX virtual_assets_department_id_fk_idx ON virtual_assets (department_id, status);
CREATE INDEX virtual_assets_keeper_id_fk_idx ON virtual_assets (keeper_id);
CREATE INDEX virtual_assets_created_by_fk_idx ON virtual_assets (created_by);
CREATE INDEX virtual_assets_confirmed_by_fk_idx ON virtual_assets (confirmed_by) WHERE confirmed_by IS NOT NULL;
CREATE INDEX virtual_assets_stopped_by_fk_idx ON virtual_assets (stopped_by) WHERE stopped_by IS NOT NULL;
CREATE INDEX virtual_assets_expiring_idx ON virtual_assets (expires_on) WHERE status = 'active' AND expires_on IS NOT NULL;
COMMENT ON TABLE virtual_assets IS '部门的虚拟资产（软件、会员、账号、域名）：部门员工登记、部门主管确认，不进库存；不存密码';
COMMENT ON COLUMN virtual_assets.asset_no IS '编号：XN + 登记日期 + 序号';
COMMENT ON COLUMN virtual_assets.kind IS 'software 软件 / membership 会员 / account 账号 / domain 域名 / other 其他';
COMMENT ON COLUMN virtual_assets.platform IS '平台或供应商（在哪里买的）';
COMMENT ON COLUMN virtual_assets.account IS '登录名或账号（只记账号，不记密码）';
COMMENT ON COLUMN virtual_assets.keeper_id IS '保管人：到期前提醒他选续费或停用';
COMMENT ON COLUMN virtual_assets.cost_cents IS '最近一次购买或续费的费用（分）；每次续费的费用在变动记录里';
COMMENT ON COLUMN virtual_assets.expires_on IS '到期日（门店时区的日子）；空为长期有效';
COMMENT ON COLUMN virtual_assets.remind_days IS '到期前几天开始提醒';
COMMENT ON COLUMN virtual_assets.status IS 'pending 待主管确认 / returned 主管退回修改 / active 在用 / stopped 已停用 / cancelled 登记人撤回';
COMMENT ON COLUMN virtual_assets.reminded_for IS '已经按哪个到期日发过「快到期」提醒（续费改了到期日会再提醒）';
COMMENT ON COLUMN virtual_assets.expired_notified_for IS '已经按哪个到期日发过「已到期」提醒';

CREATE TABLE virtual_asset_events (
  id          bigserial PRIMARY KEY,
  asset_id    bigint NOT NULL,
  kind        text NOT NULL,
  detail      jsonb NOT NULL DEFAULT '{}'::jsonb,
  cost_cents  bigint,
  note        text NOT NULL DEFAULT '',
  created_by  bigint NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE virtual_asset_events ADD CONSTRAINT virtual_asset_events_asset_id_fkey FOREIGN KEY (asset_id) REFERENCES virtual_assets (id) NOT VALID;
ALTER TABLE virtual_asset_events ADD CONSTRAINT virtual_asset_events_created_by_fkey FOREIGN KEY (created_by) REFERENCES staff (id) NOT VALID;
ALTER TABLE virtual_asset_events ADD CONSTRAINT virtual_asset_events_kind_check
  CHECK (kind IN ('create', 'edit', 'confirm', 'return', 'cancel', 'renew', 'stop')) NOT VALID;
ALTER TABLE virtual_asset_events ADD CONSTRAINT virtual_asset_events_detail_check CHECK (jsonb_typeof(detail) = 'object') NOT VALID;
ALTER TABLE virtual_asset_events ADD CONSTRAINT virtual_asset_events_cost_check CHECK (cost_cents IS NULL OR cost_cents >= 0) NOT VALID;
ALTER TABLE virtual_asset_events ADD CONSTRAINT virtual_asset_events_note_check CHECK (char_length(note) <= 200) NOT VALID;
CREATE INDEX virtual_asset_events_asset_id_fk_idx ON virtual_asset_events (asset_id, id);
CREATE INDEX virtual_asset_events_created_by_fk_idx ON virtual_asset_events (created_by);
CREATE TRIGGER virtual_asset_events_append_only BEFORE UPDATE OR DELETE ON virtual_asset_events
  FOR EACH ROW EXECUTE FUNCTION yuzu_forbid_mutation();
COMMENT ON TABLE virtual_asset_events IS '虚拟资产的变动记录（只追加）：登记、修改、确认、退回、撤回、续费、停用';
COMMENT ON COLUMN virtual_asset_events.detail IS '改了什么：{ 字段: { from, to } }；续费记新旧到期日';
COMMENT ON COLUMN virtual_asset_events.cost_cents IS '这一次花的钱（分）：登记、续费时有';

-- ───────────── ② 部门退库申请 ─────────────
CREATE TABLE dept_returns (
  id             bigserial PRIMARY KEY,
  store_id       bigint NOT NULL DEFAULT yuzu_store(),
  return_no      text NOT NULL,
  department_id  bigint NOT NULL,
  warehouse_id   bigint NOT NULL,
  issue_doc_id   bigint,
  reason         text NOT NULL,
  status         text NOT NULL DEFAULT 'submitted',
  next_step      text,
  handle_note    text NOT NULL DEFAULT '',
  created_by     bigint NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  handled_by     bigint,
  handled_at     timestamptz
);
ALTER TABLE dept_returns ADD CONSTRAINT dept_returns_store_id_fkey FOREIGN KEY (store_id) REFERENCES stores (id) NOT VALID;
ALTER TABLE dept_returns ADD CONSTRAINT dept_returns_department_id_fkey FOREIGN KEY (department_id) REFERENCES departments (id) NOT VALID;
ALTER TABLE dept_returns ADD CONSTRAINT dept_returns_warehouse_id_fkey FOREIGN KEY (warehouse_id) REFERENCES warehouses (id) NOT VALID;
ALTER TABLE dept_returns ADD CONSTRAINT dept_returns_issue_doc_id_fkey FOREIGN KEY (issue_doc_id) REFERENCES inv_docs (id) NOT VALID;
ALTER TABLE dept_returns ADD CONSTRAINT dept_returns_created_by_fkey FOREIGN KEY (created_by) REFERENCES staff (id) NOT VALID;
ALTER TABLE dept_returns ADD CONSTRAINT dept_returns_handled_by_fkey FOREIGN KEY (handled_by) REFERENCES staff (id) NOT VALID;
ALTER TABLE dept_returns ADD CONSTRAINT dept_returns_text_check CHECK (char_length(reason) BETWEEN 2 AND 200 AND char_length(handle_note) <= 200) NOT VALID;
ALTER TABLE dept_returns ADD CONSTRAINT dept_returns_status_check CHECK (status IN ('submitted', 'received', 'rejected', 'cancelled')) NOT VALID;
ALTER TABLE dept_returns ADD CONSTRAINT dept_returns_next_step_check CHECK ((status = 'received') = (next_step IS NOT NULL) AND next_step IN ('keep', 'supplier')) NOT VALID;
ALTER TABLE dept_returns ADD CONSTRAINT dept_returns_handled_check CHECK ((status = 'submitted') = (handled_at IS NULL) AND (handled_at IS NULL) = (handled_by IS NULL)) NOT VALID;
CREATE UNIQUE INDEX dept_returns_return_no_uq ON dept_returns (return_no);
CREATE INDEX dept_returns_store_id_fk_idx ON dept_returns (store_id, status);
CREATE INDEX dept_returns_department_id_fk_idx ON dept_returns (department_id, id);
CREATE INDEX dept_returns_warehouse_id_fk_idx ON dept_returns (warehouse_id, status);
CREATE INDEX dept_returns_issue_doc_id_fk_idx ON dept_returns (issue_doc_id) WHERE issue_doc_id IS NOT NULL;
CREATE INDEX dept_returns_created_by_fk_idx ON dept_returns (created_by);
CREATE INDEX dept_returns_handled_by_fk_idx ON dept_returns (handled_by) WHERE handled_by IS NOT NULL;
COMMENT ON TABLE dept_returns IS '部门退库申请：部门提、库管收到实物填实收后开领料退回单（部门小仓出、总仓进）；没有金额列';
COMMENT ON COLUMN dept_returns.return_no IS '编号：TK + 日期 + 序号';
COMMENT ON COLUMN dept_returns.issue_doc_id IS '从哪张领料单上点的退库（只作说明，不按那张单核对数量）；从结存里直接退的为空';
COMMENT ON COLUMN dept_returns.status IS 'submitted 待库管收货 / received 库管已收 / rejected 库管退回申请 / cancelled 部门撤回';
COMMENT ON COLUMN dept_returns.next_step IS '库管收下以后：keep 留在总仓 / supplier 准备退供应商（退供应商仍按原收货单另开）';

CREATE TABLE dept_return_lines (
  id              bigserial PRIMARY KEY,
  return_id       bigint NOT NULL,
  line_no         integer NOT NULL,
  material_id     bigint NOT NULL,
  qty_milli       bigint NOT NULL,
  received_milli  bigint,
  note            text NOT NULL DEFAULT ''
);
ALTER TABLE dept_return_lines ADD CONSTRAINT dept_return_lines_return_id_fkey FOREIGN KEY (return_id) REFERENCES dept_returns (id) NOT VALID;
ALTER TABLE dept_return_lines ADD CONSTRAINT dept_return_lines_material_id_fkey FOREIGN KEY (material_id) REFERENCES materials (id) NOT VALID;
ALTER TABLE dept_return_lines ADD CONSTRAINT dept_return_lines_qty_check CHECK (qty_milli > 0 AND (received_milli IS NULL OR received_milli BETWEEN 0 AND qty_milli)) NOT VALID;
ALTER TABLE dept_return_lines ADD CONSTRAINT dept_return_lines_note_check CHECK (char_length(note) <= 100) NOT VALID;
CREATE UNIQUE INDEX dept_return_lines_material_uq ON dept_return_lines (return_id, material_id);
CREATE INDEX dept_return_lines_material_id_fk_idx ON dept_return_lines (material_id);
COMMENT ON TABLE dept_return_lines IS '部门退库申请的明细：申请数量与库管实收数量';
COMMENT ON COLUMN dept_return_lines.qty_milli IS '部门申请退的数量（库存单位，千分之一）';
COMMENT ON COLUMN dept_return_lines.received_milli IS '库管实收的数量（库存单位，千分之一）；没处理时为空，没收到的记 0';

-- ───────────── ③ 由退库申请开出的领料退回单 ─────────────
ALTER TABLE inv_docs ADD COLUMN dept_return_id bigint;
ALTER TABLE inv_docs ADD CONSTRAINT inv_docs_dept_return_id_fkey FOREIGN KEY (dept_return_id) REFERENCES dept_returns (id) NOT VALID;
ALTER TABLE inv_docs ADD CONSTRAINT inv_docs_dept_return_kind_check
  CHECK (dept_return_id IS NULL OR (doc_type = 'issue_return' AND source_doc_id IS NULL AND warehouse_id IS NOT NULL AND warehouse_id <> 1)) NOT VALID;
CREATE UNIQUE INDEX inv_docs_dept_return_id_uq ON inv_docs (dept_return_id) WHERE dept_return_id IS NOT NULL;
COMMENT ON COLUMN inv_docs.dept_return_id IS '由哪张部门退库申请开出的领料退回单（没有原领料单，数量按库管实收）';
DO $$
DECLARE cname text;
BEGIN
  SELECT conname INTO cname FROM pg_constraint
   WHERE conrelid = 'inv_docs'::regclass AND contype = 'c'
     AND pg_get_expr(conbin, conrelid) = '((doc_type <> ''issue_return''::text) OR (source_doc_id IS NOT NULL))';
  IF cname IS NULL THEN RAISE EXCEPTION '找不到「领料退回必须有原单」的约束'; END IF;
  EXECUTE format('ALTER TABLE inv_docs DROP CONSTRAINT %I', cname);
END $$;
ALTER TABLE inv_docs ADD CONSTRAINT inv_docs_issue_return_source_check
  CHECK (doc_type <> 'issue_return' OR source_doc_id IS NOT NULL OR dept_return_id IS NOT NULL) NOT VALID;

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
      'ALTER TABLE %I ADD CONSTRAINT %I CHECK ((%s) OR op_type IN (''virtual_asset'', ''dept_return'')) NOT VALID',
      t,
      t || '_op_type_check',
      expression
    );
  END LOOP;
END $$;
