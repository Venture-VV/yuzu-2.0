-- 1046 业财法 14、15、40（docs/GF_V2_BATCH1.md）。原事项就是业务号，微信只提供签署证据。
-- 旧 gf_specials 与 gf_payouts 不改。回滚见 docs/rollback/1046_gf_payment_authority.down.sql。
CREATE TABLE gf_payment_authorities (
  doc_id bigint PRIMARY KEY,
  store_id bigint NOT NULL DEFAULT yuzu_store(),
  supplier_id bigint,
  scope jsonb NOT NULL,
  revision integer NOT NULL DEFAULT 1,
  target_account text,
  target_name text,
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE gf_payment_authorities IS '紧急付款范围快照，主键为原 OA 事项，换户递增版本，禁止再用初版发新单';
COMMENT ON COLUMN gf_payment_authorities.scope IS '含税授权上限（分）、主体、部门、用途、收款资料、供应商、合同';
CREATE INDEX gf_payment_authorities_store_idx ON gf_payment_authorities (store_id);
CREATE INDEX gf_payment_authorities_supplier_idx ON gf_payment_authorities (supplier_id);
ALTER TABLE gf_payment_authorities
  ADD CONSTRAINT gf_pa_source_fk FOREIGN KEY (doc_id) REFERENCES gf_docs(id) NOT VALID,
  ADD CONSTRAINT gf_pa_store_fk FOREIGN KEY (store_id) REFERENCES stores(id) NOT VALID,
  ADD CONSTRAINT gf_pa_supplier_fk FOREIGN KEY (supplier_id) REFERENCES gf_suppliers(id) NOT VALID,
  ADD CONSTRAINT gf_pa_scope_ck CHECK (revision > 0 AND jsonb_typeof(scope) = 'object') NOT VALID;

CREATE TABLE gf_payment_events (
  id bigserial PRIMARY KEY,
  store_id bigint NOT NULL DEFAULT yuzu_store(),
  doc_id bigint NOT NULL,
  flow_id bigint,
  payout_id bigint,
  kind text NOT NULL,
  staff_id bigint NOT NULL,
  client_key uuid UNIQUE,
  request_hash text,
  detail jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE gf_payment_events IS '紧急付款与分笔证据历史（只追加）。原申请、微信、出纳核验、重授权、实付、补证、退汇及对应操作号';
COMMENT ON COLUMN gf_payment_events.detail IS '金额均为整数分，按事件记录签名依据与经办快照，禁止原样下发收款账号';
CREATE INDEX gf_payment_events_store_idx ON gf_payment_events(store_id);
CREATE INDEX gf_payment_events_doc_idx ON gf_payment_events(doc_id, id);
CREATE INDEX gf_payment_events_flow_idx ON gf_payment_events(flow_id);
CREATE INDEX gf_payment_events_staff_idx ON gf_payment_events(staff_id);
CREATE INDEX gf_payment_events_payout_idx ON gf_payment_events(payout_id);
CREATE UNIQUE INDEX gf_payment_event_reserve_uq ON gf_payment_events(doc_id) WHERE kind='reserve';
CREATE UNIQUE INDEX gf_payment_event_channel_uq ON gf_payment_events(flow_id,kind) WHERE kind IN ('wechat','oa','verify');
CREATE UNIQUE INDEX gf_payment_event_payout_uq ON gf_payment_events(payout_id,kind) WHERE payout_id IS NOT NULL;
ALTER TABLE gf_payment_events
  ADD CONSTRAINT gf_pe_store_fk FOREIGN KEY (store_id) REFERENCES stores(id) NOT VALID,
  ADD CONSTRAINT gf_pe_doc_fk FOREIGN KEY (doc_id) REFERENCES gf_docs(id) NOT VALID,
  ADD CONSTRAINT gf_pe_flow_fk FOREIGN KEY (flow_id) REFERENCES gf_flows(id) NOT VALID,
  ADD CONSTRAINT gf_pe_payout_fk FOREIGN KEY (payout_id) REFERENCES gf_payouts(id) NOT VALID,
  ADD CONSTRAINT gf_pe_staff_fk FOREIGN KEY (staff_id) REFERENCES staff(id) NOT VALID,
  ADD CONSTRAINT gf_pe_kind_ck CHECK (
    kind IN ('oa','wechat','verify','reserve','invalidate','reauthorize','grant','pay','evidence','return')
    AND (kind IN ('pay','evidence','return')) = (payout_id IS NOT NULL)
    AND (client_key IS NULL) = (request_hash IS NULL)
    AND (kind NOT IN ('oa','wechat','verify','reserve','reauthorize','grant','pay') OR flow_id IS NOT NULL)
    AND (kind <> 'reserve' OR (detail ? 'amountCents' AND (detail->>'amountCents')::bigint > 0))
    AND jsonb_typeof(detail) = 'object') NOT VALID;
CREATE TRIGGER gf_payment_events_append_only BEFORE UPDATE OR DELETE ON gf_payment_events
 FOR EACH ROW EXECUTE FUNCTION yuzu_forbid_mutation();

CREATE TABLE gf_payout_tasks (
  payout_id bigint PRIMARY KEY,
  store_id bigint NOT NULL DEFAULT yuzu_store(),
  due_on date NOT NULL,
  reminded_at timestamptz,
  escalated_at timestamptz,
  closed_at timestamptz
);
COMMENT ON TABLE gf_payout_tasks IS '微信紧急付款一笔实付一个补证任务，完成依据为同笔只追加补证事件';
CREATE INDEX gf_payout_tasks_open_idx ON gf_payout_tasks(store_id,due_on) WHERE closed_at IS NULL;
CREATE INDEX gf_payout_tasks_store_idx ON gf_payout_tasks(store_id);
ALTER TABLE gf_payout_tasks
  ADD CONSTRAINT gf_pt_payout_fk FOREIGN KEY (payout_id) REFERENCES gf_payouts(id) NOT VALID,
  ADD CONSTRAINT gf_pt_store_fk FOREIGN KEY (store_id) REFERENCES stores(id) NOT VALID;
