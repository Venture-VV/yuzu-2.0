-- ERP/OA C 41、42。自购验收、收货与备用金冲抵按原事项串联，部门周公示按现有部门额度共享。
-- 风险已知：建新表并追加自购收货依据。旧验收标记不推断实物或补记资金，历史票号仍查原单。
-- 回滚：docs/rollback/1052_gf_petty_stock.down.sql。

CREATE TABLE gf_petty_deliveries (
  id bigserial PRIMARY KEY,
  doc_id bigint NOT NULL,
  receiver_id bigint NOT NULL,
  capacity text NOT NULL,
  advance_id bigint NOT NULL,
  store_id bigint NOT NULL DEFAULT yuzu_store(),
  created_by bigint NOT NULL,
  client_key uuid UNIQUE NOT NULL,
  request_hash text NOT NULL,
  UNIQUE (doc_id, id, receiver_id, advance_id, store_id),
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE gf_petty_deliveries IS '自购指定的收货人或使用人及原打款，改派保留前次记录';
CREATE INDEX gf_petty_deliveries_store_id_idx ON gf_petty_deliveries (store_id);
CREATE INDEX gf_petty_deliveries_created_by_idx ON gf_petty_deliveries (created_by);
CREATE INDEX gf_petty_deliveries_receiver_id_idx ON gf_petty_deliveries (receiver_id);
CREATE INDEX gf_petty_deliveries_advance_id_idx ON gf_petty_deliveries (advance_id);
ALTER TABLE gf_petty_deliveries ADD CONSTRAINT gf_petty_deliveries_role_check CHECK (capacity IN ('receiver','user') AND receiver_id <> created_by) NOT VALID;
ALTER TABLE gf_petty_deliveries ADD CONSTRAINT gf_petty_deliveries_store_id_fk FOREIGN KEY (store_id) REFERENCES stores (id) NOT VALID;
ALTER TABLE gf_petty_deliveries ADD CONSTRAINT gf_petty_deliveries_doc_id_fk FOREIGN KEY (doc_id) REFERENCES gf_docs (id) NOT VALID;
ALTER TABLE gf_petty_deliveries ADD CONSTRAINT gf_petty_deliveries_created_by_fk FOREIGN KEY (created_by) REFERENCES staff (id) NOT VALID;
ALTER TABLE gf_petty_deliveries ADD CONSTRAINT gf_petty_deliveries_receiver_id_fk FOREIGN KEY (receiver_id) REFERENCES staff (id) NOT VALID;
ALTER TABLE gf_petty_deliveries ADD CONSTRAINT gf_petty_deliveries_advance_id_fk FOREIGN KEY (advance_id) REFERENCES petty_advances (id) NOT VALID;
CREATE TRIGGER gf_petty_deliveries_append_only BEFORE UPDATE OR DELETE ON gf_petty_deliveries FOR EACH ROW EXECUTE FUNCTION yuzu_forbid_mutation();

CREATE TABLE gf_petty_receipts (
  doc_id bigint PRIMARY KEY,
  delivery_id bigint NOT NULL UNIQUE,
  receipt_id bigint NOT NULL UNIQUE,
  advance_id bigint NOT NULL,
  amount_cents bigint NOT NULL,
  store_id bigint NOT NULL DEFAULT yuzu_store(),
  created_by bigint NOT NULL,
  client_key uuid UNIQUE NOT NULL,
  request_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE gf_petty_receipts IS '自购验收关联的 ERP 小仓收货单与原打款，待票时保留占用';
COMMENT ON COLUMN gf_petty_receipts.amount_cents IS '验收实付金额（分）';
CREATE INDEX gf_petty_receipts_assignment_idx ON gf_petty_receipts (doc_id, delivery_id, created_by, advance_id, store_id);
CREATE INDEX gf_petty_receipts_store_id_idx ON gf_petty_receipts (store_id);
CREATE INDEX gf_petty_receipts_created_by_idx ON gf_petty_receipts (created_by);
CREATE INDEX gf_petty_receipts_advance_id_idx ON gf_petty_receipts (advance_id);
ALTER TABLE gf_petty_receipts ADD CONSTRAINT gf_petty_receipts_amount_check CHECK (amount_cents > 0) NOT VALID;
ALTER TABLE gf_petty_receipts ADD CONSTRAINT gf_petty_receipts_store_id_fk FOREIGN KEY (store_id) REFERENCES stores (id) NOT VALID;
ALTER TABLE gf_petty_receipts ADD CONSTRAINT gf_petty_receipts_doc_id_fk FOREIGN KEY (doc_id) REFERENCES gf_docs (id) NOT VALID;
ALTER TABLE gf_petty_receipts ADD CONSTRAINT gf_petty_receipts_created_by_fk FOREIGN KEY (created_by) REFERENCES staff (id) NOT VALID;
ALTER TABLE gf_petty_receipts ADD CONSTRAINT gf_petty_receipts_delivery_id_fk FOREIGN KEY (doc_id, delivery_id, created_by, advance_id, store_id)
  REFERENCES gf_petty_deliveries (doc_id, id, receiver_id, advance_id, store_id) NOT VALID;
ALTER TABLE gf_petty_receipts ADD CONSTRAINT gf_petty_receipts_receipt_id_fk FOREIGN KEY (receipt_id) REFERENCES inv_docs (id) NOT VALID;
ALTER TABLE gf_petty_receipts ADD CONSTRAINT gf_petty_receipts_advance_id_fk FOREIGN KEY (advance_id) REFERENCES petty_advances (id) NOT VALID;
CREATE TRIGGER gf_petty_receipts_append_only BEFORE UPDATE OR DELETE ON gf_petty_receipts FOR EACH ROW EXECUTE FUNCTION yuzu_forbid_mutation();

CREATE TABLE gf_petty_offsets (
  doc_id bigint PRIMARY KEY,
  invoice_no text NOT NULL,
  invoice_key text NOT NULL UNIQUE,
  offset_date date NOT NULL,
  store_id bigint NOT NULL DEFAULT yuzu_store(),
  created_by bigint NOT NULL,
  client_key uuid UNIQUE NOT NULL,
  request_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE gf_petty_offsets IS '原备用金发票冲抵，金额和打款取原验收，不生成报销单';
CREATE INDEX gf_petty_offsets_store_id_idx ON gf_petty_offsets (store_id);
CREATE INDEX gf_petty_offsets_created_by_idx ON gf_petty_offsets (created_by);
ALTER TABLE gf_petty_offsets ADD CONSTRAINT gf_petty_offsets_receipt_fk FOREIGN KEY (doc_id) REFERENCES gf_petty_receipts (doc_id) NOT VALID;
ALTER TABLE gf_petty_offsets ADD CONSTRAINT gf_petty_offsets_number_check CHECK (char_length(invoice_key) BETWEEN 1 AND 40) NOT VALID;
ALTER TABLE gf_petty_offsets ADD CONSTRAINT gf_petty_offsets_store_id_fk FOREIGN KEY (store_id) REFERENCES stores (id) NOT VALID;
ALTER TABLE gf_petty_offsets ADD CONSTRAINT gf_petty_offsets_doc_id_fk FOREIGN KEY (doc_id) REFERENCES gf_docs (id) NOT VALID;
ALTER TABLE gf_petty_offsets ADD CONSTRAINT gf_petty_offsets_created_by_fk FOREIGN KEY (created_by) REFERENCES staff (id) NOT VALID;
CREATE TRIGGER gf_petty_offsets_append_only BEFORE UPDATE OR DELETE ON gf_petty_offsets FOR EACH ROW EXECUTE FUNCTION yuzu_forbid_mutation();

CREATE TABLE gf_quota_weeks (
  id bigserial PRIMARY KEY,
  department_id bigint NOT NULL,
  week_start date NOT NULL,
  captured_on date NOT NULL,
  snapshot jsonb NOT NULL,
  UNIQUE (department_id, week_start),
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE gf_quota_weeks IS '部门每周额度快照，金额单位分。站内信通过 gf_quota_week 关联';
ALTER TABLE gf_quota_weeks ADD CONSTRAINT gf_quota_weeks_day_check CHECK (extract(isodow FROM week_start) = 1 AND captured_on BETWEEN week_start AND week_start + 6) NOT VALID;
ALTER TABLE gf_quota_weeks ADD CONSTRAINT gf_quota_weeks_shape_check CHECK (jsonb_typeof(snapshot) = 'object') NOT VALID;
ALTER TABLE gf_quota_weeks ADD CONSTRAINT gf_quota_weeks_department_id_fk FOREIGN KEY (department_id) REFERENCES departments (id) NOT VALID;
CREATE TRIGGER gf_quota_weeks_append_only BEFORE UPDATE OR DELETE ON gf_quota_weeks FOR EACH ROW EXECUTE FUNCTION yuzu_forbid_mutation();

-- 700 允许已有自购依据的收货单不挂供应商。41 直接引用已批的自购指派，不建虚构供应商、不补采购单。
-- 风险已知：存量单此列为空，约束保持原义。新列只能用于已确认的现付自购入部门小仓。
ALTER TABLE inv_docs ADD COLUMN gf_delivery_id bigint;
COMMENT ON COLUMN inv_docs.gf_delivery_id IS '业财法负责人自购验收指派。仅供小仓现付收货，不能单独冲销或另补采购单';
ALTER TABLE inv_docs ADD CONSTRAINT inv_docs_gf_delivery_fk FOREIGN KEY (gf_delivery_id) REFERENCES gf_petty_deliveries (id) NOT VALID;
ALTER TABLE inv_docs DROP CONSTRAINT inv_docs_check;
ALTER TABLE inv_docs ADD CONSTRAINT inv_docs_check CHECK (
  (gf_delivery_id IS NULL AND (doc_type <> 'receipt' OR supplier_id IS NOT NULL OR purchase_order_id IS NOT NULL))
  OR (gf_delivery_id IS NOT NULL AND doc_type = 'receipt' AND direct AND no_po AND NOT urgent
      AND purchase_order_id IS NULL AND status = 'confirmed' AND settlement IS NOT DISTINCT FROM 'cash'
      AND warehouse_id IS NOT NULL AND warehouse_id <> 1 AND department_id IS NOT NULL)
) NOT VALID;
