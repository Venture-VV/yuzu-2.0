-- 03 / 25 / 26 / 33 采购跨入口核对（docs/APPROVAL_V4.md 第 7 节）。
-- 旧单按历史含税参考价核算。新单记录未税单价、税率和运费，按申请日计。
-- 回滚见 docs/rollback/1054_gf_petty_sources.down.sql。
CREATE TABLE gf_petty_aliases (
  entity_id bigint NOT NULL,
  name_key text NOT NULL,
  supplier_id bigint NOT NULL,
  created_by bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (entity_id, name_key)
);
COMMENT ON TABLE gf_petty_aliases IS '同一经营主体内核定的供应商别名，跨门店累计。只追加，重名冲突交供应链核实。';
CREATE INDEX gf_petty_aliases_supplier ON gf_petty_aliases(supplier_id);
CREATE TRIGGER gf_petty_aliases_immutable BEFORE UPDATE OR DELETE ON gf_petty_aliases FOR EACH ROW EXECUTE FUNCTION yuzu_forbid_mutation();
ALTER TABLE gf_petty_aliases ADD CONSTRAINT gf_alias_entity FOREIGN KEY (entity_id) REFERENCES legal_entities(id) NOT VALID;
ALTER TABLE gf_petty_aliases ADD CONSTRAINT gf_alias_supplier FOREIGN KEY (supplier_id) REFERENCES suppliers(id) NOT VALID;
ALTER TABLE gf_petty_aliases ADD CONSTRAINT gf_alias_operator FOREIGN KEY (created_by) REFERENCES staff(id) NOT VALID;
ALTER TABLE gf_petty_aliases ADD CONSTRAINT gf_alias_name CHECK (btrim(name_key) <> '') NOT VALID;

ALTER TABLE purchase_requests ADD COLUMN petty_day date, ADD COLUMN petty_buyer_dept bigint, ADD COLUMN petty_source jsonb;
ALTER TABLE purchase_request_lines ADD COLUMN petty_unit_cents bigint;
ALTER TABLE erp_drafts ADD COLUMN petty_source jsonb;
COMMENT ON COLUMN purchase_requests.petty_day IS '部门备用金申请自然日（门店时区）。退回重提不变';
COMMENT ON COLUMN purchase_requests.petty_buyer_dept IS '提交时经办人所在部门，按提交时身份核算采购部门日限';
COMMENT ON COLUMN purchase_request_lines.petty_unit_cents IS '商城备用金申请时的未税单价（分）。空值使用原含税参考价';
COMMENT ON COLUMN erp_drafts.petty_source IS '从零采转来时的原始材料，仅本人草稿可见';
COMMENT ON COLUMN purchase_requests.petty_source IS '从零采转来的原始材料，受采购需求权限约束';
ALTER TABLE purchase_request_lines ADD CONSTRAINT gf_petty_unit CHECK (petty_unit_cents IS NULL OR petty_unit_cents > 0) NOT VALID;
ALTER TABLE purchase_requests ADD CONSTRAINT gf_petty_buyer FOREIGN KEY (petty_buyer_dept) REFERENCES departments(id) NOT VALID;
