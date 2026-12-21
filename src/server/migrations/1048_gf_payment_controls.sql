-- 业财法 B 13、21、24、38。OA 与 ERP 已签合同一对一关联，特批的合同任务与实付补登分开。
-- 只增表，不推断历史授权，不改付款流水。先回滚 docs/rollback/1049_gf_payment_controls_validate.down.sql
-- 再按 docs/rollback/1048_gf_payment_controls.down.sql 的留存条件回退。
CREATE TABLE gf_payment_contracts (
  doc_id bigint PRIMARY KEY,
  contract_id bigint NOT NULL UNIQUE,
  supplier_id bigint NOT NULL,
  entity_id bigint NOT NULL,
  linked_by bigint NOT NULL,
  linked_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE gf_payment_contracts IS '财务核对的合同主编号映射。OA 事项、ERP 合同各只能关联一次，按经营主体核对';
CREATE TRIGGER gf_payment_contracts_append_only BEFORE UPDATE OR DELETE ON gf_payment_contracts FOR EACH ROW EXECUTE FUNCTION yuzu_forbid_mutation();

CREATE TABLE gf_contract_tasks (
  special_id bigint PRIMARY KEY DEFAULT nextval(pg_get_serial_sequence('gf_specials','id')::regclass),
  legacy_id bigint UNIQUE,
  authorization_id bigint UNIQUE,
  store_id bigint NOT NULL DEFAULT yuzu_store(),
  entity_id bigint NOT NULL,
  department_id bigint NOT NULL,
  owner_id bigint NOT NULL,
  approved_on date NOT NULL,
  remind_on date NOT NULL,
  due_on date NOT NULL,
  required boolean NOT NULL,
  reminded_at timestamptz,
  locked_at timestamptz,
  contract_doc_id bigint UNIQUE,
  resolved_at timestamptz,
  resolved_by bigint,
  cancelled boolean NOT NULL DEFAULT false,
  resolution text,
  unlocked_at timestamptz,
  unlocked_by bigint,
  unlock_reason text
);
COMMENT ON TABLE gf_contract_tasks IS '按特批冻结责任部门与合同期限。仅 required 计入后补清单，首次超期即锁，补正与 CFO 解锁分开';
COMMENT ON COLUMN gf_contract_tasks.special_id IS '任务操作号。旧特批沿用原 id，三岗授权从同一序列独立取号，不生成双人特批';
COMMENT ON COLUMN gf_contract_tasks.legacy_id IS '原双人特批 id，与任务操作号相同';
COMMENT ON COLUMN gf_contract_tasks.authorization_id IS '原三岗付款授权的事项 id，OA 与微信共用一份';
CREATE INDEX gf_contract_tasks_due_idx ON gf_contract_tasks (store_id, remind_on) WHERE required AND resolved_at IS NULL;
CREATE INDEX gf_contract_tasks_scope_idx ON gf_contract_tasks (department_id, entity_id, due_on) WHERE required AND unlocked_at IS NULL;
CREATE TRIGGER gf_contract_tasks_no_delete BEFORE DELETE ON gf_contract_tasks FOR EACH ROW EXECUTE FUNCTION yuzu_forbid_delete();

CREATE TABLE gf_payment_control_ops (
  client_key uuid PRIMARY KEY,
  store_id bigint NOT NULL DEFAULT yuzu_store(),
  actor_id bigint NOT NULL,
  request_hash text NOT NULL,
  operation text NOT NULL,
  target_id bigint NOT NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE gf_payment_control_ops IS '付款控制操作回执，只追加。按操作编号、门店、经办人和原请求摘要查回';
CREATE TRIGGER gf_payment_control_ops_append_only BEFORE UPDATE OR DELETE ON gf_payment_control_ops FOR EACH ROW EXECUTE FUNCTION yuzu_forbid_mutation();

CREATE TABLE gf_erp_account_events (
  id bigserial PRIMARY KEY,
  supplier_id bigint,
  contract_id bigint,
  change_doc_id bigint,
  changed_by bigint,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
COMMENT ON TABLE gf_erp_account_events IS 'ERP 或 OA 变更账户的版本事件，不复制完整账号。供应商档案公司共用';
CREATE TRIGGER gf_erp_account_events_append_only BEFORE UPDATE OR DELETE ON gf_erp_account_events FOR EACH ROW EXECUTE FUNCTION yuzu_forbid_mutation();
ALTER TABLE gf_erp_account_events ADD CONSTRAINT gf_erp_account_events_source_check CHECK (num_nonnulls(supplier_id,contract_id)=1) NOT VALID;
ALTER TABLE gf_erp_account_events ADD CONSTRAINT gf_erp_account_events_contract_fk FOREIGN KEY (contract_id) REFERENCES contracts (id) NOT VALID;
CREATE INDEX gf_erp_account_events_contract_idx ON gf_erp_account_events (contract_id, id DESC);
ALTER TABLE gf_erp_account_events ADD CONSTRAINT gf_erp_account_events_supplier_fk FOREIGN KEY (supplier_id) REFERENCES suppliers (id) NOT VALID;
ALTER TABLE gf_erp_account_events ADD CONSTRAINT gf_erp_account_events_change_fk FOREIGN KEY (change_doc_id) REFERENCES gf_docs (id) NOT VALID;
ALTER TABLE gf_erp_account_events ADD CONSTRAINT gf_erp_account_events_changed_by_fk FOREIGN KEY (changed_by) REFERENCES staff (id) NOT VALID;
CREATE INDEX gf_erp_account_events_supplier_idx ON gf_erp_account_events (supplier_id, id DESC);
CREATE INDEX gf_erp_account_events_change_idx ON gf_erp_account_events (change_doc_id);
CREATE INDEX gf_erp_account_events_changed_by_idx ON gf_erp_account_events (changed_by);

-- 供应商档案与导入两条路径共用，首次补录账户沿用原有双人复核。
CREATE FUNCTION yuzu_gf_erp_account_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.bank_account <> '' AND (OLD.bank_account, OLD.bank_payee, OLD.bank_name)
       IS DISTINCT FROM (NEW.bank_account, NEW.bank_payee, NEW.bank_name) THEN
    INSERT INTO gf_erp_account_events (supplier_id,changed_by) VALUES (NEW.id,NEW.bank_changed_by);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER gf_erp_bank_change AFTER UPDATE OF bank_account, bank_payee, bank_name ON suppliers
  FOR EACH ROW EXECUTE FUNCTION yuzu_gf_erp_account_change();

CREATE TABLE gf_erp_account_reviews (
  request_id bigint NOT NULL,
  event_id bigint NOT NULL,
  reviewed_by bigint NOT NULL,
  reviewed_at timestamptz NOT NULL DEFAULT now(),
  bank_verified_at timestamptz NOT NULL,
  PRIMARY KEY (request_id, event_id, bank_verified_at)
);
COMMENT ON TABLE gf_erp_account_reviews IS '跨系统换户后财务逐笔重核的 ERP 在途申请。绑定 OA 变更与 ERP 账户复核版本，只追加';
CREATE TRIGGER gf_erp_account_reviews_append_only BEFORE UPDATE OR DELETE ON gf_erp_account_reviews FOR EACH ROW EXECUTE FUNCTION yuzu_forbid_mutation();

ALTER TABLE gf_contract_tasks ADD CONSTRAINT gf_contract_tasks_dates_check
  CHECK (approved_on < remind_on AND remind_on < due_on) NOT VALID;
ALTER TABLE gf_contract_tasks ADD CONSTRAINT gf_contract_tasks_resolution_check
  CHECK ((resolved_at IS NULL) = (resolved_by IS NULL) AND (resolved_at IS NULL) = (resolution IS NULL)
    AND (resolved_at IS NOT NULL) = (cancelled OR contract_doc_id IS NOT NULL)
    AND NOT (cancelled AND contract_doc_id IS NOT NULL)) NOT VALID;
ALTER TABLE gf_contract_tasks ADD CONSTRAINT gf_contract_tasks_unlock_check
  CHECK ((unlocked_at IS NULL) = (unlocked_by IS NULL) AND (unlocked_at IS NULL) = (unlock_reason IS NULL)
    AND (unlocked_at IS NULL OR (locked_at IS NOT NULL AND resolved_at IS NOT NULL AND unlocked_by <> resolved_by))) NOT VALID;

ALTER TABLE gf_payment_contracts ADD CONSTRAINT gf_payment_contracts_doc_id_fk FOREIGN KEY (doc_id) REFERENCES gf_docs (id) NOT VALID;
ALTER TABLE gf_payment_contracts ADD CONSTRAINT gf_payment_contracts_contract_id_fk FOREIGN KEY (contract_id) REFERENCES contracts (id) NOT VALID;
ALTER TABLE gf_payment_contracts ADD CONSTRAINT gf_payment_contracts_supplier_id_fk FOREIGN KEY (supplier_id) REFERENCES gf_suppliers (id) NOT VALID;
CREATE INDEX gf_payment_contracts_supplier_id_idx ON gf_payment_contracts (supplier_id);
ALTER TABLE gf_payment_contracts ADD CONSTRAINT gf_payment_contracts_entity_id_fk FOREIGN KEY (entity_id) REFERENCES legal_entities (id) NOT VALID;
CREATE INDEX gf_payment_contracts_entity_id_idx ON gf_payment_contracts (entity_id);
ALTER TABLE gf_payment_contracts ADD CONSTRAINT gf_payment_contracts_linked_by_fk FOREIGN KEY (linked_by) REFERENCES staff (id) NOT VALID;
CREATE INDEX gf_payment_contracts_linked_by_idx ON gf_payment_contracts (linked_by);

ALTER TABLE gf_contract_tasks ADD CONSTRAINT gf_contract_tasks_source_check
  CHECK (special_id > 0 AND num_nonnulls(legacy_id,authorization_id)=1 AND (legacy_id IS NULL OR legacy_id=special_id)) NOT VALID;
ALTER TABLE gf_contract_tasks ADD CONSTRAINT gf_contract_tasks_legacy_id_fk FOREIGN KEY (legacy_id) REFERENCES gf_specials (id) NOT VALID;
ALTER TABLE gf_contract_tasks ADD CONSTRAINT gf_contract_tasks_authorization_id_fk FOREIGN KEY (authorization_id) REFERENCES gf_payment_authorities (doc_id) NOT VALID;
ALTER TABLE gf_contract_tasks ADD CONSTRAINT gf_contract_tasks_store_id_fk FOREIGN KEY (store_id) REFERENCES stores (id) NOT VALID;
CREATE INDEX gf_contract_tasks_store_id_idx ON gf_contract_tasks (store_id);
ALTER TABLE gf_contract_tasks ADD CONSTRAINT gf_contract_tasks_entity_id_fk FOREIGN KEY (entity_id) REFERENCES legal_entities (id) NOT VALID;
CREATE INDEX gf_contract_tasks_entity_id_idx ON gf_contract_tasks (entity_id);
ALTER TABLE gf_contract_tasks ADD CONSTRAINT gf_contract_tasks_department_id_fk FOREIGN KEY (department_id) REFERENCES departments (id) NOT VALID;
CREATE INDEX gf_contract_tasks_department_id_idx ON gf_contract_tasks (department_id);
ALTER TABLE gf_contract_tasks ADD CONSTRAINT gf_contract_tasks_owner_id_fk FOREIGN KEY (owner_id) REFERENCES staff (id) NOT VALID;
CREATE INDEX gf_contract_tasks_owner_id_idx ON gf_contract_tasks (owner_id);
ALTER TABLE gf_contract_tasks ADD CONSTRAINT gf_contract_tasks_contract_doc_id_fk FOREIGN KEY (contract_doc_id) REFERENCES gf_docs (id) NOT VALID;
ALTER TABLE gf_contract_tasks ADD CONSTRAINT gf_contract_tasks_resolved_by_fk FOREIGN KEY (resolved_by) REFERENCES staff (id) NOT VALID;
CREATE INDEX gf_contract_tasks_resolved_by_idx ON gf_contract_tasks (resolved_by);
ALTER TABLE gf_contract_tasks ADD CONSTRAINT gf_contract_tasks_unlocked_by_fk FOREIGN KEY (unlocked_by) REFERENCES staff (id) NOT VALID;
CREATE INDEX gf_contract_tasks_unlocked_by_idx ON gf_contract_tasks (unlocked_by);

ALTER TABLE gf_payment_control_ops ADD CONSTRAINT gf_payment_control_ops_store_id_fk FOREIGN KEY (store_id) REFERENCES stores (id) NOT VALID;
CREATE INDEX gf_payment_control_ops_store_id_idx ON gf_payment_control_ops (store_id);
ALTER TABLE gf_payment_control_ops ADD CONSTRAINT gf_payment_control_ops_actor_id_fk FOREIGN KEY (actor_id) REFERENCES staff (id) NOT VALID;
CREATE INDEX gf_payment_control_ops_actor_id_idx ON gf_payment_control_ops (actor_id);

ALTER TABLE gf_erp_account_reviews ADD CONSTRAINT gf_erp_account_reviews_request_id_fk FOREIGN KEY (request_id) REFERENCES payment_requests (id) NOT VALID;
ALTER TABLE gf_erp_account_reviews ADD CONSTRAINT gf_erp_account_reviews_event_id_fk FOREIGN KEY (event_id) REFERENCES gf_erp_account_events (id) NOT VALID;
CREATE INDEX gf_erp_account_reviews_event_id_idx ON gf_erp_account_reviews (event_id);
ALTER TABLE gf_erp_account_reviews ADD CONSTRAINT gf_erp_account_reviews_reviewed_by_fk FOREIGN KEY (reviewed_by) REFERENCES staff (id) NOT VALID;
CREATE INDEX gf_erp_account_reviews_reviewed_by_idx ON gf_erp_account_reviews (reviewed_by);
