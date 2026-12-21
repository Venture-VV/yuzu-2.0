-- C19 备用金开立与交接、临时借款。C41 自购冲抵指向 ERP 原打款。
-- 风险已知：只扩展事项及操作类型，不改历史单据、授权或账面余额。1051 单独验证。
-- 回滚先 docs/rollback/1051_gf_advances_validate.down.sql，再 docs/rollback/1050_gf_advances.down.sql。
DO $$
DECLARE t text; c text; expr text; extra text;
BEGIN
  FOREACH t IN ARRAY ARRAY['gf_docs','idempotency_keys','op_fences'] LOOP
    c := t || CASE WHEN t = 'gf_docs' THEN '_doc_type_check' ELSE '_op_type_check' END;
    extra := CASE WHEN t = 'gf_docs' THEN 'doc_type = ''advance''' ELSE 'op_type = ''gf_advance''' END;
    SELECT pg_get_expr(conbin, conrelid) INTO STRICT expr FROM pg_constraint WHERE conrelid = t::regclass AND conname = c;
    EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I, ADD CONSTRAINT %I CHECK ((%s) OR (%s)) NOT VALID', t,c,c,expr,extra);
  END LOOP;
END $$;

-- 借款以事项和流水为准，部门常设金仍取 petty_accounts、petty_advances 与实际进出。
CREATE TABLE gf_advance_events (
  id bigserial PRIMARY KEY,
  store_id bigint NOT NULL DEFAULT yuzu_store(),
  entity_id bigint NOT NULL,
  department_id bigint NOT NULL,
  doc_id bigint,
  advance_id bigint,
  kind text NOT NULL,
  holder_id bigint NOT NULL,
  successor_id bigint,
  actor_id bigint NOT NULL,
  amount_cents bigint NOT NULL,
  evidence text NOT NULL,
  biz_date date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE gf_advance_events IS 'C19 部门备用金与个人借款流水，含 C41 已验收自购冲抵。只追加，保留交接当时的部门余额';
COMMENT ON COLUMN gf_advance_events.amount_cents IS '单位：分。开立定额，交接时净余额，发放、还款、核销、冲抵为正金额，复核或撤销未发放为零';
COMMENT ON COLUMN gf_advance_events.doc_id IS '业财法原申请，冲抵时为零采单。旧 ERP 设置开立或交接可无事项';
COMMENT ON COLUMN gf_advance_events.biz_date IS '发生日按门店系统当日，原申请日保留在事项中';
CREATE INDEX gf_adv_events_store ON gf_advance_events(store_id,department_id);
CREATE INDEX gf_adv_events_entity ON gf_advance_events(entity_id);
CREATE INDEX gf_adv_events_dept ON gf_advance_events(department_id,id);
CREATE INDEX gf_adv_events_doc ON gf_advance_events(doc_id,kind);
CREATE INDEX gf_adv_events_advance ON gf_advance_events(advance_id);
CREATE INDEX gf_adv_events_holder ON gf_advance_events(holder_id,kind);
CREATE INDEX gf_adv_events_successor ON gf_advance_events(successor_id);
CREATE INDEX gf_adv_events_actor ON gf_advance_events(actor_id);
CREATE UNIQUE INDEX gf_adv_open_once ON gf_advance_events(department_id) WHERE kind='open';
CREATE UNIQUE INDEX gf_adv_issue_once ON gf_advance_events(doc_id) WHERE kind IN ('issue','cancel');
CREATE UNIQUE INDEX gf_adv_release_once ON gf_advance_events(doc_id) WHERE kind='release';
CREATE UNIQUE INDEX gf_adv_fund_once ON gf_advance_events(advance_id) WHERE kind='fund';
CREATE UNIQUE INDEX gf_adv_offset_once ON gf_advance_events(doc_id) WHERE kind='offset';
CREATE UNIQUE INDEX gf_adv_voucher_once ON gf_advance_events(entity_id,upper(regexp_replace(evidence,'[[:space:]]','','g')))
  WHERE kind IN ('issue','repay');
CREATE UNIQUE INDEX gf_adv_invoice_once ON gf_advance_events(upper(regexp_replace(evidence,'[[:space:]]','','g')))
  WHERE kind IN ('writeoff','offset');
CREATE TRIGGER gf_advance_events_append_only BEFORE UPDATE OR DELETE ON gf_advance_events
  FOR EACH ROW EXECUTE FUNCTION yuzu_forbid_mutation();

ALTER TABLE gf_advance_events ADD CONSTRAINT gf_adv_kind CHECK (
  ((kind IN ('fund','issue','repay','writeoff','offset') AND amount_cents > 0)
    OR (kind='open' AND amount_cents >= 0) OR kind='handover'
    OR (kind IN ('release','cancel') AND amount_cents=0))
  AND (doc_id IS NOT NULL OR kind IN ('open','handover','fund'))
  AND (kind IN ('fund','offset'))=(advance_id IS NOT NULL)
  AND (kind='handover')=(successor_id IS NOT NULL)
  AND (successor_id IS NULL OR successor_id <> holder_id)
  AND char_length(btrim(evidence)) BETWEEN 2 AND 200
) NOT VALID;
ALTER TABLE gf_advance_events ADD CONSTRAINT gf_adv_store_fk FOREIGN KEY (store_id) REFERENCES stores(id) NOT VALID;
ALTER TABLE gf_advance_events ADD CONSTRAINT gf_adv_entity_fk FOREIGN KEY (entity_id) REFERENCES legal_entities(id) NOT VALID;
ALTER TABLE gf_advance_events ADD CONSTRAINT gf_adv_department_fk FOREIGN KEY (department_id) REFERENCES departments(id) NOT VALID;
ALTER TABLE gf_advance_events ADD CONSTRAINT gf_adv_doc_fk FOREIGN KEY (doc_id) REFERENCES gf_docs(id) NOT VALID;
ALTER TABLE gf_advance_events ADD CONSTRAINT gf_adv_advance_fk FOREIGN KEY (advance_id) REFERENCES petty_advances(id) NOT VALID;
ALTER TABLE gf_advance_events ADD CONSTRAINT gf_adv_holder_fk FOREIGN KEY (holder_id) REFERENCES staff(id) NOT VALID;
ALTER TABLE gf_advance_events ADD CONSTRAINT gf_adv_successor_fk FOREIGN KEY (successor_id) REFERENCES staff(id) NOT VALID;
ALTER TABLE gf_advance_events ADD CONSTRAINT gf_adv_actor_fk FOREIGN KEY (actor_id) REFERENCES staff(id) NOT VALID;
